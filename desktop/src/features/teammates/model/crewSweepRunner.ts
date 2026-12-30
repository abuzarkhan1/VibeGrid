import type { Session } from "../../sessions/model/session";
import { createDelegationSettleRuntime } from "./delegationSettle";
import { createOwnTaskRecapRuntime } from "./ownTaskRecap";
import { buildWorkerTaskPrompt, workerBranchForTask } from "./teammateWorkerRuntime";
import { isQuietWatchReply } from "./busyMessageMode";
import { resolveTurnTraceMetrics } from "./crewTrace";
import {
  extractFollowUpsFromText,
  loadProactivitySettings,
  upsertFollowUp,
} from "./crewFollowUps";
import {
  setTeammateStatus,
  upsertTeammateDelegation,
  upsertTeammateTask,
} from "./teammatesActions";
import { getTeammatesState } from "./teammatesStore";
import type {
  QueueReasonCode,
  TeammateDelegation,
  TeammateProfile,
  TeammateTask,
} from "./types";

export const CREW_WORKER_SWEEP_INTERVAL_MS = 10_000;
export const MAX_PARALLEL_CAP = 12;

const RUNNING_TASK_STATES = new Set(["working", "waiting"]);

export type CrewRunnerSubmitOutcome = {
  readonly status: string;
  readonly text?: string;
  readonly error?: string;
};

export type CrewRunnerSubmitOptions = {
  readonly hiddenPrompt?: boolean;
  readonly coldCacheBypass?: boolean;
  readonly onSettled?: (outcome: CrewRunnerSubmitOutcome) => void;
};

export type CrewRunnerSubmit = (
  sessionId: string,
  prompt: string,
  options?: CrewRunnerSubmitOptions,
) => unknown;

export interface CrewSweepRunnerDeps {
  readonly getState?: () => ReturnType<typeof getTeammatesState>;
  readonly getSession: (sessionId: string) => Session | undefined;
  readonly ensureSession: (profile: TeammateProfile) => Promise<Session>;
  readonly ensureWorkerSession: (
    task: TeammateTask,
    profile: TeammateProfile,
  ) => Promise<Session>;
  readonly loadSession?: (sessionId: string) => Promise<Session | null>;
  readonly submit: CrewRunnerSubmit;
  readonly upsertTask?: (task: TeammateTask) => Promise<unknown>;
  readonly upsertDelegation?: (
    delegation: TeammateDelegation,
  ) => Promise<unknown>;
  readonly appendAssistantMessage: (
    sessionId: string,
    text: string,
    blockId: string,
  ) => Promise<void>;
  readonly now?: () => number;
  readonly graceMs?: number;
  readonly retryCooldownMs?: number;
  readonly cli?: string;
  readonly checkBudget?: (
    teammateId: string,
  ) => Promise<{ blocked: boolean; reason?: string }>;
  readonly refuseSession?: (session: Session) => Promise<string | undefined>;
  readonly recordUsage?: (input: {
    readonly entryId?: string;
    readonly teammateId: string;
    readonly taskId?: string;
    readonly sessionId: string;
    readonly harness: string;
    readonly model: string;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cacheReadTokens?: number;
    readonly costUsd?: number;
    readonly durationMs: number;
    readonly outcome: string;
  }) => Promise<void>;
  readonly onPauseForBudget?: (teammateId: string) => Promise<void>;
}

export function resolveMaxParallel(setting: number | undefined): number {
  if (!Number.isFinite(setting) || !setting) return 8;
  return Math.min(MAX_PARALLEL_CAP, Math.max(1, Math.round(setting)));
}

export function eligibleStartingTasks(
  tasks: readonly TeammateTask[],
  profiles: readonly TeammateProfile[],
): TeammateTask[] {
  const pausedIds = new Set(
    profiles.filter((p) => p.status === "paused").map((p) => p.id),
  );
  return tasks
    .filter(
      (t) =>
        t.state === "starting" &&
        t.progress?.startedAt === undefined &&
        !t.stoppedByUser &&
        !pausedIds.has(t.teammateId),
    )
    .sort((a, b) => a.createdAt - b.createdAt || a.taskId.localeCompare(b.taskId));
}

