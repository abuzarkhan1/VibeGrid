import { needsReview } from "./crewTasks";
import type { TeammateTask } from "./types";

export type CrewStatus =
  | "needs"
  | "working"
  | "queued"
  | "paused"
  | "review"
  | "done"
  | "failed"
  | "cancelled";

const ORDER: readonly CrewStatus[] = [
  "needs",
  "failed",
  "review",
  "working",
  "queued",
  "paused",
  "done",
  "cancelled",
];

export function crewStatus(task: TeammateTask): CrewStatus {
  switch (task.state) {
    case "waiting":
      return "needs";
    case "working":
    case "starting":
      return "working";
    case "queued":
      return "queued";
    case "idle":
      return "paused";
    case "failed":
      return "failed";
    case "cancelled":
      return "cancelled";
    case "completed":
      return needsReview(task) ? "review" : "done";
  }
}

export function byAttention(a: TeammateTask, b: TeammateTask): number {
  return (
    ORDER.indexOf(crewStatus(a)) - ORDER.indexOf(crewStatus(b)) ||
    b.updatedAt - a.updatedAt
  );
}

export function projectName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}
