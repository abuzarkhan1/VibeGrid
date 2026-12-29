import { focusMode } from "./crewPreferences";
import { invoke } from "@tauri-apps/api/core";
import { type Block, type Session } from "../../sessions/model/session";
import {
  allowsProjectNotification,
  type NotificationSubject,
} from "../../notifications/model/notificationPreferences";
import { knownNotificationProject } from "../../notifications/model/notificationProjects";
import {
  cachedNotificationPermission,
  loadNotificationsEnabled,
  shouldNotify,
} from "../../notifications/model/notifications";
import { loadSoundsEnabled, playCue } from "../../settings/model/sounds";
import {
  notificationChoices,
  loadCrewSoundChoice,
  playCrewSound,

} from "./teammateNotifyPrefs";
import { isSilentReplyText } from "./coordinatorCheckin.logic";
import { blockTime, isMessageBubbleText } from "./teammateThread.logic";
import { buildTeammateRuntimeSignals } from "./teammateRuntime";
import {
  deriveListEntry,
  teammateCompletionNotice,
  teammateNotificationDecision,
  teammateWaitReason,
  type TeammateNotificationDecision,
  type TeammateWaitReason,
} from "./unread.logic";
import type {
  TeammateDelegation,
  TeammateProfile,
  TeammateStatus,
  TeammateTask,
} from "./types";

export const TEAMMATE_NOTIFICATION_OPEN_PREFIX = "teammate-open:";
export const TEAMMATE_NOTIFICATION_TASK_PREFIX = "teammate-task:";
const MAX_TRACKED_REPLY_KEYS = 400;

export function buildTeammateNotificationToken(target: {
  teammateId: string;
  taskId?: string;
}): string {
  const teammateId = target.teammateId.replace(/[:/\s]/g, "");
  const taskId = target.taskId?.replace(/[:/\s]/g, "");
  return taskId
    ? `${TEAMMATE_NOTIFICATION_TASK_PREFIX}${teammateId}:${taskId}`
    : `${TEAMMATE_NOTIFICATION_OPEN_PREFIX}${teammateId}`;
}

export function parseTeammateNotificationToken(
  token: string,
): { teammateId: string; taskId?: string } | null {
  if (token.startsWith(TEAMMATE_NOTIFICATION_OPEN_PREFIX)) {
    const teammateId = token.slice(TEAMMATE_NOTIFICATION_OPEN_PREFIX.length);
    if (!teammateId || /[:\/\s]/.test(teammateId)) return null;
    return { teammateId };
  }
  if (token.startsWith(TEAMMATE_NOTIFICATION_TASK_PREFIX)) {
    const rest = token.slice(TEAMMATE_NOTIFICATION_TASK_PREFIX.length);
    const separator = rest.indexOf(":");
    if (separator <= 0) return null;
    const teammateId = rest.slice(0, separator);
    const taskId = rest.slice(separator + 1);
    if (!teammateId || !taskId || /[:\/\s]/.test(taskId)) return null;
    return { teammateId, taskId };
  }
  return null;
}

export function routeTeammateNotificationClick(
  token: string,
  openTeammate: (teammateId: string, taskId?: string | null) => void,
): boolean {
  const parsed = parseTeammateNotificationToken(token);
  if (!parsed) return false;
  openTeammate(parsed.teammateId, parsed.taskId ?? null);
  return true;
}

export function lastVisibleTeammateReply(session: Session): Block | undefined {
  for (let index = session.blocks.length - 1; index >= 0; index -= 1) {
    const block = session.blocks[index]!;
    if (block.role !== "assistant") continue;
    if (block.internal || block.tool || block.approval || block.draft) continue;
    if (!block.text.trim() || isSilentReplyText(block.text)) continue;
    if (!isMessageBubbleText(block)) continue;
    return block;
  }
  return undefined;
}

export type PlannedTeammateNotification = {
  readonly profile: TeammateProfile;
  readonly title: string;
  readonly body: string;
  readonly token: string;
  readonly isQuestion?:boolean;
  readonly category: "agentInput" | "agentFinished";
  readonly windowFocused: boolean;
  readonly target: { readonly teammateId: string; readonly taskId?: string };
};

