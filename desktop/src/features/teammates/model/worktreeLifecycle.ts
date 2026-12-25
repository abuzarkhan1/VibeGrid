import { invoke } from "@tauri-apps/api/core";
import { notifyGitChanged } from "../../../platform/tauri/fs";
import type { TeammateTask } from "./types";

export const DEFAULT_STALE_WORKTREE_AGE_MS = 24 * 60 * 60 * 1000;

export type WorktreeFailureDecision =
  | { readonly kind: "block"; readonly reason: string }
  | { readonly kind: "fallback"; readonly cwd: string };

export function decideWorktreeCreationFailure(input: {
  readonly projectCwd: string;
  readonly error: string;
  readonly allowMainCheckoutFallback: boolean;
}): WorktreeFailureDecision {
  const cleanError = input.error.trim() || "Unknown git worktree error";
  if (input.allowMainCheckoutFallback) {
    return { kind: "fallback", cwd: input.projectCwd };
  }
  return {
    kind: "block",
    reason: `Could not create an isolated git worktree (${cleanError}). Stopped before modifying your main checkout.`,
  };
}

export function isTaskWorktreeCleanable(
  task: TeammateTask,
  nowMs: number,
  maxAgeMs = DEFAULT_STALE_WORKTREE_AGE_MS,
): boolean {
  if (!task.worktreeCwd?.trim()) return false;
  if (task.progress?.worktreeCleanedAt) return false;
  const merged = task.progress?.pr?.state === "merged";
  const applied = typeof task.progress?.appliedLocalAt === "number";
  const cancelled = task.state === "cancelled";
  if (!merged && !applied && !cancelled) return false;
  const finishedAt =
    task.progress?.appliedLocalAt ??
    task.progress?.endedAt ??
    task.updatedAt;
  return nowMs - finishedAt >= maxAgeMs;
}

export function selectAutoCleanableTasks(
  tasks: readonly TeammateTask[],
  nowMs = Date.now(),
  maxAgeMs = DEFAULT_STALE_WORKTREE_AGE_MS,
): TeammateTask[] {
  return tasks.filter((task) => isTaskWorktreeCleanable(task, nowMs, maxAgeMs));
}

export type CleanWorktreeResult = {
  readonly cleaned: boolean;
  readonly message?: string | null;
};

export async function cleanTaskWorktree(
  task: TeammateTask,
  force = false,
): Promise<CleanWorktreeResult> {
  const result = await invoke<CleanWorktreeResult>("teammates_clean_task_worktree", {
    taskId: task.taskId,
    force,
  });
  notifyGitChanged();
  return result;
}