export function createCrewSweepRunner(deps: CrewSweepRunnerDeps): {
  tick(): Promise<void>;
  idle(): Promise<void>;
} {
  const getState = deps.getState ?? (() => getTeammatesState());
  const upsertTask = deps.upsertTask ?? ((task: TeammateTask) => upsertTeammateTask(task));
  const upsertDelegation =
    deps.upsertDelegation ??
    ((d: TeammateDelegation) => upsertTeammateDelegation(d));
  const now = deps.now ?? (() => Date.now());

  const attempts = new Map<string, TeammateTask>();

  const settleRuntime = createDelegationSettleRuntime({
    getState,
    getSession: deps.getSession,
    submit: (sessionId, prompt, options) =>
      deps.submit(sessionId, prompt, options),
    upsertDelegation: (d) => upsertDelegation(d),
    now,
    ...(deps.graceMs !== undefined ? { graceMs: deps.graceMs } : {}),
  });

  const recapRuntime = createOwnTaskRecapRuntime({
    getState,
    getSession: deps.getSession,
    submit: (sessionId, prompt, options) =>
      deps.submit(sessionId, prompt, options),
    upsertTask: (t) => upsertTask(t),
    appendAssistantMessage: deps.appendAssistantMessage,
    now,
    ...(deps.graceMs !== undefined ? { graceMs: deps.graceMs } : {}),
    ...(deps.retryCooldownMs !== undefined
      ? { retryCooldownMs: deps.retryCooldownMs }
      : {}),
    ...(deps.cli ? { cli: deps.cli } : {}),
  });

  const patchTask = async (
    base: TeammateTask,
    patch: (fresh: TeammateTask) => TeammateTask,
  ): Promise<void> => {
    const fresh = getState().tasks.find((t) => t.taskId === base.taskId);
    if (!fresh || fresh.teammateId!==base.teammateId || fresh.stoppedByUser || fresh.state !== base.state) return;
    const next = patch(fresh);
    if (next !== fresh) await upsertTask(next);
  };

  const dispatchOne = async (
    candidate: TeammateTask,
    profile: TeammateProfile,
  ): Promise<void> => {
    attempts.delete(candidate.taskId);
    try {
      const budgetCheck: { blocked: boolean; reason?: string } | undefined = deps.checkBudget
        ? await deps.checkBudget(profile.id).catch(() => ({ blocked: false }))
        : undefined;
      if (budgetCheck?.blocked) {
        const pauseReason =
          budgetCheck.reason ||
          "Daily spend cap reached — teammate paused automatically.";
        await (deps.onPauseForBudget
          ? deps.onPauseForBudget(profile.id)
          : setTeammateStatus(profile.id, "paused")
        ).catch(() => undefined);
        await patchTask(candidate, (t) => ({
          ...t,
          state: "queued",
          queueReason: "resume-teammate",
          queueReasonCode: "rate-limit",
          holderTeammateId: undefined,
          progress: { ...(t.progress ?? {}), attention: pauseReason },
          updatedAt: now(),
        })).catch(() => undefined);
        return;
      }

      const session = await deps.ensureWorkerSession(candidate, profile);
      const afterLoad = getState().tasks.find((t) => t.taskId === candidate.taskId);
      if (
        !afterLoad || afterLoad.state !== "starting" ||
        afterLoad.stoppedByUser ||
        afterLoad.progress?.startedAt !== undefined
      ) {
        return;
      }
      const refusal = await deps.refuseSession?.(session).catch(() => undefined);
      if (refusal) {
        await patchTask(candidate, (t) => ({
          ...t,
          state: "failed",
          workerSessionId: session.id,
          resultSummary: refusal,
          progress: { ...(t.progress ?? {}), attention: refusal, endedAt: now() },
          updatedAt: now(),
        }));
        return;
      }

      const taskForPrompt: TeammateTask = {
        ...afterLoad,
        workerSessionId: session.id,
        branch: afterLoad.branch ?? workerBranchForTask(afterLoad),
        state: "working",
        queueReason: undefined,
        queueReasonCode: undefined,
        holderTeammateId: undefined,
        progress: { ...(afterLoad.progress ?? {}), startedAt: now() },
        updatedAt: now(),
      };
      await upsertTask(taskForPrompt);

      const preContextUsed = session.context?.used ?? 0;
      const preBlockCount = session.blocks.length;
      const prompt = buildWorkerTaskPrompt(taskForPrompt, profile);
      const isCurrent = () => {
        const task = getState().tasks.find((t) => t.taskId === candidate.taskId);
        return task && task.teammateId===candidate.teammateId && RUNNING_TASK_STATES.has(task.state) && !task.stoppedByUser &&
          task.progress?.startedAt === taskForPrompt.progress?.startedAt ? task : undefined;
      };
      if (!isCurrent()) return;
      attempts.set(candidate.taskId, taskForPrompt);
      const handleSettled = (outcome: CrewRunnerSubmitOutcome) => {
        if (attempts.get(candidate.taskId) !== taskForPrompt) return;
        attempts.delete(candidate.taskId);
        const current = isCurrent();
        if (!current) return;
        const endedAt = now();
        const settledState =
          outcome.status === "completed"
            ? "completed"
            : outcome.status === "cancelled"
              ? "cancelled"
              : "failed";
        const summary =
          (outcome.text ?? "").trim().slice(0, 600) ||
          (outcome.error ?? "").slice(0, 400) ||
          current.resultSummary;
        const liveSession = deps.getSession(session.id) ?? session;
        const durationMs = Math.max(0, endedAt - (taskForPrompt.progress?.startedAt ?? endedAt));
        const turnUser = [...liveSession.blocks.slice(preBlockCount)]
          .reverse()
          .find((b) => b.role === "user" && !b.draft) ??
          [...liveSession.blocks]
            .reverse()
            .find((b) => b.role === "user" && !b.draft && b.turnMetrics != null);
        const resolvedUsage = resolveTurnTraceMetrics({
          turnMetrics: turnUser?.turnMetrics,
          model: liveSession.model,
          contextUsed: liveSession.context?.used,
          preContextUsed,
          contextCacheReadTokens: liveSession.context?.cache?.cacheReadTokens,
          promptText: prompt,
          assistantText: outcome.text ?? summary ?? "",
        });
        const recordFn = deps.recordUsage;
        if (recordFn) {
          void recordFn({
            entryId: `task-${candidate.taskId}-${endedAt}`,
            teammateId: profile.id,
            taskId: candidate.taskId,
            sessionId: session.id,
            harness: liveSession.harness,
            model: liveSession.model,
            inputTokens: resolvedUsage.inputTokens,
            outputTokens: resolvedUsage.outputTokens,
            cacheReadTokens: resolvedUsage.cachedTokens,
            costUsd: resolvedUsage.costUsd,
            durationMs,
            outcome: settledState,
          }).catch(() => undefined);
        }
        if (settledState === "completed" && (outcome.text || summary)) {
          const proactivity = loadProactivitySettings();
          const enabledSet = new Set(proactivity.enabledTopics);
          const spotted = extractFollowUpsFromText(
            outcome.text || summary || "",
            profile.id,
            candidate.taskId,
          ).filter((f) => enabledSet.has(f.topic));
          for (const item of spotted.slice(0, 3)) {
            void upsertFollowUp(item).catch(() => undefined);
          }
        }
        const isQuiet = Boolean(summary && isQuietWatchReply(summary));
        void patchTask(current, (t) => ({
          ...t,
          state: settledState,
          ...(summary && !isQuiet ? { resultSummary: summary } : {}),
          progress: {
            ...(t.progress ?? {}),
            endedAt,
            ...(outcome.error ? { attention: outcome.error.slice(0, 300) } : {}),
          },
          updatedAt: endedAt,
        })).catch(() => undefined);
      };

      let accepted: unknown;
      try {
        accepted = await deps.submit(session.id, prompt, {
          coldCacheBypass: true,
          onSettled: handleSettled,
        });
      } catch {
        accepted = false;
      }
      if (accepted === false && attempts.delete(candidate.taskId) && isCurrent()) {
        await patchTask(taskForPrompt, (t) => ({
          ...t,
          state: "queued",
          queueReason: "waiting-slot",
          queueReasonCode: "teammate-busy",
          holderTeammateId: profile.id,
          progress: { ...(t.progress ?? {}), startedAt: undefined },
          updatedAt: now(),
        })).catch(() => undefined);
      }
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error ?? "");
      const reasonCode: QueueReasonCode = /worktree|working copy|branch/i.test(errMsg)
        ? "worktree-lock"
        : /browser/i.test(errMsg)
          ? "browser-lock"
          : /429|rate.?limit|quota|budget/i.test(errMsg)
            ? "rate-limit"
            : "concurrency-cap";
      await patchTask(candidate, (t) =>
        t.progress?.startedAt !== undefined
          ? t
          : {
              ...t,
              state: "queued",
              queueReason: "waiting-slot",
              queueReasonCode: reasonCode,
              holderTeammateId: undefined,
              updatedAt: now(),
            },
      ).catch(() => undefined);
    }
  };

  const ensureContextSessionLoaded = async (
    sessionId: string,
    fallbackProfile?: TeammateProfile,
  ): Promise<void> => {
    if (!sessionId || deps.getSession(sessionId)) return;
    if (deps.loadSession) {
      const loaded = await deps.loadSession(sessionId).catch(() => null);
      if (loaded && deps.getSession(loaded.id)) return;
    }
    if (fallbackProfile) {
      await deps.ensureSession(fallbackProfile).catch(() => undefined);
    }
  };

  const sweepInner = async () => {
    const state = getState();
    const maxParallel = resolveMaxParallel(state.settings.maxParallelTasks);
    const busyWorkerCount = state.tasks.filter((t) =>
      RUNNING_TASK_STATES.has(t.state),
    ).length;
    let remainingSlots = Math.max(0, maxParallel - busyWorkerCount);
    const starting = eligibleStartingTasks(state.tasks, state.profiles);

    const toRequeue = starting.slice(remainingSlots);
    starting.length = Math.min(starting.length, remainingSlots);

    for (const task of toRequeue) {
      await patchTask(task, (t) =>
        t.state === "starting" && t.progress?.startedAt === undefined
          ? {
              ...t,
              state: "queued",
              queueReason: "waiting-slot",
              queueReasonCode: "concurrency-cap",
              holderTeammateId: undefined,
              updatedAt: now(),
            }
          : t,
      ).catch(() => undefined);
    }

    const dispatches: Promise<void>[] = [];
    for (const task of starting) {
      if (remainingSlots <= 0) break;
      remainingSlots -= 1;
      const profile = getState().profiles.find((p) => p.id === task.teammateId);
      if (!profile || profile.status === "paused") continue;
      dispatches.push(dispatchOne(task, profile));
    }

    const snapshot = getState();
    const preload: Promise<void>[] = [];
    for (const d of snapshot.delegations) {
      if (d.settledAt === undefined && d.state !== "awaiting-start") {
        const targetProfile = snapshot.profiles.find((p) => p.id === d.toTeammateId);
        preload.push(ensureContextSessionLoaded(d.toSessionId, targetProfile));
      }
      if (d.settledAt !== undefined && d.reportedAt === undefined && d.state !== "cancelled") {
        const fromProfile = snapshot.profiles.find((p) => p.id === d.fromTeammateId);
        preload.push(ensureContextSessionLoaded(d.fromSessionId, fromProfile));
      }
    }
    for (const profile of snapshot.profiles) {
      if (deps.getSession(profile.sessionId)) continue;
      const hasRecapCandidate = snapshot.tasks.some(
        (t) =>
          t.teammateId === profile.id &&
          (t.state === "completed" || t.state === "failed") &&
          !t.stoppedByUser &&
          !t.progress?.recapDeliveredAt,
      );
      if (hasRecapCandidate) preload.push(ensureContextSessionLoaded(profile.sessionId, profile));
    }
    await Promise.all(preload);
    await Promise.all(dispatches);

    await settleRuntime.sweep();
    await recapRuntime.sweep();
  };

  let tail: Promise<void> = Promise.resolve();
  let queuedRun: Promise<void> | null = null;

  const runOnce = async (): Promise<void> => {
    await sweepInner().catch(() => undefined);
  };

  return {
    tick(): Promise<void> {
      if (queuedRun) return queuedRun;
      const runStart = () => {
        queuedRun = null;
        return runOnce();
      };
      const next = tail.then(runStart, runStart);
      queuedRun = next;
      tail = next.catch(() => undefined);
      return next;
    },
    idle(): Promise<void> {
      return tail.then(() => undefined);
    },
  };
}
