import type { MonoSpawnedSession } from "../../sessions/model/session";
import { sanitizeVibeSpawnedSessions } from "./vibeSpawnedSessions";

/** Durable app-owned run records, not provider background-task telemetry. */
export const VIBE_RUNS_KEY = "vibegrid:mono-runs";
export const VIBE_RUNS_VERSION = 1;

export type VibeRunStatus =
  "running" | "finished" | "failed" | "stopped" | "interrupted";

export type VibeRunKind = "habit" | "conversation";

export type VibeRunLaunch = MonoSpawnedSession;

export type VibeRunRecord = {
  id: string;
  /** Absent on legacy habit records. */
  kind?: VibeRunKind;
  /** Absent only while a habit has been claimed but its session is not marked. */
  monoId?: string;
  sessionId?: string;
  habitId?: string;
  startedAt: number;
  status: VibeRunStatus;
  finishedAt?: number;
  actor?: string;
  branch?: string;
  /** Accepted app launches; provider BackgroundTaskInfo never belongs here. */
  launches: VibeRunLaunch[];
};

export type VibeRunsState = {
  version: typeof VIBE_RUNS_VERSION;
  runs: VibeRunRecord[];
};

export type StartVibeRunInput = {
  /** Supply a stable id to make a retried start idempotent. */
  id?: string;
  kind?: VibeRunKind;
  monoId?: string;
  sessionId?: string;
  habitId?: string;
  startedAt?: number;
  actor?: string;
  branch?: string;
  launches?: readonly VibeRunLaunch[];
};

export type UpdateVibeRunInput = {
  startedAt?: number;
  monoId?: string | null;
  sessionId?: string | null;
  habitId?: string | null;
  actor?: string | null;
  branch?: string | null;
};

export type FinishVibeRunInput = {
  status?: Exclude<VibeRunStatus, "running" | "interrupted">;
  finishedAt?: number;
};

