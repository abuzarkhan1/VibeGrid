import type { SessionSummary } from "../sessions/data/sessionStore";
import {
  sessionDisplayTitle,
  type Session,
} from "../sessions/model/session";
import type {
  TeammateTask,
  TeammateTaskState,
} from "../teammates/model/types";
import type { TeammatesStoreState } from "../teammates/model/teammatesStore";
import { vibeLook, type Vibe } from "../vibes/model/vibe";
import { hiddenFromPhone, teammateId } from "./sessionActions";
import { liveSession, wireId } from "./snapshot";

const TASK_STATUS: Record<TeammateTaskState, string> = {
  queued: "pending",
  starting: "active",
  working: "active",
  waiting: "active",
  idle: "paused",
  completed: "completed",
  failed: "failed",
  cancelled: "failed",
};

const open = (task: TeammateTask) =>
  !["completed", "failed", "cancelled"].includes(task.state);

export function crewMembers(
  state: Pick<TeammatesStoreState, "profiles" | "tasks">,
  vibes: readonly Vibe[],
  sessions: readonly Session[],
  projects: readonly string[],
) {
  const within = (paths: readonly string[]) =>
    paths.filter((path) => projects.includes(path));
  const mates = state.profiles.map((profile) => ({
    id: teammateId(profile.id),
    name: profile.name.slice(0, 120),
    role: profile.role.slice(0, 200),
    status: profile.status,
    tasks: state.tasks.filter(
      (task) =>
        task.teammateId === profile.id &&
        open(task) &&
        projects.includes(task.targetProjectCwd),
    ).length,
    kind: "teammate",
    model: profile.chatModelSelection.model,
    projectPaths:
      profile.scope.projects === "all"
        ? projects
        : within(profile.scope.projects),
  }));
  const bots = vibes.map((vibe) => ({
    id: wireId(`vibe:${vibe.id}`),
    name: vibeLook(vibe).name.slice(0, 120),
    role: "Vibe",
    status: sessions.find((session) => session.id === vibe.sessionId)?.busy
      ? "working"
      : "idle",
    tasks: 0,
    kind: "bot",
    projectPaths: within(vibe.projects),
  }));
  const agents = sessions
    .filter(
      (session) =>
        !!(session.orchestrationLeadId ?? session.parentSessionId) &&
        projects.includes(session.cwd),
    )
    .map((session) => ({
      id: wireId(session.id),
      name: sessionDisplayTitle(session.title, session.harness).slice(0, 120),
      role: "Subagent",
      status: liveSession(session).status,
      tasks: session.busy ? 1 : 0,
      ...(session.sidebarHidden || hiddenFromPhone(session)
        ? {}
        : { sessionId: session.id }),
      kind: "subagent",
      parentId: wireId(session.orchestrationLeadId ?? session.parentSessionId ?? ""),
      model: session.model,
      projectPaths: [session.cwd],
    }));
  return {
    members: [...mates, ...bots, ...agents]
      .filter((member) => member.projectPaths.length > 0)
      .slice(0, 200),
  };
}

export function crewTasks(
  state: Pick<TeammatesStoreState, "profiles" | "tasks">,
  sessions: readonly Session[],
  projects: readonly string[],
) {
  const delegated = state.tasks
    .filter((task) => projects.includes(task.targetProjectCwd))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((task) => ({
      id: wireId(task.taskId),
      title: task.title.slice(0, 400),
      status:
        task.stoppedByUser && open(task) ? "stopping" : TASK_STATUS[task.state],
      projectPath: task.targetProjectCwd,
      owner: state.profiles
        .find((profile) => profile.id === task.teammateId)
        ?.name.slice(0, 120),
      at: Math.round(task.updatedAt),
    }));
  const planned = sessions.flatMap((session) => {
    if (session.sidebarHidden || !projects.includes(session.cwd)) return [];
    const hidden = hiddenFromPhone(session);
    if (hidden && !session.orchestrationLeadId) return [];
    const block = [...session.blocks].reverse().find((entry) => entry.taskList);
    return (block?.taskList?.items ?? []).map((item, index) => ({
      id: wireId(`${block?.id}:${item.id ?? index}`),
      title: item.text.slice(0, 400),
      status:
        item.status === "in_progress"
          ? session.busy
            ? "active"
            : "paused"
          : item.status === "cancelled"
            ? "failed"
            : item.status,
      projectPath: session.cwd,
      ...(hidden ? {} : { sessionId: session.id }),
    }));
  });
  return { tasks: [...planned, ...delegated].slice(0, 500) };
}

export function activityFeed(
  sessions: readonly Session[],
  stored: readonly SessionSummary[],
  projects: readonly string[],
) {
  const live = sessions
    .filter(
      (session) =>
        !session.sidebarHidden &&
        !hiddenFromPhone(session) &&
        projects.includes(session.cwd),
    )
    .map((session) => liveSession(session));
  const known = new Set(live.map((session) => session.id));
  const past = stored
    .filter(
      (entry) =>
        !known.has(entry.id) &&
        !entry.archived &&
        !entry.sidebarHidden &&
        !hiddenFromPhone(entry) &&
        projects.includes(entry.cwd),
    )
    .map((entry) => ({
      id: wireId(`event:${entry.id}`),
      projectPath: entry.cwd,
      sessionId: entry.id,
      title: sessionDisplayTitle(entry.title, entry.harness).slice(0, 400),
      status: entry.turnState ?? "idle",
      at: Math.round(entry.updatedAt),
    }));
  return {
    events: [
      ...live.map((session) => ({
        id: wireId(`event:${session.id}:${session.runId}`),
        projectPath: session.cwd,
        sessionId: session.id,
        title: session.title.slice(0, 400),
        ...(session.lastTool ? { tool: session.lastTool } : {}),
        status: session.status,
        at: session.updatedAt,
      })),
      ...past,
    ]
      .sort((a, b) => b.at - a.at)
      .slice(0, 200),
  };
}
