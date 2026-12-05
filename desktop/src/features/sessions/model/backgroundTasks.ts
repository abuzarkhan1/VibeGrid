/**
 * Pure protocol helpers for background tasks (A3). The enriched task shape is
 * shared by the web event schema (`background.updated`), the in-memory session
 * field and the native `provider::BackgroundTask` serde spelling (camelCase).
 * No imports: this module must stay dependency-free so session.ts, types.ts
 * and the adapters can all import it without cycles.
 */

export type BackgroundTaskStatus = "running" | "finished" | "failed" | "stopped";

export type BackgroundTaskInfo = {
  /** The provider's task id (Claude SDK task id). */
  id: string;
  description: string;
  /** True for subagent tasks, false/absent for shells and monitors. */
  agent?: boolean;
  /** The shell command behind a backgrounded Bash call, when known. */
  command?: string;
  /** Epoch ms when the task started; 0 when unknown (legacy records). */
  startedAt: number;
  status: BackgroundTaskStatus;
  /** Epoch ms when the task settled; absent while running. */
  completedAt?: number;
  /** The process exit code, when the provider reported one. */
  exitCode?: number;
  /**
   * The last line the task said, when the provider reported one: a failure's
   * reason or a finished agent's closing line. Never invented for a task the
   * provider said nothing about.
   */
  outputTail?: string;
};

/** Settled history kept per live adapter/session, newest first. */
export const BACKGROUND_TASK_RING_CAP = 20;

const STATUSES: readonly BackgroundTaskStatus[] = [
  "running",
  "finished",
  "failed",
  "stopped",
];

function isStatus(value: unknown): value is BackgroundTaskStatus {
  return typeof value === "string" && (STATUSES as readonly string[]).includes(value);
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

/**
 * Coerce whatever a reader holds into enriched task infos. Old records stored
 * plain description strings; those become running entries with synthetic ids.
 * Unknown or malformed input yields [] rather than throwing.
 */
export function normalizeBackgroundTasks(value: unknown): BackgroundTaskInfo[] {
  if (!Array.isArray(value)) return [];
  const tasks: BackgroundTaskInfo[] = [];
  value.forEach((item, index) => {
    if (typeof item === "string") {
      const description = item.trim();
      if (!description) return;
      tasks.push({
        id: `legacy-${index}`,
        description,
        startedAt: 0,
        status: "running",
      });
      return;
    }
    if (!item || typeof item !== "object") return;
    const raw = item as Record<string, unknown>;
    const id = nonEmptyString(raw.id);
    if (!id) return;
    const command = nonEmptyString(raw.command);
    const description =
      nonEmptyString(raw.description) ?? command ?? "Background task";
    const startedAt = finiteNumber(raw.startedAt) ?? 0;
    const completedAt = finiteNumber(raw.completedAt);
    const exitCode = finiteNumber(raw.exitCode);
    const outputTail = nonEmptyString(raw.outputTail);
    tasks.push({
      id,
      description,
      ...(typeof raw.agent === "boolean" ? { agent: raw.agent } : {}),
      ...(command ? { command } : {}),
      startedAt,
      status: isStatus(raw.status) ? raw.status : "running",
      ...(completedAt !== undefined ? { completedAt } : {}),
      ...(exitCode !== undefined ? { exitCode } : {}),
      ...(outputTail ? { outputTail } : {}),
    });
  });
  return tasks;
}

export type BackgroundTaskCounts = {
  running: number;
  /** Everything no longer running (finished + failed + stopped). */
  settled: number;
  failed: number;
};

export function countBackgroundTasks(
  tasks: readonly BackgroundTaskInfo[],
): BackgroundTaskCounts {
  let running = 0;
  let settled = 0;
  let failed = 0;
  for (const task of tasks) {
    if (task.status === "running") running += 1;
    else settled += 1;
    if (task.status === "failed") failed += 1;
  }
  return { running, settled, failed };
}

/**
 * A compact clock: 20s, 1m 12s, 1h 01m — the same spelling the native shelf
 * uses. (relativeTime.ts only offers staleness labels, not elapsed clocks.)
 */
export function formatClockDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(Number.isFinite(ms) ? ms / 1000 : 0));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes < 60) return `${minutes}m ${String(rest).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

/**
 * One-line status for a task row. `now` stands in for a missing completedAt
 * so a settled task without a timestamp still reads sensibly.
 */
export function describeBackgroundTaskStatus(
  task: BackgroundTaskInfo,
  now: number,
): string {
  switch (task.status) {
    case "running":
      return "running";
    case "stopped":
      return "stopped";
    case "failed":
      return task.exitCode !== undefined
        ? `failed · exit ${task.exitCode}`
        : "failed";
    case "finished": {
      const end = task.completedAt ?? now;
      const elapsed = end - task.startedAt;
      if (!Number.isFinite(elapsed) || elapsed < 0) return "finished";
      return `finished · ${formatClockDuration(elapsed)}`;
    }
  }
}

/** Description first, then the command, then a neutral label. */
export function backgroundTaskTitle(task: BackgroundTaskInfo): string {
  return (
    task.description.trim() || task.command?.trim() || "Background task"
  );
}

/**
 * Structural mirror of the native lifecycle gate: a session may only finish
 * its background work when a turn actually ran to a yield (not interrupted,
 * failed or absent) and something is still running to finish.
 */
export function canSessionFinishBackgroundTasks(
  turnState: string | null | undefined,
  tasks: readonly BackgroundTaskInfo[],
): boolean {
  if (turnState == null) return false;
  if (turnState === "interrupted" || turnState === "failed") return false;
  return countBackgroundTasks(tasks).running > 0;
}

/**
 * Change-dedup key for publications: descriptions alone miss a status flip or
 * a late exit code, so key on identity + lifecycle fields (and the title).
 */
export function backgroundTasksKey(
  tasks: readonly BackgroundTaskInfo[],
): string {
  return tasks
    .map(
      (task) =>
        `${task.id}:${task.status}:${task.completedAt ?? ""}:${task.exitCode ?? ""}:${task.description}`,
    )
    .join("\n");
}