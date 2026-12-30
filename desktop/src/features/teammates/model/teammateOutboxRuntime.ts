import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { HarnessId, Session } from "../../sessions/model/session";
import type { SubmitOptions } from "../../../app/model/workspaceTypes";
import type { ControlOutcome } from "../../orchestration/model/orchestration";
import { runHarnessTextPrompt } from "../../../integrations/harness";
import { fastTextModelRequest } from "../../sessions/model/textModelRequest";
import { isSilentReplyText } from "./coordinatorCheckin.logic";
import { upsertTeammateDelegation } from "./teammatesActions";
import { getTeammatesState } from "./teammatesStore";
import type {
  TeammateDelegation,
  TeammateOutboxItem,
  TeammateProfile,
} from "./types";

export const OUTBOX_PUMP_INTERVAL_MS = 20_000;
export const OUTBOX_MAX_PARALLEL_PROMPTS = 4;
export const OUTBOX_DISPATCH_RETRY_MS = 30_000;
export const OUTBOX_PAUSED_RETRY_MS = 60_000;
export const OUTBOX_RENEW_INTERVAL_MS = 45_000;
export const OUTBOX_MEMORY_RETRY_MS = 10 * 60_000;
export const OUTBOX_TURN_TIMEOUT_MS = 20 * 60_000;
export const OUTBOX_MEMORY_TIMEOUT_MS = 120_000;

type PromptBridge = {
  submit: (
    sessionId: string,
    text: string,
    attachments?: undefined,
    options?: SubmitOptions,
  ) => unknown;
  ensureSession: (profile: TeammateProfile) => Promise<Session>;
};

type OutboxStateSnapshot = {
  profiles: TeammateProfile[];
  delegations: TeammateDelegation[];
};

export type TextPromptRunnerInput = {
  harness: HarnessId;
  model?: string;
  modelSettings?: Record<string, string>;
  cwd: string;
  prompt: string;
  timeoutMs?: number;
  signal?: AbortSignal;
};

export type TeammateOutboxRuntimeDeps = {
  readonly invokeFn?: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
  readonly getState?: () => OutboxStateSnapshot;
  readonly getBridge?: () => PromptBridge | null;
  readonly runTextPrompt?: (input: TextPromptRunnerInput) => Promise<string>;
  readonly now?: () => number;
  readonly pumpIntervalMs?: number;
  readonly renewIntervalMs?: number;
  readonly runIfLeader?: (run: () => void) => void;
  readonly checkBudget?: (
    teammateId: string,
  ) => Promise<{ blocked: boolean; reason?: string }>;
};

export type TeammateOutboxRuntime = {
  readonly pump: () => Promise<void>;
  readonly idle: () => Promise<void>;
  readonly stop: () => void;
};