export type TeammateNotificationPlannerInput = {
  readonly profiles: readonly TeammateProfile[];
  readonly delegations: readonly TeammateDelegation[];
  readonly tasks: readonly TeammateTask[];
  readonly sessions: readonly Session[];
  readonly enabled: boolean;
  readonly windowFocused: boolean;
  readonly openTeammateId: string | null;
  readonly activeSessionId?: string | null;
  readonly previousStatuses: ReadonlyMap<string, TeammateStatus>;
  readonly previousBusy: ReadonlyMap<string, boolean>;
  readonly notifiedReplyKeys: ReadonlySet<string>;
};

export type TeammateNotificationPlan = {
  readonly notifications: PlannedTeammateNotification[];
  readonly nextStatuses: Map<string, TeammateStatus>;
  readonly nextBusy: Map<string, boolean>;
  readonly notifiedReplyKeys: Set<string>;
};

function waitReasonFor(
  profile: TeammateProfile,
  tasks: readonly TeammateTask[],
  delegations: readonly TeammateDelegation[],
  approvalSessionIds: ReadonlySet<string>,
  questionSessionIds: ReadonlySet<string>,
): TeammateWaitReason {
  const ownTasks = tasks.filter((task) => task.teammateId === profile.id);
  const hasPendingApprovals =
    approvalSessionIds.has(profile.sessionId) ||
    ownTasks.some(
      (task) =>
        task.workerSessionId !== undefined &&
        approvalSessionIds.has(task.workerSessionId),
    );
  const hasPendingQuestion =
    questionSessionIds.has(profile.sessionId) ||
    ownTasks.some(
      (task) =>
        task.workerSessionId !== undefined &&
        questionSessionIds.has(task.workerSessionId),
    );
  return teammateWaitReason({
    teammateId: profile.id,
    delegations,
    tasks,
    hasPendingApprovals,
    hasPendingQuestion,
  });
}

export function planTeammateNotifications(
  input: TeammateNotificationPlannerInput,
): TeammateNotificationPlan {
  const notifications: PlannedTeammateNotification[] = [];
  const nextStatuses = new Map<string, TeammateStatus>();
  const nextBusy = new Map<string, boolean>();
  const notifiedReplyKeys = new Set(input.notifiedReplyKeys);
  const signals = buildTeammateRuntimeSignals(input.sessions as Session[]);
  const approvalIds = signals.approvalSessionIds ?? new Set<string>();
  const questionIds = signals.questionSessionIds ?? new Set<string>();
  const context = { tasks: input.tasks, delegations: input.delegations };

  for (const profile of input.profiles) {
    const entry = deriveListEntry(profile, {
      tasks: input.tasks,
      delegations: input.delegations,
      signals,
    });
    const previousStatus = input.previousStatuses.get(profile.id);
    nextStatuses.set(profile.id, entry.status);
    const session = input.sessions.find((item) => item.id === profile.sessionId);
    const busy = session?.busy ?? false;
    nextBusy.set(profile.sessionId, busy);

    const openHere =
      input.openTeammateId === profile.id ||
      (input.activeSessionId != null && input.activeSessionId === profile.sessionId);
    const openTeammateId = openHere ? profile.id : null;
    const previousStatusForDecision = previousStatus ?? entry.status;

    const statusDecision: TeammateNotificationDecision = teammateNotificationDecision(
      profile,
      {
        enabled: input.enabled,
        windowFocused: input.windowFocused,
        openTeammateId,
        previousStatus: previousStatusForDecision,
        nextStatus: entry.status,
        isWorkerThread: false,
        waitReason: waitReasonFor(
          profile,
          input.tasks,
          input.delegations,
          approvalIds,
          questionIds,
        ),
      },
    );

    if (statusDecision.notify) {
      notifications.push({
        profile,
        title: statusDecision.title,
        body: statusDecision.body,
        token: buildTeammateNotificationToken(statusDecision.target),
        isQuestion:questionIds.has(profile.sessionId),
        category: "agentInput",
        windowFocused: input.windowFocused,
        target: statusDecision.target,
      });
      continue;
    }

    const wasBusy = input.previousBusy.get(profile.sessionId) ?? false;
    if (!wasBusy || busy || !session) continue;
    if (entry.status === "waiting") continue;
    const completion = teammateCompletionNotice(
      { profiles: input.profiles as TeammateProfile[], ...context },
      session.id,
    );
    if (completion.kind !== "teammate" || !completion.teammate) continue;
    const reply = lastVisibleTeammateReply(session);
    if (!reply) continue;
    const replyKey = `${session.id}:${reply.id || blockTime(reply, 0)}`;
    if (notifiedReplyKeys.has(replyKey)) continue;
    const reportDecision = teammateNotificationDecision(profile, {
      enabled: input.enabled,
      windowFocused: input.windowFocused,
      openTeammateId,
      previousStatus: entry.status,
      nextStatus: entry.status,
      finalReportLanded: true,
      startedOpenWork: false,
      isWorkerThread: false,
    });
    if (!reportDecision.notify) continue;
    notifiedReplyKeys.add(replyKey);
    notifications.push({
      profile,
      title: reportDecision.title,
      body: reportDecision.body,
      token: buildTeammateNotificationToken(reportDecision.target),
      category: "agentFinished",
      windowFocused: input.windowFocused,
      target: reportDecision.target,
    });
  }

  if (notifiedReplyKeys.size > MAX_TRACKED_REPLY_KEYS) {
    for (const key of Array.from(notifiedReplyKeys).slice(0, notifiedReplyKeys.size - MAX_TRACKED_REPLY_KEYS)) {
      notifiedReplyKeys.delete(key);
    }
  }

  return { notifications, nextStatuses, nextBusy, notifiedReplyKeys };
}

