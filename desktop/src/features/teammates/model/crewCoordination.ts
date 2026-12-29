import { sessionEditPaths } from "../../sessions/model/checkpointEdits";
import type { Session } from "../../sessions/model/session";
import type { TeammateTask, TeammateProfile } from "./types";
import { isRunning, needsReview } from "./crewTasks";

export function workFiles(task: TeammateTask, sessions: readonly Session[]) {
  const worker = sessions.find((s) => s.id === task.workerSessionId);
  if (!worker) return [];
  const bases = [task.worktreeCwd, worker.cwd, task.targetProjectCwd]
    .filter((x): x is string => !!x)
    .map((p) => p.replace(/\/+$/, "") + "/")
    .sort((a, b) => b.length - a.length);
  return [
    ...new Set(
      sessionEditPaths(worker.blocks).map((path) => {
        const root = bases.find((base) => path.startsWith(base));
        return root ? path.slice(root.length) : path.replace(/^\.\//, "");
      }),
    ),
  ];
}
export function overlappingWork(
  tasks: readonly TeammateTask[],
  sessions: readonly Session[],
) {
  const files = new Map<string, { path: string; tasks: TeammateTask[] }>();
  for (const task of tasks.filter(
    (t) => isRunning(t) || t.state === "waiting" || needsReview(t),
  )) {
    for (const path of workFiles(task, sessions)) {
      const key = JSON.stringify([task.targetProjectCwd, path]);
      const group = files.get(key) ?? { path, tasks: [] };
      group.tasks.push(task);
      files.set(key, group);
    }
  }
  return [...files.values()].filter((group) => group.tasks.length > 1);
}
export function availableOwner(
  profiles: readonly TeammateProfile[],
  tasks: readonly TeammateTask[],
  cwd: string,
  exclude: string,
) {
  const busy = new Set(
    tasks
      .filter((t) => isRunning(t) || ["queued", "waiting"].includes(t.state))
      .map((t) => t.teammateId),
  );
  return profiles.find(
    (p) =>
      p.id !== exclude &&
      p.status === "idle" &&
      !busy.has(p.id) &&
      (p.scope.projects === "all" || p.scope.projects.includes(cwd)),
  );
}
export function dailyBrief(tasks: readonly TeammateTask[], now: number) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  return {
    completed: tasks.filter(
      (t) =>
        t.state === "completed" &&
        (t.progress?.endedAt ?? t.updatedAt) >= start.getTime(),
    ),
    failed: tasks.filter(
      (t) => t.state === "failed" && t.updatedAt >= start.getTime(),
    ),
    ready: tasks.filter(needsReview),
    queue: tasks.filter((t) => t.state === "queued"),
  };
}
