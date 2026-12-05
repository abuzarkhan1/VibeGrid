import { useEffect, useMemo, useRef, useState } from "react";
import { pathKey } from "../../../shared/lib/paths";
import type { OrchestrationRun } from "../../orchestration/model/orchestration";
import { summarizeOrchestration } from "../../orchestration/model/orchestrationSummary";
import {
  loadProjectGroupAssignments,
  loadProjectGroups,
  type ProjectGroup,
} from "../../projects/model/projectGroups";
import {
  collectRailProjects,
  isRemoteProjectPath,
  subscribeProjectPathsChanged,
  type RecentProject,
} from "../../projects/model/recents";
import type { Session } from "../../sessions/model/session";
import {
  loadSessionGoal,
  readSessionGoal,
  subscribeSessionGoals,
} from "../../sessions/model/sessionGoalStore";
import {
  listWorktrees,
  type Worktree,
} from "../../source-control/model/worktrees";
import { buildHubSummaries, type HubSummary } from "./hubSummary";

const MAX_HUB_PROJECTS = 20;
const WORKTREE_CONCURRENCY = 4;
const ACTIVITY_REFRESH_MS = 30_000;

type WorktreeSnapshot = Record<string, readonly Worktree[] | null>;

export type HubSummarySources = {
  recents: readonly RecentProject[];
  currentCwd: string;
  sessions: readonly Session[];
  monoSessionIds: ReadonlySet<string>;
  orchestrationRuns: readonly OrchestrationRun[];
  unseenFinishedIds?: ReadonlySet<string>;
  enabled?: boolean;
};

function loadGroupState(): {
  groups: ProjectGroup[];
  assignments: Record<string, string>;
} {
  const groups = loadProjectGroups();
  return { groups, assignments: loadProjectGroupAssignments(groups) };
}

async function loadWorktreeSnapshot(
  projects: readonly string[],
): Promise<WorktreeSnapshot> {
  const snapshot: WorktreeSnapshot = {};
  let next = 0;
  const worker = async () => {
    while (next < projects.length) {
      const project = projects[next++];
      try {
        snapshot[project] = (await listWorktrees(project)).worktrees;
      } catch {
        snapshot[project] = null;
      }
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.min(WORKTREE_CONCURRENCY, projects.length) },
      () => worker(),
    ),
  );
  return snapshot;
}

export function useHubSummaries({
  recents,
  currentCwd,
  sessions,
  monoSessionIds,
  orchestrationRuns,
  unseenFinishedIds,
  enabled = true,
}: HubSummarySources): HubSummary[] {
  const [groupState, setGroupState] = useState(loadGroupState);
  const [goalRevision, setGoalRevision] = useState(0);
  const [worktrees, setWorktrees] = useState<WorktreeSnapshot>({});
  const [now, setNow] = useState(() => Date.now());
  const worktreeRequest = useRef<{
    key: string;
    promise: Promise<WorktreeSnapshot>;
  } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const refresh = () => setGroupState(loadGroupState());
    refresh();
    return subscribeProjectPathsChanged(refresh);
  }, [enabled]);

  useEffect(
    () => subscribeSessionGoals(() => setGoalRevision((revision) => revision + 1)),
    [],
  );

  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), ACTIVITY_REFRESH_MS);
    return () => clearInterval(timer);
  }, [enabled]);

  const projects = useMemo(() => {
    const groupIds = new Set(groupState.groups.map((group) => group.id));
    return [...collectRailProjects([...recents], currentCwd).values()]
      .map((project) => project.path)
      .filter(
        (path) =>
          path !== "~" &&
          !isRemoteProjectPath(path) &&
          groupIds.has(groupState.assignments[pathKey(path)] ?? ""),
      )
      .slice(0, MAX_HUB_PROJECTS);
  }, [recents, currentCwd, groupState]);

  const projectKeys = useMemo(() => new Set(projects.map(pathKey)), [projects]);
  const hubSessions = useMemo(
    () => sessions.filter((session) => !monoSessionIds.has(session.id)),
    [sessions, monoSessionIds],
  );
  const goalSessionIds = useMemo(
    () =>
      hubSessions
        .filter((session) => projectKeys.has(pathKey(session.cwd)))
        .map((session) => session.id),
    [hubSessions, projectKeys],
  );
  const goalSessionIdsKey = JSON.stringify(goalSessionIds);

  useEffect(() => {
    if (!enabled) return;
    for (const sessionId of goalSessionIds) void loadSessionGoal(sessionId);
  }, [enabled, goalSessionIdsKey]);

  const goals = useMemo(
    () =>
      Object.fromEntries(
        hubSessions.map((session) => [
          session.id,
          readSessionGoal(session.id),
        ]),
      ),
    [hubSessions, goalRevision],
  );
  const orchestration = useMemo(
    () =>
      Object.fromEntries(
        orchestrationRuns.map((run) => [
          run.leadId,
          summarizeOrchestration(run, hubSessions),
        ]),
      ),
    [orchestrationRuns, hubSessions],
  );

  const projectKey = JSON.stringify(projects);
  useEffect(() => {
    if (!enabled) {
      worktreeRequest.current = null;
      return;
    }
    if (!projects.length) {
      worktreeRequest.current = null;
      setWorktrees({});
      return;
    }
    if (worktreeRequest.current?.key !== projectKey) {
      worktreeRequest.current = {
        key: projectKey,
        promise: loadWorktreeSnapshot(projects),
      };
    }
    let current = true;
    void worktreeRequest.current.promise.then((snapshot) => {
      if (current) setWorktrees(snapshot);
    });
    return () => {
      current = false;
    };
  }, [enabled, projectKey]);

  return useMemo(
    () =>
      buildHubSummaries({
        groups: groupState.groups,
        assignments: groupState.assignments,
        projects,
        sessions: hubSessions,
        goals,
        worktrees,
        orchestration,
        unseenFinishedIds,
        now,
      }),
    [
      groupState,
      projects,
      hubSessions,
      goals,
      worktrees,
      orchestration,
      unseenFinishedIds,
      now,
    ],
  );
}