export type AnnounceTeammateNotificationDeps = {
  invokeShow: (command: string, args: Record<string, unknown>) => Promise<unknown>;
  now: () => number;
  cue: (kind: "turnFinished" | "inputRequested", subject: NotificationSubject) => void;
};

export async function announceTeammateNotification(
  item: PlannedTeammateNotification,
  deps?: Partial<AnnounceTeammateNotificationDeps>,
): Promise<boolean> {
  const invokeShow = deps?.invokeShow ?? ((command, args) => invoke(command, args));
  const now = deps?.now ?? (() => Date.now());
  const cue = deps?.cue ?? ((kind, subject) => void playCue(kind, subject));


  const looksLikeError = /\b(failed|error|crash|cap hit|blocked)\b/i.test(
    `${item.title} ${item.body}`,
  );
  const eventKind =
    item.category === "agentInput"
      ? item.isQuestion?"question":"approval"
      : looksLikeError
        ? "error"
        : "reply";
  if ((focusMode() && eventKind==="reply") || !notificationChoices(item.profile.id).includes(eventKind)) {
    return false;
  }

  const scopeCwd = item.profile.scope.projects==="all"?undefined:item.profile.scope.projects[0];
  const project = scopeCwd ? knownNotificationProject(scopeCwd) : null;
  const subject: NotificationSubject = {
    projectId: project?.id ?? scopeCwd ?? "crew",
    category: item.category,
    occurredAt: now(),
  };
  if (project && !allowsProjectNotification(subject)) {
    return false;
  }

  const allowed = shouldNotify({
    enabled: loadNotificationsEnabled(),
    permission: cachedNotificationPermission(),
    windowFocused: item.windowFocused,
    sessionVisible: false,
  });
  if (allowed) {
    try {
      await invokeShow("show_notification", {
        sessionId: item.token,
        title: item.title,
        subtitle: "Crew",
        body: item.body,
        sound: false,
      });
      if(loadSoundsEnabled())playCrewSound(loadCrewSoundChoice());
      return true;
    } catch {
    }
  }
  if (deps?.cue) {
    cue(item.category === "agentInput" ? "inputRequested" : "turnFinished", subject);
  } else if (loadSoundsEnabled()) {
    const crewSound = loadCrewSoundChoice();
    if (crewSound !== "none") {
      playCrewSound(crewSound);
    }
  }
  return false;
}
