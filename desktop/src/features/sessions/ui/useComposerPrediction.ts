// The request lifecycle behind composer predictions: one isolated text prompt per
// settled turn, retried on the parity schedule, with the result kept in the shared
// in-memory store. Typing only hides the ghost; leaving the turn aborts the request.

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

/** Server parity: a prediction that has not come back by now is abandoned. */
const COMPOSER_PREDICTION_TIMEOUT_MS = 20_000;
/** Server parity: a quiet moment after the turn settles before a CLI spawns. */
const COMPOSER_PREDICTION_START_DELAY_MS = 1_000;

export interface ComposerPredictionRequest {
  readonly harness: HarnessId;
  readonly cwd: string;
  readonly model?: string;
  readonly modelSettings?: Record<string, string>;
  /** The chat's own provider account, so a prediction bills the chat's login. */
  readonly providerAccountId?: string;
}

export interface UseComposerPredictionResult {
  /** The suggestion the accept keys can take right now, or null. */
  readonly suggestion: string | null;
  /** The prediction the composer shows right now, read at key time. */
  readonly readVisible: () => VisibleComposerPrediction | null;
  /** The live store entry for a key, so a handler never trusts stale render state. */
  readonly readEntry: (key: string) => ComposerPredictionEntry | undefined;
  /**
   * Takes the shown prediction as the draft: it never shows again for that turn, and
   * the turn is settled so no request runs for it a second time.
   */
  readonly accept: (prediction: VisibleComposerPrediction) => void;
  /**
   * Dismisses the shown prediction without taking it (Escape, or typing over it): the
   * turn is settled like an accepted one, so it is never requested or shown again.
   */
  readonly dismiss: (prediction: VisibleComposerPrediction) => void;
}

/**
 * The harness a suggestion runs on: the chat's own provider when it has a live isolated
 * text runner, otherwise any available text-capable harness. A fallback keeps its own
 * login, model, and settings; predictions are never tied to one provider or model.
 */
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
  // A fallback harness picks its own catalog fast/default model and login instead of
  // inheriting the chat's model, settings, or provider account.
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
      // A prediction is throwaway: it never resumes or creates a saved thread.
      ephemeral: true,
      prompt,
      timeoutMs: COMPOSER_PREDICTION_TIMEOUT_MS,
      signal: input.signal,
    });
    const suggestion = sanitizeComposerPrediction(raw);
    return suggestion === null ? { outcome: "none" } : { outcome: "suggested", suggestion };
  } catch {
    // No answer of any kind: retried on the schedule while the ghost could still show.
    return { outcome: "failed", providersMayHaveRun: false };
  }
}

export function useComposerPrediction(input: {
  /** Null while predictions are off or the turn is not settled. */
  readonly target: ComposerPredictionTarget | null;
  /** The composer is empty, idle, and writable, so the ghost could show. */
  readonly canShow: boolean;
  readonly request: ComposerPredictionRequest | null;
}): UseComposerPredictionResult {
  const { target, canShow, request } = input;
  const key = target?.key ?? null;

  // The request effect below deliberately reruns without these objects; read the
  // freshest values at spawn time so a late timer cannot use a stale turn.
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
  // While the composer cannot show the ghost (typing, a menu, a live turn) a ready
  // suggestion stays stored; the composer settles it when the user types over it.
  const suggestion = canShow && entry?.status === "ready" ? entry.suggestion : null;
  const entryStatus = entry?.status ?? null;
  const unansweredAttempts = entry?.status === "unavailable" ? entry.attempts : 0;

  // Keydown can arrive right after a commit, before passive effects run.
  const visibleRef = useRef<VisibleComposerPrediction | null>(null);
  useLayoutEffect(() => {
    visibleRef.current = key !== null && suggestion !== null ? { key, suggestion } : null;
  }, [key, suggestion]);

  // One live request per key, started only while the ghost text could show: at once for a
  // new key, and after the next retry delay for one that got no answer. The retry timer
  // belongs to this effect, so a key change or a composer that can no longer show the
  // ghost clears it; it starts over once the ghost could show again. A running request is
  // left alone by all of these except leaving the key, so typing never cancels it.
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
      // Another mount for the same key may have moved it on while the timer ran.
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
      // A result only lands if its request is still the live one for this key: a
      // turn change, or turning the setting off, has already replaced it.
      const isCurrent = () => composerPredictionStore.getSnapshot().entries.get(key) === pending;
      void generateComposerPrediction({
        ...config,
        conversation: currentTarget.conversation,
        signal: controller.signal,
      }).then((result) => {
        if (!isCurrent()) return;
        // The turn moved on while the model ran: drop the stale answer, never show it.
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

  // Leaving the turn (or turning predictions off) aborts an unfinished request and
  // forgets the retry count of an unanswered one, so coming back asks afresh; a ready
  // or settled one stays for when the user comes back.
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
