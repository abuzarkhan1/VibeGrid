import type { Block } from "../../sessions/model/session";
import { isSilentReplyText } from "./coordinatorCheckin.logic";
import { blockTime } from "./teammateThread.logic";
import type {
  TeammateDelegation,
  TeammateProfile,
  TeammateStatus,
  TeammateTask,
} from "./types";

export const OPEN_TASK_STATES: ReadonlySet<string> = new Set([
  "queued",
  "starting",
  "working",
  "waiting",
]);

export type TeammateRuntimeSignals = {
  readonly busySessionIds?: ReadonlySet<string>;
  readonly approvalSessionIds?: ReadonlySet<string>;
  readonly questionSessionIds?: ReadonlySet<string>;
  readonly sessionLastActivity?: ReadonlyMap<string, number>;
  readonly sessionPreview?: ReadonlyMap<string, string>;
};

export function latestVisibleReplyAt(blocks: readonly Block[]): number | null {
  let last = 0;
  blocks.forEach((block, index) => {
    if (block.role !== "assistant" || block.internal || block.tool) return;
    if (!block.text.trim() || isSilentReplyText(block.text)) return;
    const at = blockTime(block, 0);
    if (at >= last) last = at || index + 1;
  });
  return last > 0 ? last : null;
}

export function hasUnreadReply(
  profile: Pick<TeammateProfile, "readAt" | "markedUnread"> & { createdAt?: number },
  latestReplyAt: number | null,
): boolean {
  if (profile.markedUnread) return true;
  if (!latestReplyAt) return false;
  const baseline = profile.readAt ?? profile.createdAt;
  if (!baseline) return true;
  return latestReplyAt > baseline;
}

export function countUnreadSince(
  blocks: readonly Block[],
  sinceAt: number | undefined,
): number {
  if (!sinceAt) return 0;
  let count = 0;
  for (const block of blocks) {
    if (block.role !== "assistant" || block.internal || block.tool) continue;
    if (!block.text.trim() || isSilentReplyText(block.text)) continue;
    if (blockTime(block, 0) > sinceAt) count += 1;
  }
  return count;
}

export type TeammateListEntry = {
  readonly profile: TeammateProfile;
  readonly status: TeammateStatus;
  readonly unread: boolean;
  readonly unreadCount: number;
  readonly lastReplyAt: number | null;
  readonly activityAt: number;
  readonly preview: string;
  readonly waitingLine: string | null;
  readonly needsYou: boolean;
};

export type TeammateWaitReason =
  | { readonly kind: "start"; readonly brief: string }
  | { readonly kind: "approval" }
  | { readonly kind: "question" }
  | { readonly kind: "task"; readonly title: string; readonly taskId: string }
  | { readonly kind: "unknown" };

export function teammateWaitReason(input: {
  readonly teammateId: string;
  readonly delegations: readonly TeammateDelegation[];
  readonly tasks: readonly TeammateTask[];
  readonly hasPendingApprovals?: boolean;
  readonly hasPendingQuestion?: boolean;
}): TeammateWaitReason {
  const start = input.delegations.find(
    (d) => d.toTeammateId === input.teammateId && d.state === "awaiting-start",
  );
  if (start) return { kind: "start", brief: start.brief };
  if (input.hasPendingApprovals) return { kind: "approval" };
  if (input.hasPendingQuestion) return { kind: "question" };
  const task = input.tasks.find(
    (t) => t.teammateId === input.teammateId && t.state === "waiting",
  );
  if (task) return { kind: "task", title: task.title, taskId: task.taskId };
  return { kind: "unknown" };
}

export function waitReasonText(reason: TeammateWaitReason): string {
  switch (reason.kind) {
    case "start":
      return `Start: ${reason.brief}`;
    case "approval":
      return "Approval";
    case "question":
      return "Question";
    case "task":
      return `Task: ${reason.title}`;
    default:
      return "Reply";
  }
}

