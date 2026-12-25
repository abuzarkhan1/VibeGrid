import type { TeammateStatus } from "../model/types";

export type MascotMood =
  | "idle"
  | "working"
  | "waiting"
  | "done"
  | "happy"
  | "paused";

export function moodForStatus(
  status: TeammateStatus,
  options?: { doneRecently?: boolean; happy?: boolean },
): MascotMood {
  if (options?.happy) return "happy";
  if (status === "paused") return "paused";
  if (status === "waiting") return "waiting";
  if (status === "working") return "working";
  if (options?.doneRecently) return "done";
  return "idle";
}
