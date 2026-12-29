import type { TeammateTask } from "./types";

type Task = Pick<TeammateTask, "taskId" | "state" | "updatedAt">;

export function isActiveTask(task: Task) {
  return task.state === "working" || task.state === "starting" || task.state === "waiting";
}

export function islandResult<T extends Task>(previous: ReadonlySet<string>, tasks: readonly T[]) {
  let result: T | undefined;
  for (const task of tasks) {
    if (!previous.has(task.taskId)) continue;
    if (task.state !== "completed" && task.state !== "failed") continue;
    if (!result || task.updatedAt > result.updatedAt) result = task;
  }
  return result;
}
