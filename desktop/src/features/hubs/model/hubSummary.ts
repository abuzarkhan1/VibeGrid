import { pathKey, projectName } from "../../../shared/lib/paths";
import { formatRelativeAgo } from "../../../shared/lib/relativeTime";
import { isRemoteProjectPath } from "../../projects/model/recents";
import type { ProjectGroup } from "../../projects/model/projectGroups";
import type { OrchestrationSummary } from "../../orchestration/model/orchestrationSummary";
import {
  liveAgentsFromSessions,
  type LiveAgent,
} from "../../sessions/model/liveAgents";
import {
  needsYouItems,
  type NeedsYouItem,
} from "../../sessions/model/needsYou";
import {
  activeSessionGoal,
  type SessionGoal,
} from "../../sessions/model/sessionGoal";
import {
  sessionDisplayTitle,
  sessionNeedsInput,
  type Session,
} from "../../sessions/model/session";
import type { Worktree } from "../../source-control/model/worktrees";

export type HubSummaryInput = {
  groups: readonly ProjectGroup[];
  assignments: Readonly<Record<string, string>>;
  projects: readonly string[];
  sessions: readonly Session[];
  goals?: Readonly<Record<string, SessionGoal | null | undefined>>;
  worktrees?: Readonly<Record<string, readonly Worktree[] | null | undefined>>;
  orchestration?: Readonly<
    Record<string, OrchestrationSummary | null | undefined>
  >;
  unseenFinishedIds?: ReadonlySet<string>;
  now: number;
};

export type HubSummary = {
  id: string;
  name: string;
  projects: { path: string; name: string; sessionCount: number }[];
  sessions: {
    id: string;
    cwd: string;
    projectPath: string;
    title: string;
    harness: Session["harness"];
    status: "working" | "waiting" | "failed" | "interrupted" | "idle";
    updatedAt: number | null;
  }[];
  activeSessionCount: number;
  goals: {
    sessionId: string;
    title: string;
    goal: string;
    state: "active" | "paused" | "achieved" | "blocked";
    updatedAt: number;
  }[];
  goalCounts: {
    active: number;
    paused: number;
    achieved: number;
    blocked: number;
  };
  liveAgents: LiveAgent[];
  orchestration: (OrchestrationSummary & { leadId: string })[];
  orchestrationWorkerCount: number;
  agentCount: number;
  worktrees: {
    available: boolean;
    total: number;
    healthy: number;
    dirty: number;
    missing: number;
    prunable: number;
    locked: number;
    unpushed: number;
  };
  attention: NeedsYouItem[];
  lastActivityAt: number | null;
  lastActivityLabel: string;
};

type SessionRow = HubSummary["sessions"][number];
type GoalRow = HubSummary["goals"][number];

/** Pure local projection; ProjectGroup assignments, never Mono rosters, define Hubs. */
export function buildHubSummaries(input: HubSummaryInput): HubSummary[] {
  const groups: ProjectGroup[] = [];
  const groupIds = new Set<string>();
  for (const group of input.groups) {
    if (!group?.id || groupIds.has(group.id)) continue;
    groupIds.add(group.id);
    groups.push(group);
  }

  const assignments = new Map<string, string>();
  for (const [path, groupId] of Object.entries(input.assignments ?? {})) {
    if (path && typeof groupId === "string")
      assignments.set(pathKey(path), groupId);
  }

  const localProjects = new Map<string, string>();
  for (const path of input.projects) {
    if (!path || path === "~" || isRemoteProjectPath(path)) continue;
    const key = pathKey(path);
    if (!localProjects.has(key)) localProjects.set(key, path);
  }

  const uniqueSessions: Session[] = [];
  const sessionIds = new Set<string>();
  for (const session of input.sessions) {
    if (!session?.id || sessionIds.has(session.id)) continue;
    sessionIds.add(session.id);
    uniqueSessions.push(session);
  }

  const sessionsByGroup = new Map<string, Session[]>();
  for (const session of uniqueSessions) {
    if (session.cwd === "~") continue;
    const key = pathKey(session.cwd);
    const projectPath = localProjects.get(key);
    const groupId = assignments.get(key);
    if (!projectPath || !groupId || !groupIds.has(groupId)) continue;
    const members = sessionsByGroup.get(groupId) ?? [];
    members.push(session);
    sessionsByGroup.set(groupId, members);
  }

  const currentNow = Number.isFinite(input.now) ? input.now : 0;
  return groups.map((group) => {
    const memberSessions = sessionsByGroup.get(group.id) ?? [];
    const primarySessions = memberSessions.filter(isPrimarySession);
    const rows: SessionRow[] = primarySessions.map((session) => ({
      id: session.id,
      cwd: session.cwd,
      projectPath: localProjects.get(pathKey(session.cwd))!,
      title: sessionDisplayTitle(session.title, session.harness),
      harness: session.harness,
      status: sessionStatus(session),
      updatedAt: sessionActivityAt(session),
    }));
    rows.sort(compareSessionRows);

    const sessionCountByProject = new Map<string, number>();
    for (const row of rows) {
      const key = pathKey(row.projectPath);
      sessionCountByProject.set(key, (sessionCountByProject.get(key) ?? 0) + 1);
    }
    const projects = [...localProjects.values()]
      .filter((path) => assignments.get(pathKey(path)) === group.id)
      .map((path) => ({
        path,
        name: projectName(path),
        sessionCount: sessionCountByProject.get(pathKey(path)) ?? 0,
      }));

    const goalCounts: HubSummary["goalCounts"] = {
      active: 0,
      paused: 0,
      achieved: 0,
      blocked: 0,
    };
    const goals: GoalRow[] = [];
    for (const row of rows) {
      const goal = input.goals?.[row.id];
      if (!goal) continue;
      const state = goalState(goal);
      goalCounts[state] += 1;
      goals.push({
        sessionId: row.id,
        title: row.title,
        goal: goal.goal,
        state,
        updatedAt: finiteTimestamp(goal.updatedAt),
      });
    }
    goals.sort(
      (a, b) =>
        b.updatedAt - a.updatedAt || a.sessionId.localeCompare(b.sessionId),
    );

    const liveAgents = liveAgentsFromSessions(
      [...primarySessions],
      input.unseenFinishedIds,
    );
    const attention = needsYouItems(primarySessions, {
      unseenFinishedIds: input.unseenFinishedIds,
      updatedAtById: new Map(
        rows.flatMap((row) =>
          row.updatedAt == null ? [] : [[row.id, row.updatedAt] as const],
        ),
      ),
    });
    const orchestration: HubSummary["orchestration"] = [];
    for (const row of rows) {
      const summary = input.orchestration?.[row.id];
      if (!summary || !Array.isArray(summary.tasks)) continue;
      orchestration.push({
        ...summary,
        leadId: row.id,
        tasks: summary.tasks.filter(
          (task) => task && typeof task.sessionId === "string",
        ),
      });
    }
    const orchestrationWorkerIds = new Set(
      orchestration.flatMap((summary) =>
        summary.tasks.map((task) => task.sessionId),
      ),
    );
    const agentIds = new Set([
      ...liveAgents.map((agent) => agent.id),
      ...orchestrationWorkerIds,
    ]);

    const activityTimes = [
      ...memberSessions.map(sessionActivityAt),
      ...goals.map((goal) => goal.updatedAt),
      ...attention.map((item) => item.updatedAt),
      ...liveAgents.map((agent) => agent.startedAt),
    ];
    const lastActivityAt = latestTimestamp(activityTimes);

    return {
      id: group.id,
      name: group.name,
      projects,
      sessions: rows,
      activeSessionCount: rows.filter(
        (row) => row.status === "working" || row.status === "waiting",
      ).length,
      goals,
      goalCounts,
      liveAgents,
      orchestration,
      orchestrationWorkerCount: orchestrationWorkerIds.size,
      agentCount: agentIds.size,
      worktrees: summarizeWorktrees(
        projects.map((project) => project.path),
        input.worktrees,
      ),
      attention,
      lastActivityAt,
      lastActivityLabel:
        lastActivityAt == null
          ? ""
          : formatRelativeAgo(lastActivityAt, currentNow),
    };
  });
}

