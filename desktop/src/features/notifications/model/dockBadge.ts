import { invoke } from "@tauri-apps/api/core";
import { sessionNeedsInput, type Session } from "../../sessions/model/session";
import { buildTeammateRuntimeSignals } from "../../teammates/model/teammateRuntime";
import { getTeammatesState } from "../../teammates/model/teammatesStore";
import { deriveListEntry } from "../../teammates/model/unread.logic";
import type {
  TeammateDelegation,
  TeammateProfile,
  TeammateTask,
} from "../../teammates/model/types";

let lastCount = -1;

export type DockBadgeTeammateInput = {
  readonly profiles: readonly TeammateProfile[];
  readonly tasks: readonly TeammateTask[];
  readonly delegations: readonly TeammateDelegation[];
};

export type CrewDockBadgeBreakdown = {
  readonly baseCount: number;
  readonly waitingCount: number;
  readonly total: number;
};

export function computeCrewDockBadge(
  sessions: readonly Session[],
  teammates?: DockBadgeTeammateInput | null,
): CrewDockBadgeBreakdown {
  if (!teammates) {
    const base = sessions.filter((session) => sessionNeedsInput(session)).length;
    return { baseCount: base, waitingCount: 0, total: base };
  }
  const signals = buildTeammateRuntimeSignals(sessions as Session[]);
  const waitingEntries = teammates.profiles.filter(
    (profile) =>
      deriveListEntry(profile, {
        tasks: teammates.tasks,
        delegations: teammates.delegations,
        signals,
      }).status === "waiting",
  );

  const coveredSessionIds = new Set<string>();
  for (const profile of waitingEntries) {
    coveredSessionIds.add(profile.sessionId);
    for (const task of teammates.tasks) {
      if (task.teammateId !== profile.id || !task.workerSessionId) continue;
      if (
        signals.approvalSessionIds?.has(task.workerSessionId) ||
        signals.questionSessionIds?.has(task.workerSessionId)
      ) {
        coveredSessionIds.add(task.workerSessionId);
      }
    }
  }

  let baseCount = 0;
  for (const session of sessions) {
    if (sessionNeedsInput(session) && !coveredSessionIds.has(session.id)) baseCount++;
  }
  return {
    baseCount,
    waitingCount: waitingEntries.length,
    total: baseCount + waitingEntries.length,
  };
}

function safeTeammatesState(): DockBadgeTeammateInput | undefined {
  try {
    return getTeammatesState();
  } catch {
    return undefined;
  }
}

export function syncDockBadge(
  sessions: Session[],
  teammates?: DockBadgeTeammateInput | null,
): void {
  const count = computeCrewDockBadge(
    sessions,
    teammates === undefined ? safeTeammatesState() : teammates,
  ).total;
  if (count === lastCount) return;
  lastCount = count;
  void invoke("set_dock_badge", { count }).catch(() => {});
}

export function resetDockBadgeForTests(): void {
  lastCount = -1;
}