export function deriveListEntry(
  profile: TeammateProfile,
  input: {
    readonly tasks: readonly TeammateTask[];
    readonly delegations: readonly TeammateDelegation[];
    readonly signals?: TeammateRuntimeSignals;
    readonly sessionBlocks?: readonly Block[];
    readonly now?: number;
  },
): TeammateListEntry {
  const { signals = {} } = input;
  const ownTasks = input.tasks.filter((t) => t.teammateId === profile.id);
  const activeTaskCount = ownTasks.filter(
    (t) => t.state === "working" || t.state === "starting" || t.state === "queued",
  ).length;
  const waitingTasks = ownTasks.filter((t) => t.state === "waiting");
  const awaitingStarts = input.delegations.filter(
    (d) => d.toTeammateId === profile.id && d.state === "awaiting-start",
  );
  const hasApproval = signals.approvalSessionIds?.has(profile.sessionId) ?? false;
  const hasQuestion = signals.questionSessionIds?.has(profile.sessionId) ?? false;
  const workerApproval =
    hasApproval ||
    waitingTasks.some((t) =>
      t.workerSessionId ? signals.approvalSessionIds?.has(t.workerSessionId) : false,
    );
  const workerQuestion = waitingTasks.some((t) =>
    t.workerSessionId ? signals.questionSessionIds?.has(t.workerSessionId) : false,
  );
  const sessionBusy = signals.busySessionIds?.has(profile.sessionId) ?? false;
  const workerBusy = ownTasks.some(
    (t) =>
      (t.state === "working" || t.state === "starting") &&
      t.workerSessionId !== undefined &&
      signals.busySessionIds?.has(t.workerSessionId),
  );

  let status: TeammateStatus = profile.status;
  if (status !== "paused") {
    if (awaitingStarts.length > 0 || workerApproval || workerQuestion || waitingTasks.length > 0) {
      status = "waiting";
    } else if (sessionBusy || workerBusy || activeTaskCount > 0) {
      status = "working";
    } else if (
      profile.status === "working" ||
      (profile.status === "waiting" && signals.busySessionIds !== undefined)
    ) {
      status = "idle";
    }
  }

  const lastReplyAt = signals.sessionLastActivity?.get(profile.sessionId) ?? null;
  const unread = hasUnreadReply(profile, lastReplyAt);
  const counted =
    input.sessionBlocks && unread
      ? countUnreadSince(input.sessionBlocks, profile.readAt)
      : 0;
  const unreadCount = unread ? Math.max(1, counted) : 0;
  const waitingReason =
    status === "waiting"
      ? teammateWaitReason({
          teammateId: profile.id,
          delegations: input.delegations,
          tasks: input.tasks,
          hasPendingApprovals: workerApproval || hasApproval,
          hasPendingQuestion: workerQuestion || hasQuestion,
        })
      : null;
  const waitingLine = waitingReason ? `Waiting for you: ${waitReasonText(waitingReason)}` : null;
  const preview =
    signals.sessionPreview?.get(profile.sessionId)?.trim() ||
    (status === "working" ? "Working on it…" : profile.role || profile.name);
  const activityAt = Math.max(profile.createdAt, lastReplyAt ?? 0, profile.updatedAt);
  return {
    profile,
    status,
    unread,
    unreadCount,
    lastReplyAt,
    activityAt,
    preview: waitingLine ? waitingLine : preview,
    waitingLine,
    needsYou: status === "waiting",
  };
}

export type TeammateRailLayout = {
  readonly tiles: readonly TeammateListEntry[];
  readonly needsYou: readonly TeammateListEntry[];
  readonly rest: readonly TeammateListEntry[];
  readonly alone: boolean;
  readonly order: readonly TeammateListEntry[];
};

