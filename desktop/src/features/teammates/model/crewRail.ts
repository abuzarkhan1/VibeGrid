import type { TeammatesStoreState } from "./teammatesStore";
import type { Session } from "../../sessions/model/session";
import type {
  TeammateDelegation,
  TeammateProfile,
  TeammateTask,
} from "./types";
import { buildTeammateRuntimeSignals } from "./teammateRuntime";
import {
  deriveListEntry,
  OPEN_TASK_STATES,
  type TeammateListEntry,
} from "./unread.logic";
import { partitionRailEntries } from "./sidebarSections";
import { filterRailByQuery, sortByPinnedOrder } from "./railOrder";

export function crewRailEntries(
  state: Pick<TeammatesStoreState, "profiles" | "tasks" | "delegations">,
  sessions: readonly Session[],
  now = Date.now(),
) {
  const signals = buildTeammateRuntimeSignals(sessions);
  return state.profiles
    .map(
      (profile) =>
        crewRailActivity(
          profile,
          state.tasks,
          state.delegations,
          sessions,
          now,
          signals,
          state.profiles,
        ).entry,
    )
    .sort((a, b) => b.activityAt - a.activityAt);
}

export function crewRailGroups(
  entries: readonly TeammateListEntry[],
  prefs: Parameters<typeof partitionRailEntries>[1] & {
    pinOrder: readonly string[];
    pendingId?: string | undefined;
    query: string;
  },
) {
  const pinned = (entry: TeammateListEntry) =>
    entry.profile.kind === "main" || entry.profile.pinned;
  const pinIds = sortByPinnedOrder(entries.filter(pinned), prefs.pinOrder).map(
    (e) => e.profile.id,
  );
  const matching = filterRailByQuery(
    entries.filter((e) => e.profile.id !== prefs.pendingId),
    prefs.query,
  );
  const visiblePins = new Set(pinIds);
  const groups = partitionRailEntries(matching, {
    ...prefs,
    sections: prefs.sections.map((s) => ({
      ...s,
      teammateIds: s.teammateIds.filter((id) => !visiblePins.has(id)),
    })),
  });
  const pins = groups.ungrouped.filter(pinned);
  return {
    ...groups,
    pinIds,
    pinned: sortByPinnedOrder(pins, pinIds),
    ungrouped: groups.ungrouped.filter((e) => !pinned(e)),
  };
}

export function crewRailActivity(
  profile: TeammateProfile,
  tasks: readonly TeammateTask[],
  delegations: readonly TeammateDelegation[],
  sessions: readonly Session[],
  now: number,
  signals = buildTeammateRuntimeSignals(sessions),
  profiles: readonly TeammateProfile[] = [],
) {
  const own = tasks
    .filter((task) => task.teammateId === profile.id)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const active = own.filter((task) => OPEN_TASK_STATES.has(task.state));
  const session = sessions.find((s) => s.id === profile.sessionId);
  const entry = deriveListEntry(profile, {
    tasks: own,
    delegations,
    signals,
    sessionBlocks: session?.blocks,
    now,
  });
  const needsInput = (ids?: ReadonlySet<string>) =>
    ids?.has(profile.sessionId) ||
    active.some(
      (task) => task.workerSessionId && ids?.has(task.workerSessionId),
    );
  const pending = needsInput(signals.approvalSessionIds)
    ? "Approval required"
    : needsInput(signals.questionSessionIds)
      ? "Question for you"
      : entry.waitingLine;
  const outgoing = delegations.filter(
    (d) =>
      d.fromTeammateId === profile.id &&
      !d.settledAt &&
      ["sent", "working", "waiting", "awaiting-start"].includes(d.state),
  );
  const incoming = delegations.find(
    (d) =>
      d.toTeammateId === profile.id &&
      !d.settledAt &&
      ["sent", "working"].includes(d.state),
  );
  const recipient = profiles.find((p) => p.id === outgoing[0]?.toTeammateId);
  const running = active.find(
    (task) => task.state === "working" || task.state === "starting",
  );
  const queued = active.find((task) => task.state === "queued");
  const latest = own[0];
  const recent = latest && now - latest.updatedAt < 60_000;
  const status =
    profile.status === "paused"
      ? "paused"
      : pending
        ? "waiting"
        : running || session?.busy || incoming || outgoing.length
          ? "working"
          : "idle";
  const line =
    status === "paused"
      ? "Paused"
      : pending ||
        running?.progress?.currentStep ||
        running?.title ||
        (outgoing.length
          ? `Coordinating ${outgoing.length === 1 && recipient ? recipient.name : outgoing.length + " handoffs"}`
          : "") ||
        incoming?.brief ||
        (session?.busy ? "Working…" : "") ||
        (queued ? `Queued · ${queued.title}` : "") ||
        (recent && latest.state === "completed"
          ? `Completed · ${latest.title}`
          : "") ||
        (recent && latest.state === "failed"
          ? `Failed · ${latest.title}`
          : "") ||
        profile.role ||
        "Available";
  return {
    line,
    entry: {
      ...entry,
      status,
      needsYou: status === "waiting",
      waitingLine: status === "waiting" ? pending : null,
      activityAt: Math.max(entry.activityAt, latest?.updatedAt ?? 0),
      preview: `${line} ${entry.preview}`,
      line,
      mood:
        status === "idle" && recent && latest.state === "completed"
          ? "done"
          : status,
    },
  } as const;
}

export type CrewRailEntry = ReturnType<typeof crewRailActivity>["entry"];