function isPrimarySession(session: Session): boolean {
  return (
    !session.inboxAsk &&
    !session.ephemeral &&
    !session.sidebarHidden &&
    !session.orchestrationLeadId
  );
}

function sessionStatus(session: Session): SessionRow["status"] {
  if (
    session.busy ||
    session.turnState === "starting" ||
    session.turnState === "running"
  )
    return "working";
  if (sessionNeedsInput(session)) return "waiting";
  if (session.turnState === "failed") return "failed";
  if (session.turnState === "interrupted") return "interrupted";
  return "idle";
}

function goalState(goal: SessionGoal): GoalRow["state"] {
  if (goal.outcome === "achieved") return "achieved";
  if (goal.outcome === "blocked") return "blocked";
  return activeSessionGoal(goal) ? "active" : "paused";
}

function sessionActivityAt(session: Session): number | null {
  const times = [session.turnStateAt];
  for (const block of session.blocks ?? []) {
    times.push(block.startedAt, block.sentAt);
  }
  return latestTimestamp(times);
}

function summarizeWorktrees(
  projects: readonly string[],
  source: HubSummaryInput["worktrees"],
): HubSummary["worktrees"] {
  const summary: HubSummary["worktrees"] = {
    available: false,
    total: 0,
    healthy: 0,
    dirty: 0,
    missing: 0,
    prunable: 0,
    locked: 0,
    unpushed: 0,
  };
  const byProject = new Map<string, readonly Worktree[]>();
  for (const [path, trees] of Object.entries(source ?? {})) {
    if (path && Array.isArray(trees)) byProject.set(pathKey(path), trees);
  }
  const seen = new Set<string>();
  for (const project of projects) {
    const trees = byProject.get(pathKey(project));
    if (!trees) continue;
    summary.available = true;
    for (const tree of trees) {
      if (!tree?.path) continue;
      const key = pathKey(tree.path);
      if (seen.has(key)) continue;
      seen.add(key);
      summary.total += 1;
      if (tree.dirty === true) summary.dirty += 1;
      if (tree.missing) summary.missing += 1;
      if (tree.prunable) summary.prunable += 1;
      if (tree.locked) summary.locked += 1;
      if (finiteTimestamp(tree.unpushed) > 0) summary.unpushed += 1;
      if (
        !tree.missing &&
        !tree.prunable &&
        tree.dirty !== true &&
        !(finiteTimestamp(tree.unpushed) > 0)
      )
        summary.healthy += 1;
    }
  }
  return summary;
}

function compareSessionRows(a: SessionRow, b: SessionRow): number {
  if (a.updatedAt != null && b.updatedAt != null && a.updatedAt !== b.updatedAt)
    return b.updatedAt - a.updatedAt;
  if (a.updatedAt != null && b.updatedAt == null) return -1;
  if (a.updatedAt == null && b.updatedAt != null) return 1;
  return a.id.localeCompare(b.id);
}

function finiteTimestamp(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : 0;
}

function latestTimestamp(
  values: readonly (number | null | undefined)[],
): number | null {
  let latest: number | null = null;
  for (const value of values) {
    const timestamp = finiteTimestamp(value);
    if (timestamp > 0 && (latest == null || timestamp > latest))
      latest = timestamp;
  }
  return latest;
}