export function buildTeammateRailLayout(
  entries: readonly TeammateListEntry[],
): TeammateRailLayout {
  const main = entries.filter((e) => e.profile.kind === "main");
  const pinned = entries
    .filter((e) => e.profile.kind !== "main" && e.profile.pinned)
    .sort((a, b) => b.activityAt - a.activityAt);
  const others = entries
    .filter((e) => e.profile.kind !== "main" && !e.profile.pinned)
    .sort((a, b) => b.activityAt - a.activityAt);
  const ordered = [...main, ...pinned, ...others];
  const isTile = (e: TeammateListEntry) =>
    (e.profile.kind === "main" || e.profile.pinned) && !e.needsYou;
  const needsYou = ordered.filter((e) => e.needsYou);
  const tiles = ordered.filter((e) => !e.needsYou && isTile(e));
  const rest = ordered.filter((e) => !e.needsYou && !isTile(e));
  return {
    tiles,
    needsYou,
    rest,
    alone: ordered.length > 0 && ordered.every((e) => e.profile.kind === "main"),
    order: [...tiles, ...needsYou, ...rest],
  };
}

export function turnStartedOpenWork(
  input: {
    readonly delegations: readonly TeammateDelegation[];
    readonly tasks: readonly TeammateTask[];
  },
  teammateId: string,
  turnId?: string,
): boolean {
  const delegationOpen = input.delegations.some(
    (d) =>
      d.fromTeammateId === teammateId &&
      !d.settledAt &&
      d.state !== "completed" &&
      d.state !== "failed" &&
      d.state !== "cancelled" &&
      (turnId === undefined || d.fromTurnId === undefined || d.fromTurnId === turnId),
  );
  if (delegationOpen) return true;
  return input.tasks.some(
    (t) =>
      t.teammateId === teammateId &&
      OPEN_TASK_STATES.has(t.state) &&
      (turnId === undefined || t.delegationTurnId === undefined || t.delegationTurnId === turnId),
  );
}

export function teammateCompletionNotice(
  input: {
    readonly profiles: readonly TeammateProfile[];
    readonly delegations: readonly TeammateDelegation[];
    readonly tasks: readonly TeammateTask[];
  },
  sessionId: string,
  turnId?: string,
): { kind: "quiet" | "teammate" | "worker"; teammate?: TeammateProfile } {
  const mate = input.profiles.find((p) => p.sessionId === sessionId);
  if (mate) {
    if (turnStartedOpenWork(input, mate.id, turnId)) return { kind: "quiet" };
    return { kind: "teammate", teammate: mate };
  }
  if (input.tasks.some((t) => t.workerSessionId === sessionId)) return { kind: "quiet" };
  return { kind: "worker" };
}

export type TeammateNotificationInput = {
  readonly enabled: boolean;
  readonly windowFocused: boolean;
  readonly openTeammateId: string | null;
  readonly previousStatus?: TeammateStatus;
  readonly nextStatus: TeammateStatus;
  readonly finalReportLanded?: boolean;
  readonly startedOpenWork?: boolean;
  readonly isWorkerThread?: boolean;
  readonly waitReason?: TeammateWaitReason;
};

export type TeammateNotificationDecision =
  | { readonly notify: false }
  | {
      readonly notify: true;
      readonly title: string;
      readonly body: string;
      readonly target: { readonly teammateId: string; readonly taskId?: string };
    };

export function teammateNotificationDecision(
  profile: TeammateProfile,
  input: TeammateNotificationInput,
): TeammateNotificationDecision {
  if (!input.enabled || input.isWorkerThread) return { notify: false };
  if (input.openTeammateId === profile.id && input.windowFocused) return { notify: false };
  const waitingTransition =
    input.nextStatus === "waiting" &&
    input.previousStatus !== undefined &&
    input.previousStatus !== "waiting";
  if (waitingTransition) {
    const reason = input.waitReason ? waitReasonText(input.waitReason) : "Needs your input";
    return {
      notify: true,
      title: profile.name,
      body: `Waiting for you: ${reason}`,
      target:
        input.waitReason?.kind === "task"
          ? { teammateId: profile.id, taskId: input.waitReason.taskId }
          : { teammateId: profile.id },
    };
  }
  if (input.finalReportLanded && !input.startedOpenWork) {
    return {
      notify: true,
      title: profile.name,
      body: `${profile.name} has an update`,
      target: { teammateId: profile.id },
    };
  }
  return { notify: false };
}
