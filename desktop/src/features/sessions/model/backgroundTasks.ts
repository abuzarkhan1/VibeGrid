export type BackgroundTaskStatus = "running" | "finished" | "failed" | "stopped";

export type BackgroundTaskInfo = {
  id: string;
  description: string;
  agent?: boolean;
  command?: string;
  startedAt: number;
  status: BackgroundTaskStatus;
  completedAt?: number;
  exitCode?: number;
  outputTail?: string;
};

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

export function formatClockDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(Number.isFinite(ms) ? ms / 1000 : 0));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes < 60) return `${minutes}m ${String(rest).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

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

export function backgroundTaskTitle(task: BackgroundTaskInfo): string {
  return (
    task.description.trim() || task.command?.trim() || "Background task"
  );
}

export function canSessionFinishBackgroundTasks(
  turnState: string | null | undefined,
  tasks: readonly BackgroundTaskInfo[],
): boolean {
  if (turnState == null) return false;
  if (turnState === "interrupted" || turnState === "failed") return false;
  return countBackgroundTasks(tasks).running > 0;
}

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