const FINISH_STATUSES = new Set(["finished", "failed", "stopped"]);
const STATUSES = new Set<VibeRunStatus>([
  "running",
  "finished",
  "failed",
  "stopped",
  "interrupted",
]);
const OPTIONAL_FIELDS = [
  "monoId",
  "sessionId",
  "habitId",
  "actor",
  "branch",
] as const;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function timestamp(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

function newRunId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function emptyState(): VibeRunsState {
  return { version: VIBE_RUNS_VERSION, runs: [] };
}

function parseRun(value: unknown): VibeRunRecord | undefined {
  const raw = record(value);
  const id = text(raw.id);
  const startedAt =
    timestamp(raw.startedAt) ??
    timestamp(raw.running_since) ??
    timestamp(raw.runningSince);
  if (!id || startedAt === undefined) return undefined;
  const finishedAt = timestamp(raw.finishedAt);
  const storedStatus = text(raw.status);
  const status: VibeRunStatus =
    storedStatus === "completed"
      ? "finished"
      : storedStatus && STATUSES.has(storedStatus as VibeRunStatus)
        ? (storedStatus as VibeRunStatus)
        : finishedAt !== undefined
          ? "finished"
          : "running";
  const kind =
    raw.kind === "habit" || raw.kind === "conversation" ? raw.kind : undefined;
  const monoId = text(raw.monoId);
  const sessionId = text(raw.sessionId);
  const habitId = text(raw.habitId);
  const actor = text(raw.actor);
  const branch = text(raw.branch);
  return {
    id,
    ...(kind ? { kind } : {}),
    ...(monoId ? { monoId } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(habitId ? { habitId } : {}),
    startedAt,
    status,
    ...(status !== "running" &&
    finishedAt !== undefined &&
    finishedAt >= startedAt
      ? { finishedAt }
      : {}),
    ...(actor ? { actor } : {}),
    ...(branch ? { branch } : {}),
    launches: sanitizeVibeSpawnedSessions(raw.launches),
  };
}

function parseState(value: unknown): VibeRunsState {
  const raw = record(value);
  if (
    !Array.isArray(value) &&
    raw.version !== undefined &&
    raw.version !== VIBE_RUNS_VERSION
  )
    return emptyState();
  const source = Array.isArray(value) ? value : raw.runs;
  if (!Array.isArray(source)) return emptyState();
  const byId = new Map<string, VibeRunRecord>();
  for (const entry of source) {
    const run = parseRun(entry);
    if (run && !byId.has(run.id)) byId.set(run.id, run);
  }
  return { version: VIBE_RUNS_VERSION, runs: [...byId.values()] };
}

function readState(): VibeRunsState {
  try {
    const raw = localStorage.getItem(VIBE_RUNS_KEY);
    if (!raw) return emptyState();
    const parsed = JSON.parse(raw) as unknown;
    const shape = record(parsed);
    if (
      !Array.isArray(parsed) &&
      shape.version !== undefined &&
      shape.version !== VIBE_RUNS_VERSION
    )
      return emptyState();
    const state = parseState(parsed);
    const migrated = JSON.stringify(state);
    if (raw !== migrated) writeState(state);
    return state;
  } catch {
    return emptyState();
  }
}

function writeState(state: VibeRunsState): void {
  try {
    // Canonical field order keeps repeated reads and no-op retries byte-stable.
    localStorage.setItem(VIBE_RUNS_KEY, JSON.stringify(parseState(state)));
  } catch {
    // Match the roster's behavior when storage is unavailable or full.
  }
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareActive(a: VibeRunRecord, b: VibeRunRecord): number {
  return a.startedAt - b.startedAt || compareText(a.id, b.id);
}

function compareHistory(a: VibeRunRecord, b: VibeRunRecord): number {
  return (
    (b.finishedAt ?? b.startedAt) - (a.finishedAt ?? a.startedAt) ||
    b.startedAt - a.startedAt ||
    compareText(a.id, b.id)
  );
}

/** A run by its durable id. Reads always reflect the latest stored version. */
export function getVibeRun(id: string): VibeRunRecord | undefined {
  return readState().runs.find((run) => run.id === id);
}

/** A run by the app session it owns, including settled history. */
export function vibeRunForSession(
  sessionId: string,
): VibeRunRecord | undefined {
  return readState().runs.find((run) => run.sessionId === sessionId);
}

/**
 * Starts a run, or returns the existing record without restarting it. Missing
 * actor/branch/launch metadata may be filled in, but identity and timing stay.
 */
export function startVibeRun(input: StartVibeRunInput): VibeRunRecord {
  const state = readState();
  const id = text(input.id) ?? newRunId();
  const existing = state.runs.find((run) => run.id === id);
  if (existing) {
    let next = existing;
    for (const key of OPTIONAL_FIELDS) {
      const value = text(input[key]);
      if (!next[key] && value) {
        if (next === existing) next = { ...existing };
        next[key] = value;
      }
    }
    const launches = sanitizeVibeSpawnedSessions(input.launches).filter(
      (launch) =>
        !next.launches.some((known) => known.sessionId === launch.sessionId),
    );
    if (launches.length) {
      if (next === existing) next = { ...existing };
      next.launches = [...next.launches, ...launches];
    }
    if (next !== existing) {
      state.runs[state.runs.indexOf(existing)] = next;
      writeState(state);
    }
    return next;
  }

  const startedAt = timestamp(input.startedAt) ?? Date.now();
  const kind =
    input.kind === "habit" || input.kind === "conversation"
      ? input.kind
      : undefined;
  const monoId = text(input.monoId);
  const sessionId = text(input.sessionId);
  const habitId = text(input.habitId);
  const actor = text(input.actor);
  const branch = text(input.branch);
  const run: VibeRunRecord = {
    id,
    ...(kind ? { kind } : {}),
    ...(monoId ? { monoId } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(habitId ? { habitId } : {}),
    startedAt,
    status: "running",
    ...(actor ? { actor } : {}),
    ...(branch ? { branch } : {}),
    launches: sanitizeVibeSpawnedSessions(input.launches),
  };
  state.runs.push(run);
  writeState(state);
  return run;
}

/** Updates known metadata; repeated identical updates do not rewrite storage. */
export function updateVibeRun(
  id: string,
  change: UpdateVibeRunInput,
): VibeRunRecord | undefined {
  const state = readState();
  const index = state.runs.findIndex((run) => run.id === id);
  if (index < 0) return undefined;
  const run = state.runs[index];
  let next = { ...run };
  let changed = false;
  const startedAt = timestamp(change.startedAt);
  if (
    run.status === "running" &&
    startedAt !== undefined &&
    startedAt !== run.startedAt
  ) {
    next.startedAt = startedAt;
    changed = true;
  }
  for (const key of OPTIONAL_FIELDS) {
    const value = change[key];
    if (value === undefined) continue;
    const normalized = value === null ? undefined : text(value);
    if (value !== null && normalized === undefined) continue;
    if (run[key] === normalized) continue;
    if (normalized) next[key] = normalized;
    else delete next[key];
    changed = true;
  }
  if (!changed) return run;
  state.runs[index] = next;
  writeState(state);
  return next;
}

/** Adds an accepted launch once, identified by its session id. */
export function addVibeRunLaunch(
  id: string,
  launch: VibeRunLaunch,
): VibeRunRecord | undefined {
  const state = readState();
  const index = state.runs.findIndex((run) => run.id === id);
  if (index < 0) return undefined;
  const run = state.runs[index];
  const accepted = sanitizeVibeSpawnedSessions([launch])[0];
  if (
    !accepted ||
    run.launches.some((known) => known.sessionId === accepted.sessionId)
  )
    return run;
  const next = { ...run, launches: [...run.launches, accepted] };
  state.runs[index] = next;
  writeState(state);
  return next;
}

/** Settles a running run once; later finish requests cannot rewrite history. */
export function finishVibeRun(
  id: string,
  finish: FinishVibeRunInput = {},
): VibeRunRecord | undefined {
  const state = readState();
  const index = state.runs.findIndex((run) => run.id === id);
  if (index < 0) return undefined;
  const run = state.runs[index];
  if (run.status !== "running") return run;
  const requested = finish.status;
  const status: FinishVibeRunInput["status"] =
    requested && FINISH_STATUSES.has(requested) ? requested : "finished";
  const finishedAt = Math.max(
    run.startedAt,
    timestamp(finish.finishedAt) ?? Date.now(),
  );
  const next: VibeRunRecord = { ...run, status: status!, finishedAt };
  state.runs[index] = next;
  writeState(state);
  return next;
}

/** Only the primary process owns restart recovery; transferred work stays live. */
export function shouldReconcileVibeRuns(
  windowLabel: string,
  windowTransfer: unknown,
): boolean {
  return (
    windowLabel === "main" &&
    (windowTransfer === null || windowTransfer === undefined)
  );
}

/**
 * App-restart boundary: persisted work was not resumed, so every running
 * record becomes interrupted. Already settled records are left untouched.
 */
export function reconcileVibeRuns(now = Date.now()): VibeRunRecord[] {
  const state = readState();
  const interruptedAt = Math.max(0, timestamp(now) ?? Date.now());
  let changed = false;
  const interrupted: VibeRunRecord[] = [];
  const runs = state.runs.map((run) => {
    if (run.status !== "running") return run;
    changed = true;
    const next: VibeRunRecord = {
      ...run,
      status: "interrupted",
      finishedAt: Math.max(run.startedAt, interruptedAt),
    };
    interrupted.push(next);
    return next;
  });
  if (changed) writeState({ ...state, runs });
  return interrupted.sort(compareHistory);
}

/**
 * Running habit/legacy records by default, so conversation turns cannot be
 * claimed by the habit scheduler. Lifecycle callers can opt into all runs.
 */
export function activeVibeRuns(
  monoId?: string,
  options: { includeConversations?: boolean } = {},
): VibeRunRecord[] {
  return readState()
    .runs.filter(
      (run) =>
        run.status === "running" &&
        (!monoId || run.monoId === monoId) &&
        (options.includeConversations === true ||
          run.kind !== "conversation"),
    )
    .sort(compareActive);
}

/** Settled records, newest first with stable timestamp and id tie-breakers. */
export function vibeRunHistory(monoId?: string): VibeRunRecord[] {
  return readState()
    .runs.filter(
      (run) => run.status !== "running" && (!monoId || run.monoId === monoId),
    )
    .sort(compareHistory);
}
