import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";

import {
  canRunHarnessTextPrompt,
  pickTextHarness,
  runHarnessTextPrompt,
} from "../../../integrations/harness";
import type { HarnessId } from "../model/session";
import {
  composerPredictionEntryForResult,
  composerPredictionStore,
  composerPredictionTextRequest,
  nextComposerPredictionRequest,
  type ComposerPredictionEntry,
  type ComposerPredictionResult,
  type ComposerPredictionTarget,
  type VisibleComposerPrediction,
} from "../model/composerPrediction";
import {
  buildComposerPredictionPrompt,
  sanitizeComposerPrediction,
} from "../model/composerPredictionPrompt";

const COMPOSER_PREDICTION_TIMEOUT_MS = 20_000;
const COMPOSER_PREDICTION_START_DELAY_MS = 1_000;

export interface ComposerPredictionRequest {
  readonly harness: HarnessId;
  readonly cwd: string;
  readonly model?: string;
  readonly modelSettings?: Record<string, string>;
  readonly providerAccountId?: string;
}

export interface UseComposerPredictionResult {
  readonly suggestion: string | null;
  readonly readVisible: () => VisibleComposerPrediction | null;
  readonly readEntry: (key: string) => ComposerPredictionEntry | undefined;
  readonly accept: (prediction: VisibleComposerPrediction) => void;
  readonly dismiss: (prediction: VisibleComposerPrediction) => void;
}

export function resolveComposerPredictionHarness(preferred: HarnessId): HarnessId | null {
  if (canRunHarnessTextPrompt(preferred)) return preferred;
  const fallback = pickTextHarness(preferred);
  return fallback !== preferred && canRunHarnessTextPrompt(fallback) ? fallback : null;
}

async function generateComposerPrediction(
  input: ComposerPredictionRequest & {
    readonly conversation: string;
    readonly signal: AbortSignal;
  },
): Promise<ComposerPredictionResult> {
  const harness = resolveComposerPredictionHarness(input.harness);
  if (harness === null) return { outcome: "failed", providersMayHaveRun: false };
  const usesChatProvider = harness === input.harness;
  const prompt = buildComposerPredictionPrompt({ conversation: input.conversation });
  const text = usesChatProvider
    ? composerPredictionTextRequest({
        harness,
        model: input.model,
        modelSettings: input.modelSettings,
        providerAccountId: input.providerAccountId,
      })
    : composerPredictionTextRequest({ harness });
  try {
    const raw = await runHarnessTextPrompt({
      harness,
      cwd: input.cwd,
      providerAccountId: usesChatProvider ? input.providerAccountId : undefined,
      model: text.model,
      modelSettings: text.modelSettings,
      ephemeral: true,
      prompt,
      timeoutMs: COMPOSER_PREDICTION_TIMEOUT_MS,
      signal: input.signal,
    });
    const suggestion = sanitizeComposerPrediction(raw);
    return suggestion === null ? { outcome: "none" } : { outcome: "suggested", suggestion };
  } catch {
    return { outcome: "failed", providersMayHaveRun: false };
  }
}

export function useComposerPrediction(input: {
  readonly target: ComposerPredictionTarget | null;
  readonly canShow: boolean;
  readonly request: ComposerPredictionRequest | null;
}): UseComposerPredictionResult {
  const { target, canShow, request } = input;
  const key = target?.key ?? null;

  const targetRef = useRef<ComposerPredictionTarget | null>(target);
  const requestRef = useRef<ComposerPredictionRequest | null>(request);
  useLayoutEffect(() => {
    targetRef.current = target;
    requestRef.current = request;
  });

  const readKeyEntry = useCallback(
    () => (key === null ? undefined : composerPredictionStore.getSnapshot().entries.get(key)),
    [key],
  );
  const entry = useSyncExternalStore(
    composerPredictionStore.subscribe,
    readKeyEntry,
    readKeyEntry,
  );
  const suggestion = canShow && entry?.status === "ready" ? entry.suggestion : null;
  const entryStatus = entry?.status ?? null;
  const unansweredAttempts = entry?.status === "unavailable" ? entry.attempts : 0;

  const visibleRef = useRef<VisibleComposerPrediction | null>(null);
  useLayoutEffect(() => {
    visibleRef.current = key !== null && suggestion !== null ? { key, suggestion } : null;
  }, [key, suggestion]);

  useEffect(() => {
    if (key === null || !canShow || request === null) return;
    const store = composerPredictionStore.getSnapshot();
    const plan = nextComposerPredictionRequest({
      entry: store.entries.get(key),
      settled: store.settledKeys.has(key),
    });
    if (!plan) return;
    const scheduledFrom = store.entries.get(key);
    const start = () => {
      const latest = composerPredictionStore.getSnapshot();
      if (latest.entries.get(key) !== scheduledFrom || latest.settledKeys.has(key)) return;
      const currentTarget = targetRef.current;
      const config = requestRef.current;
      if (currentTarget?.key !== key || config === null) return;
      if (resolveComposerPredictionHarness(config.harness) === null) return;
      const controller = new AbortController();
      const pending: ComposerPredictionEntry = {
        status: "pending",
        controller,
        attempt: plan.attempt,
      };
      composerPredictionStore.setEntry(key, pending);
      const isCurrent = () => composerPredictionStore.getSnapshot().entries.get(key) === pending;
      void generateComposerPrediction({
        ...config,
        conversation: currentTarget.conversation,
        signal: controller.signal,
      }).then((result) => {
        if (!isCurrent()) return;
        if (targetRef.current?.key !== key) {
          composerPredictionStore.deleteEntry(key);
          return;
        }
        composerPredictionStore.setEntry(
          key,
          composerPredictionEntryForResult(result, plan.attempt),
        );
      });
    };
    const timer = window.setTimeout(start, plan.delayMs + COMPOSER_PREDICTION_START_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [canShow, key, request, entryStatus, unansweredAttempts]);

  useEffect(() => {
    if (key === null) return;
    return () => {
      const store = composerPredictionStore.getSnapshot();
      const current = store.entries.get(key);
      if (current?.status === "pending") current.controller.abort();
      else if (current?.status !== "unavailable") return;
      composerPredictionStore.deleteEntry(key);
    };
  }, [key]);

  const readVisible = useCallback(() => visibleRef.current, []);
  const readEntry = useCallback(
    (entryKey: string) => composerPredictionStore.getSnapshot().entries.get(entryKey),
    [],
  );
  const accept = useCallback((prediction: VisibleComposerPrediction) => {
    composerPredictionStore.setEntry(prediction.key, { status: "done" });
  }, []);
  const dismiss = useCallback((prediction: VisibleComposerPrediction) => {
    composerPredictionStore.setEntry(prediction.key, { status: "done" });
  }, []);

  return useMemo(
    () => ({ suggestion, readVisible, readEntry, accept, dismiss }),
    [suggestion, readVisible, readEntry, accept, dismiss],
  );
}
