import type { Session } from "../../sessions/model/session";
import { isSilentReplyText } from "./coordinatorCheckin.logic";
import {
  renderOwnTaskFallback,
  renderOwnTaskReport,
  type FinishedWorkGroup,
  type OwnTaskFallbackTask,
} from "./teammatePrompts";
import { blockTime, TEAMMATE_REPORT_MESSAGE_PREFIX } from "./teammateThread.logic";
import { upsertTeammateTask } from "./teammatesActions";
import { getTeammatesState } from "./teammatesStore";
import { SELF_STEPS_PER_REQUEST } from "./templates";
import type { TeammateTask } from "./types";

export const RECAP_GRACE_MS = 60_000;
export const RECAP_RETRY_COOLDOWN_MS = 15_000;
export const MAX_RECAP_ATTEMPTS = 2;
const IN_FLIGHT_RECAP_STALE_MS = 5 * 60_000;

export function hashString(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function outcomeLinkForTask(task: TeammateTask): string | null {
  const prUrl = task.progress?.pr?.url?.trim();
  if (prUrl) return prUrl;
  return task.workerSessionId ? `thread://${task.workerSessionId}` : null;
}

export function isTaskRecapCovered(
  task: TeammateTask,
  session: Session | undefined,
  sinceMs: number,
): boolean {
  if (!session) return false;
  const link = outcomeLinkForTask(task);
  const replies = session.blocks.filter(
    (b) =>
      b.role === "assistant" &&
      !b.internal &&
      !b.tool &&
      !!b.text.trim() &&
      !isSilentReplyText(b.text) &&
      blockTime(b, 0) >= sinceMs - 1_000,
  );
  if (replies.length === 0) return false;
  if (link) return replies.some((b) => b.text.includes(link));
  return true;
}

export function isRecapEligibleTask(task: TeammateTask): boolean {
  return (
    (task.state === "completed" || task.state === "failed") &&
    !task.stoppedByUser &&
    !task.progress?.recapDeliveredAt
  );
}

export interface RecapTaskGroup {
  readonly key: string;
  readonly teammateId: string;
  readonly tasks: readonly TeammateTask[];
}

export function groupRecapTasks(
  tasks: readonly TeammateTask[],
  mode: "request" | "task",
): RecapTaskGroup[] {
  const buckets = new Map<string, TeammateTask[]>();
  for (const task of tasks) {
    if (!isRecapEligibleTask(task)) continue;
    const key =
      mode === "task"
        ? `task:${task.taskId}`
        : `request:${task.sourceMessageId || "earlier"}`;
    const bucketKey = `${task.teammateId}::${key}`;
    const list = buckets.get(bucketKey) ?? [];
    list.push(task);
    buckets.set(bucketKey, list);
  }
  const out: RecapTaskGroup[] = [];
  for (const list of buckets.values()) {
    const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt || a.taskId.localeCompare(b.taskId));
    const first = sorted[0]!;
    const key =
      mode === "task"
        ? `task:${first.taskId}`
        : `request:${first.sourceMessageId || "earlier"}`;
    out.push({ key, teammateId: first.teammateId, tasks: sorted });
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

export type RecapGroupAction =
  | { readonly kind: "covered" }
  | { readonly kind: "wait" }
  | { readonly kind: "retry"; readonly attempt: number }
  | { readonly kind: "fallback" };

export function evaluateRecapGroup(input: {
  readonly tasks: readonly TeammateTask[];
  readonly session: Session | undefined;
  readonly now: number;
  readonly graceMs?: number;
  readonly retryCooldownMs?: number;
  readonly inFlight?: boolean;
}): RecapGroupAction {
  const graceMs = input.graceMs ?? RECAP_GRACE_MS;
  const retryCooldownMs = input.retryCooldownMs ?? RECAP_RETRY_COOLDOWN_MS;
  const { tasks, session, now } = input;
  if (tasks.length === 0) return { kind: "covered" };
  if (input.inFlight || session?.busy) return { kind: "wait" };

  const maxTaskEndedAt = Math.max(
    ...tasks.map((t) => t.progress?.endedAt ?? t.updatedAt ?? t.createdAt),
  );
  const attempts = Math.max(0, ...tasks.map((t) => t.progress?.recapAttempts ?? 0));
  const lastAttemptAt = Math.max(
    0,
    ...tasks.map((t) => t.progress?.lastRecapAttemptAt ?? 0),
  );

  const coverageSince = attempts > 0 ? Math.max(maxTaskEndedAt, lastAttemptAt) : maxTaskEndedAt;
  const uncovered = tasks.filter((t) => !isTaskRecapCovered(t, session, coverageSince));
  if (uncovered.length === 0) return { kind: "covered" };

  if (attempts === 0) {
    if (now - maxTaskEndedAt < graceMs) return { kind: "wait" };
    return { kind: "retry", attempt: 1 };
  }
  if (now - lastAttemptAt < retryCooldownMs) return { kind: "wait" };
  if (attempts < MAX_RECAP_ATTEMPTS) return { kind: "retry", attempt: attempts + 1 };
  return { kind: "fallback" };
}

export function ownTaskFallbackInput(
  groupTasks: readonly TeammateTask[],
  allTasksOfMate: readonly TeammateTask[],
): { ended: OwnTaskFallbackTask[]; stillRunning: string[] } {
  const ended: OwnTaskFallbackTask[] = groupTasks.map((t) => {
    const pr = t.progress?.pr;
    return {
      title: t.title,
      failed: t.state === "failed",
      pr: pr ? { number: pr.number, url: pr.url, state: pr.state } : null,
      branch: t.branch ?? t.progress?.branch ?? null,
      error: t.state === "failed" ? t.resultSummary ?? "Task failed." : null,
    };
  });
  const stillRunning = allTasksOfMate
    .filter(
      (t) =>
        ["queued", "starting", "working", "waiting"].includes(t.state) &&
        !t.stoppedByUser,
    )
    .map((t) => t.title);
  return { ended, stillRunning };
}

export function renderOwnTaskRecapPrompt(input: {
  readonly groupKey: string;
  readonly tasks: readonly TeammateTask[];
  readonly allTasksOfMate: readonly TeammateTask[];
  readonly session?: Session;
  readonly attempt: number;
  readonly cli?: string;
}): string {
  const first = input.tasks[0];
  const sourceMessageId = first?.sourceMessageId ?? null;
  const requestBlock = sourceMessageId
    ? input.session?.blocks.find((b) => b.id === sourceMessageId && b.role === "user")
    : undefined;
  const selfStepsUsed = input.allTasksOfMate.filter(
    (t) =>
      (t.sourceMessageId || "earlier") === (sourceMessageId || "earlier") &&
      t.progress?.selfStep === true,
  ).length;
  const group: FinishedWorkGroup = {
    sourceMessageId,
    requestText: requestBlock ? requestBlock.text.trim().slice(0, 300) : null,
    ended: input.tasks.map((t) => {
      const pr = t.progress?.pr;
      const observed = pr
        ? `PR #${pr.number} ${pr.state} (${pr.url})`
        : t.branch
          ? `branch ${t.branch}`
          : null;
      return {
        title: t.title,
        state: t.state,
        resultSummary: t.resultSummary ?? null,
        threadId: t.workerSessionId ?? null,
        observed,
      };
    }),
    stillRunning: input.allTasksOfMate
      .filter((t) => ["queued", "starting", "working", "waiting"].includes(t.state))
      .map((t) => t.title),
    mustSpeak: true,
    stepsLeft: Math.max(0, SELF_STEPS_PER_REQUEST - selfStepsUsed),
  };
  return `${TEAMMATE_REPORT_MESSAGE_PREFIX}recap:${input.groupKey}:${input.attempt}\n\n${renderOwnTaskReport([group], input.cli)}`;
}

export interface OwnTaskRecapDeps {
  readonly getState?: () => ReturnType<typeof getTeammatesState>;
  readonly getSession: (sessionId: string) => Session | undefined;
  readonly submit: (
    sessionId: string,
    prompt: string,
    options?: { hiddenPrompt?: boolean; coldCacheBypass?: boolean; onSettled?: (outcome: { status: string }) => void },
  ) => unknown;
  readonly upsertTask?: (task: TeammateTask) => Promise<unknown>;
  readonly appendAssistantMessage: (
    sessionId: string,
    text: string,
    blockId: string,
  ) => Promise<void>;
  readonly now?: () => number;
  readonly graceMs?: number;
  readonly retryCooldownMs?: number;
  readonly cli?: string;
}

export function createOwnTaskRecapRuntime(deps: OwnTaskRecapDeps): {
  sweep(): Promise<void>;
  idle(): Promise<void>;
} {
  const getState = deps.getState ?? (() => getTeammatesState());
  const upsertTask = deps.upsertTask ?? ((task: TeammateTask) => upsertTeammateTask(task));
  const now = deps.now ?? (() => Date.now());
  const inFlightGroups = new Map<string, number>();
  const appendedBlocks = new Set<string>();
  let sweepChain: Promise<void> = Promise.resolve();

  const isGroupInFlight = (key: string): boolean => {
    const started = inFlightGroups.get(key);
    if (started === undefined) return false;
    if (now() - started >= IN_FLIGHT_RECAP_STALE_MS) {
      inFlightGroups.delete(key);
      return false;
    }
    return true;
  };

  const patchGroupProgress = async (
    groupTasks: readonly TeammateTask[],
    patch: (task: TeammateTask) => TeammateTask,
  ) => {
    for (const row of groupTasks) {
      const fresh = getState().tasks.find((t) => t.taskId === row.taskId);
      if (!fresh) continue;
      await upsertTask(patch(fresh)).catch(() => undefined);
    }
  };

  const sweepInner = async () => {
    const state = getState();
    const mode = state.settings.recapMode === "task" ? "task" : "request";
    for (const profile of state.profiles) {
      const session = deps.getSession(profile.sessionId);
      if (!session) continue;
      for (const task of getState().tasks) {
        if (task.teammateId !== profile.id || !isRecapEligibleTask(task)) continue;
        const endedAt = task.progress?.endedAt ?? task.updatedAt ?? task.createdAt;
        if (!isTaskRecapCovered(task, session, endedAt)) continue;
        await patchGroupProgress([task], (fresh) => ({
          ...fresh,
          progress: { ...(fresh.progress ?? {}), recapDeliveredAt: now() },
          updatedAt: now(),
        }));
      }
      const mateTasks = getState().tasks.filter((t) => t.teammateId === profile.id);
      const groups = groupRecapTasks(mateTasks, mode);
      for (const group of groups) {
        const groupTasks = getState()
          .tasks.filter((t) => isRecapEligibleTask(t) && t.teammateId === profile.id)
          .filter((t) =>
            mode === "task"
              ? `task:${t.taskId}` === group.key
              : `request:${t.sourceMessageId || "earlier"}` === group.key,
          );
        if (groupTasks.length === 0) continue;
        const inFlightKey = `${profile.id}::${group.key}`;
        const action = evaluateRecapGroup({
          tasks: groupTasks,
          session: deps.getSession(profile.sessionId) ?? session,
          now: now(),
          ...(deps.graceMs !== undefined ? { graceMs: deps.graceMs } : {}),
          ...(deps.retryCooldownMs !== undefined ? { retryCooldownMs: deps.retryCooldownMs } : {}),
          inFlight: isGroupInFlight(inFlightKey),
        });

        if (action.kind === "wait") continue;

        if (action.kind === "covered") {
          await patchGroupProgress(groupTasks, (task) => ({
            ...task,
            progress: { ...(task.progress ?? {}), recapDeliveredAt: now() },
            updatedAt: now(),
          }));
          continue;
        }

        if (action.kind === "retry") {
          inFlightGroups.set(inFlightKey, now());
          const attemptAt = now();
          await patchGroupProgress(groupTasks, (task) => ({
            ...task,
            progress: {
              ...(task.progress ?? {}),
              recapAttempts: action.attempt,
              lastRecapAttemptAt: attemptAt,
              recapKey: group.key,
            },
            updatedAt: attemptAt,
          }));
          const prompt = renderOwnTaskRecapPrompt({
            groupKey: group.key,
            tasks: groupTasks,
            allTasksOfMate: getState().tasks.filter((t) => t.teammateId === profile.id),
            session: deps.getSession(profile.sessionId) ?? session,
            attempt: action.attempt,
            ...(deps.cli ? { cli: deps.cli } : {}),
          });
          let accepted: unknown;
          try {
            accepted = deps.submit(profile.sessionId, prompt, {
              hiddenPrompt: true,
              coldCacheBypass: true,
              onSettled: () => {
                inFlightGroups.delete(inFlightKey);
              },
            });
          } catch {
            inFlightGroups.delete(inFlightKey);
            continue;
          }
          const resolved = accepted instanceof Promise ? await accepted : accepted;
          if (resolved === false) {
            inFlightGroups.delete(inFlightKey);
          }
          continue;
        }

        const blockId = `teammate-recap-fallback-${hashString(`${profile.id}:${group.key}`)}`;
        const currentSession = deps.getSession(profile.sessionId) ?? session;
        const alreadyAppended =
          appendedBlocks.has(blockId) || currentSession.blocks.some((b) => b.id === blockId);
        if (!alreadyAppended) {
          const fallback = ownTaskFallbackInput(
            groupTasks,
            getState().tasks.filter((t) => t.teammateId === profile.id),
          );
          await deps.appendAssistantMessage(
            profile.sessionId,
            renderOwnTaskFallback(fallback),
            blockId,
          );
          appendedBlocks.add(blockId);
        }
        await patchGroupProgress(groupTasks, (task) => ({
          ...task,
          progress: {
            ...(task.progress ?? {}),
            recapDeliveredAt: now(),
            recapFallbackAt: now(),
          },
          updatedAt: now(),
        }));
      }
    }
  };

  return {
    sweep(): Promise<void> {
      sweepChain = sweepChain.then(sweepInner, sweepInner).catch(() => undefined);
      return sweepChain;
    },
    idle(): Promise<void> {
      return sweepChain.then(() => undefined);
    },
  };
}