const TERMINAL_DELEGATION_STATES = new Set(["completed", "failed", "cancelled"]);

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createTeammateOutboxRuntime(
  deps: TeammateOutboxRuntimeDeps = {},
): TeammateOutboxRuntime {
  const call =
    deps.invokeFn ??
    ((command: string, args?: Record<string, unknown>) => invoke(command, args));
  const getState = deps.getState ?? (() => getTeammatesState());
  const now = deps.now ?? (() => Date.now());
  const runText =
    deps.runTextPrompt ??
    ((input: TextPromptRunnerInput) => runHarnessTextPrompt(input));

  const inFlight = new Set<string>();
  const retryAfter = new Map<string, number>();
  const backgroundTasks = new Set<Promise<void>>();
  let activePrompts = 0;
  const promptWaiters: Array<() => void> = [];
  let memoryChain: Promise<void> = Promise.resolve();
  let stopped = false;
  let pumping: Promise<void> | null = null;
  let pumpAgain = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  let renewTimer: ReturnType<typeof setInterval> | null = null;
  let unlisten: (() => void) | null = null;

  const track = (work: Promise<void>) => {
    backgroundTasks.add(work);
    void work.finally(() => backgroundTasks.delete(work));
  };

  const complete = async (item: TeammateOutboxItem) => {
    retryAfter.delete(item.requestKey);
    await call("teammates_complete_outbox", { requestKeys: [item.requestKey] }).catch(
      () => undefined,
    );
  };

  const releaseLater = async (item: TeammateOutboxItem, delayMs: number) => {
    retryAfter.set(item.requestKey, now() + delayMs);
    await call("teammates_release_outbox", { requestKeys: [item.requestKey] }).catch(
      () => undefined,
    );
  };

  const acquirePromptSlot = async (): Promise<() => void> => {
    while (activePrompts >= OUTBOX_MAX_PARALLEL_PROMPTS) {
      await new Promise<void>((resolve) => {
        promptWaiters.push(resolve);
      });
    }
    activePrompts += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      activePrompts -= 1;
      promptWaiters.shift()?.();
    };
  };

  const runPromptTurn = async (input: {
    sessionId: string;
    prompt: string;
    watchModel?: string;
    hiddenPrompt?: boolean;
    onAccepted?: () => Promise<void>;
  }): Promise<{ started: true; outcome: ControlOutcome } | { started: false; error: string }> => {
    const bridge = deps.getBridge?.() ?? null;
    if (!bridge) return { started: false, error: "Workspace bridge is not ready." };

    let resolveSettled: (outcome: ControlOutcome) => void = () => {};
    const settled = new Promise<ControlOutcome>((resolve) => {
      resolveSettled = resolve;
    });
    let settledSeen = false;

    let accepted: unknown;
    try {
      accepted = await bridge.submit(input.sessionId, input.prompt, undefined, {
        coldCacheBypass: true,
        ...(input.watchModel?{watchModel:input.watchModel}:{}),
        ...(input.hiddenPrompt ? { hiddenPrompt: true } : {}),
        onSettled: (outcome) => {
          settledSeen = true;
          resolveSettled(outcome);
        },
      });
    } catch (error) {
      return { started: false, error: errorMessage(error) };
    }
    if (accepted === false) {
      return { started: false, error: "Session is busy or could not accept the turn." };
    }
    if (input.onAccepted) await input.onAccepted().catch(() => undefined);

    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<ControlOutcome>((resolve) => {
      timeoutId = setTimeout(() => {
        resolve({
          status: "failed",
          text: "",
          error: "Turn timed out before settling.",
        });
      }, OUTBOX_TURN_TIMEOUT_MS);
    });
    const outcome = await Promise.race([settled, timeout]);
    if (timeoutId) clearTimeout(timeoutId);
    if (!settledSeen && outcome.status === "failed") {
      return { started: true, outcome };
    }
    return { started: true, outcome };
  };

  const ensureTargetSession = async (
    profile: TeammateProfile | undefined,
    sessionId: string,
  ): Promise<Session | null> => {
    const bridge = deps.getBridge?.() ?? null;
    if (!bridge || !profile) return null;
    if (profile.sessionId === sessionId) {
      return bridge.ensureSession(profile);
    }
    try {
      await bridge.ensureSession(profile);
    } catch {
      return null;
    }
    return null;
  };

  const updateDelegationForTurn = async (
    delegationId: string,
    phase: "dispatched" | ControlOutcome["status"],
    text: string,
  ) => {
    try {
      const state = getState();
      let delegation = state.delegations.find((d) => d.delegationId === delegationId);
      if (!delegation && deps.invokeFn === undefined) {
        const snapshot = (await call("teammates_snapshot").catch(() => null)) as {
          delegations?: TeammateDelegation[];
        } | null;
        delegation = snapshot?.delegations?.find((d) => d.delegationId === delegationId);
      }
      if (!delegation || TERMINAL_DELEGATION_STATES.has(delegation.state)) return;
      const at = now();
      const next: TeammateDelegation =
        phase === "dispatched"
          ? delegation.state === "sent" || delegation.state === "awaiting-start"
            ? {
                ...delegation,
                state: "working",
                startedAt: delegation.startedAt ?? at,
                settledAt: undefined,
                updatedAt: at,
              }
            : delegation
          : {
              ...delegation,
              state: delegation.state === "waiting" ? "waiting" : "working",
              startedAt: delegation.startedAt ?? at,
              resultSummary: text.trim().slice(0, 600) || delegation.resultSummary,
              settledAt: undefined,
              updatedAt: at,
            };
      if (next === delegation) return;
      await upsertTeammateDelegation(next);
    } catch {
    }
  };

  const handlePromptJob = async (item: TeammateOutboxItem) => {
    const state = getState();
    const profile = state.profiles.find((p) => p.id === item.teammateId);
    const payload = asRecord(item.payload);

    if (profile?.status === "paused") {
      await releaseLater(item, OUTBOX_PAUSED_RETRY_MS);
      return;
    }

    if (item.kind === "delegation") {
      const delegationId = asString(payload.delegationId);
      const delegation = state.delegations.find((d) => d.delegationId === delegationId);
      if (delegation && TERMINAL_DELEGATION_STATES.has(delegation.state)) {
        await complete(item);
        return;
      }
      const targetProfile =
        state.profiles.find((p) => p.sessionId === item.sessionId) ??
        (delegation
          ? state.profiles.find((p) => p.id === delegation.toTeammateId)
          : undefined) ??
        profile;
      const bridge = deps.getBridge?.() ?? null;
      if (!bridge || !targetProfile) {
        await releaseLater(item, OUTBOX_DISPATCH_RETRY_MS);
        return;
      }
      try {
        await bridge.ensureSession(targetProfile);
      } catch {
        await releaseLater(item, OUTBOX_DISPATCH_RETRY_MS);
        return;
      }
      const delegationKey = delegationId || delegation?.delegationId || "";
      const result = await runPromptTurn({
        sessionId: item.sessionId || targetProfile.sessionId,
        prompt: item.prompt,
        hiddenPrompt: true,
        onAccepted: async () => {
          await updateDelegationForTurn(delegationKey, "dispatched", "");
        },
      });
      if (!result.started) {
        await releaseLater(item, OUTBOX_DISPATCH_RETRY_MS);
        return;
      }
      await updateDelegationForTurn(
        delegationId || delegation?.delegationId || "",
        result.outcome.status,
        result.outcome.error ? `${result.outcome.text}\n${result.outcome.error}`.trim() : result.outcome.text,
      );
      await complete(item);
      return;
    }

    if (!profile) {
      await complete(item);
      return;
    }

    let session: Session | null = null;
    try {
      session = await ensureTargetSession(profile, item.sessionId);
    } catch {
      await releaseLater(item, OUTBOX_DISPATCH_RETRY_MS);
      return;
    }
    const targetSessionId = item.sessionId || session?.id || profile.sessionId;
    const result = await runPromptTurn({
      sessionId: targetSessionId,
      prompt: item.kind==="watch" && payload.quiet===false ? item.prompt+"\nFor this check, report a brief status even if nothing changed. Do not reply SILENT." : item.prompt,
      ...(item.kind==="watch"?{watchModel:asString(payload.modelOverride),hiddenPrompt:true}:{}),
    });
    if (!result.started) {
      await releaseLater(item, OUTBOX_DISPATCH_RETRY_MS);
      return;
    }

    const { outcome } = result;
    if (item.kind === "habit") {
      const habitId = asString(payload.habitId);
      if (habitId) {
        const errorText =
          outcome.status === "completed"
            ? null
            : outcome.status === "cancelled"
              ? "interrupted"
              : outcome.error || "The habit run did not finish.";
        await call("teammates_finish_habit", {
          teammateId: item.teammateId,
          habitId,
          startedAtMs: asNumber(payload.startedAt, item.createdAt),
          outcomeText: outcome.text || "",
          error: errorText,
        }).catch(() => undefined);
      }
    } else if (item.kind === "watch") {
      const watchId = asString(payload.watchId);
      if (watchId) {
        const text = outcome.text.trim();
        const summary =
          outcome.status !== "completed"
            ? `Run failed: ${(outcome.error || "did not finish").slice(0, 200)}`
            : !text || isSilentReplyText(text)
              ? "Checked — nothing to report"
              : text;
        await call("teammates_record_watch_outcome", {
          watchId,
          outcome: summary,
        }).catch(() => undefined);
      }
    } else if (item.kind === "heartbeat") {
      if (outcome.status === "completed") {
        await call("teammates_record_heartbeat_outcome", {
          teammateId: item.teammateId,
          reportText: outcome.text || "",
        }).catch(() => undefined);
      }
    }
    await complete(item);
  };

  const runMemoryJob = async (item: TeammateOutboxItem) => {
    const state = getState();
    const profile = state.profiles.find((p) => p.id === item.teammateId);
    if (!profile || profile.status === "paused") {
      await releaseLater(item, OUTBOX_PAUSED_RETRY_MS);
      return;
    }
    const budget = await deps.checkBudget?.(profile.id).catch(() => undefined);
    if (budget?.blocked) {
      await releaseLater(item, OUTBOX_PAUSED_RETRY_MS);
      return;
    }
    const payload = asRecord(item.payload);
    const batch = Array.isArray(payload.batch) ? payload.batch : [];
    const cursor = asRecord(payload.cursor);
    if (batch.length === 0 || !asString(cursor.messageId)) {
      await complete(item);
      return;
    }
    const rawHarness = asString(payload.harness) || profile.chatModelSelection.harness || "codex";
    const harness = rawHarness as HarnessId;
    const requestedModel = asString(payload.model) || profile.chatModelSelection.model;
    const fast = fastTextModelRequest({
      harness,
      model: requestedModel || undefined,
    });
    const bridge = deps.getBridge?.() ?? null;
    let cwd = asString(payload.cwd);
    if (!cwd && bridge) {
      try {
        const session = await bridge.ensureSession(profile);
        cwd = session.cwd;
      } catch {
      }
    }
    if (!cwd) {
      const scoped = Array.isArray(profile.scope.projects) ? profile.scope.projects[0] : undefined;
      cwd = scoped || ".";
    }

    const controller = new AbortController();
    const timerId = setTimeout(() => controller.abort(), OUTBOX_MEMORY_TIMEOUT_MS);
    try {
      const rawOutput = await runText({
        harness,
        model: fast.model || requestedModel || undefined,
        modelSettings: fast.modelSettings,
        cwd,
        prompt: item.prompt,
        timeoutMs: OUTBOX_MEMORY_TIMEOUT_MS,
        signal: controller.signal,
      });
      await call("teammates_apply_memory_capture", {
        teammateId: item.teammateId,
        rawOutput,
        batch,
        cursor,
      });
      await complete(item);
    } catch {
      await releaseLater(item, OUTBOX_MEMORY_RETRY_MS);
    } finally {
      clearTimeout(timerId);
    }
  };

  const scheduleItem = (item: TeammateOutboxItem) => {
    if (inFlight.has(item.requestKey)) return;
    const deferredUntil = retryAfter.get(item.requestKey) ?? 0;
    if (deferredUntil > now()) {
      void call("teammates_release_outbox", {
        requestKeys: [item.requestKey],
      }).catch(() => undefined);
      return;
    }
    inFlight.add(item.requestKey);
    if (item.kind === "memory-capture") {
      const next = memoryChain
        .then(() => runMemoryJob(item))
        .catch(() => undefined)
        .finally(() => {
          inFlight.delete(item.requestKey);
        });
      memoryChain = next;
      track(next);
      return;
    }
    const work = (async () => {
      const releaseSlot = await acquirePromptSlot();
      try {
        await handlePromptJob(item);
      } catch {
        await releaseLater(item, OUTBOX_DISPATCH_RETRY_MS);
      } finally {
        releaseSlot();
      }
    })()
      .catch(() => undefined)
      .finally(() => {
        inFlight.delete(item.requestKey);
      });
    track(work);
  };

  const pump = async (): Promise<void> => {
    if (stopped) return;
    if (pumping) {
      pumpAgain = true;
      return pumping;
    }
    pumping = (async () => {
      do {
        pumpAgain = false;
        let items: TeammateOutboxItem[] = [];
        try {
          const claimed = (await call("teammates_claim_outbox")) as TeammateOutboxItem[] | null | undefined;
          items = Array.isArray(claimed) ? claimed : [];
        } catch {
          items = [];
        }
        for (const item of items) {
          if (stopped) break;
          scheduleItem(item);
        }
      } while (pumpAgain && !stopped);
    })().finally(() => {
      pumping = null;
    });
    return pumping;
  };

  const runIfLeader = deps.runIfLeader ?? ((run: () => void) => run());
  const pumpIfLeader = () => runIfLeader(() => void pump());

  const renewClaims = () => {
    if (stopped || inFlight.size === 0) return;
    void call("teammates_renew_outbox", { requestKeys: [...inFlight] }).catch(
      () => undefined,
    );
  };

  const startListeners = () => {
    renewTimer = setInterval(
      renewClaims,
      deps.renewIntervalMs ?? OUTBOX_RENEW_INTERVAL_MS,
    );
    if (typeof window === "undefined") return;
    void listen("teammates:outbox", pumpIfLeader)
      .then((fn) => {
        if (stopped) fn();
        else unlisten = fn;
      })
      .catch(() => undefined);
    timer = setInterval(
      pumpIfLeader,
      deps.pumpIntervalMs ?? OUTBOX_PUMP_INTERVAL_MS,
    );
  };
  startListeners();

  return {
    pump,
    async idle() {
      while (pumping || backgroundTasks.size > 0) {
        await Promise.allSettled([...(pumping ? [pumping] : []), ...backgroundTasks]);
      }
    },
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
      if (renewTimer) clearInterval(renewTimer);
      renewTimer = null;
      unlisten?.();
      unlisten = null;
      for (const key of inFlight) {
        void call("teammates_release_outbox", { requestKeys: [key] }).catch(() => undefined);
      }
      retryAfter.clear();
    },
  };
}
