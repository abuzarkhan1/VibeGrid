// Programmatic worker-health ladder for orchestration workers. Pure rules,
// independent of the lead model: a stuck worker is nudged, then interrupted and
// re-dispatched, then flagged "needs you" once automatic recovery is exhausted.
// Mirrors crates/app-core/src/worker_health.rs; the clock is a parameter so
// tests never sleep.

export const HEALTH_INTERVAL_MS = 60_000;
export const STUCK_RUNNING_QUIET_MS = 10 * 60_000;
export const STUCK_WAITING_MS = 5 * 60_000;
/** A tool call still in flight counts as activity; past this cap the ladder only
 * nudges and never interrupts the running tool. */
export const TOOL_OVERTIME_MS = 45 * 60_000;
export const NEVER_STARTED_MS = 3 * 60_000;
export const DISCONNECT_GRACE_MS = 90_000;
export const RECOVERY_REDELIVER_DELAY_MS = 5 * 60_000;
export const RECOVERY_MAX_ATTEMPTS = 2;
export const RECOVERY_COMMAND_PREFIX = "agent-recovery:";
export const RECOVERY_NUDGE_TEXT =
  "Automatic check from the lead: you have produced no output for 10 minutes. Post a one-line status, then continue or report a blocker.";

export type WorkerStatus = "running" | "queued" | "settled";
export type StuckKind =
  | "never-started"
  | "waiting-overdue"
  | "tool-overtime"
  | "running-quiet"
  | "disconnected";
export type RecoveryAction =
  | "none"
  | "nudge"
  | "interrupt-redispatch"
  | "needs-you";
export type Tone = "info" | "approval" | "error";
export type MonitorNotice = { tone: Tone; marker: string; phrase: string };

/** Normalized worker state the ladder reads; each surface builds it from its own
 * worker model. All times are epoch milliseconds. */
export type WorkerObservation = {
  status: WorkerStatus;
  sessionPresent: boolean;
  createdAt: number;
  dispatchedAt: number | null;
  lastActivity: number;
  toolInFlight: boolean;
  waitingOnInput: boolean;
  waitingSince: number | null;
  recoveryAttempts: number;
  nudgedAt: number | null;
  now: number;
};

/** Why a running worker is stuck, or null when it is healthy or settled. */
export function stuckVerdict(obs: WorkerObservation): StuckKind | null {
  if (obs.status !== "running") return null;
  // A worker whose live session vanished is dead past the grace; a fresh
  // dispatch can lag the provider listing by a few seconds.
  if (!obs.sessionPresent) {
    if (obs.dispatchedAt != null) {
      return obs.now - obs.dispatchedAt > DISCONNECT_GRACE_MS
        ? "disconnected"
        : null;
    }
    return obs.now - obs.createdAt > NEVER_STARTED_MS ? "never-started" : null;
  }
  if (obs.dispatchedAt == null) {
    return obs.now - obs.createdAt > NEVER_STARTED_MS ? "never-started" : null;
  }
  if (obs.waitingOnInput) {
    return obs.waitingSince != null &&
      obs.now - obs.waitingSince > STUCK_WAITING_MS
      ? "waiting-overdue"
      : null;
  }
  const quiet = obs.now - obs.lastActivity;
  if (obs.toolInFlight) {
    return quiet > TOOL_OVERTIME_MS ? "tool-overtime" : null;
  }
  return quiet > STUCK_RUNNING_QUIET_MS ? "running-quiet" : null;
}

/** The ladder step for the current observation. Only running-quiet drives the
 * nudge → interrupt+re-dispatch → needs-you progression; tool overtime only
 * nudges. */
export function recoveryAction(obs: WorkerObservation): RecoveryAction {
  const verdict = stuckVerdict(obs);
  if (verdict === "running-quiet") {
    if (obs.recoveryAttempts >= RECOVERY_MAX_ATTEMPTS) return "needs-you";
    if (obs.nudgedAt == null) return "nudge";
    return obs.now - obs.nudgedAt >= RECOVERY_REDELIVER_DELAY_MS
      ? "interrupt-redispatch"
      : "none";
  }
  // A running tool is never interrupted; nudge once per episode.
  if (verdict === "tool-overtime" && obs.nudgedAt == null) return "nudge";
  return "none";
}

/** The compact row for a stuck episode. */
export function stuckNotice(kind: StuckKind): MonitorNotice {
  switch (kind) {
    case "never-started":
      return {
        tone: "approval",
        marker: "\u26a0",
        phrase: "never started — no turn within 3 minutes",
      };
    case "waiting-overdue":
      return {
        tone: "approval",
        marker: "\u26a0",
        phrase: "has been waiting for over 5 minutes",
      };
    case "tool-overtime":
      return {
        tone: "approval",
        marker: "\u26a0",
        phrase: "has a tool call running for over 45 minutes",
      };
    case "running-quiet":
      return {
        tone: "approval",
        marker: "\u26a0",
        phrase: "has not reported for over 10 minutes",
      };
    case "disconnected":
      return { tone: "error", marker: "\u2717", phrase: "lost its session" };
  }
}

/** The compact row for a settled worker status, or null while it is still live. */
export function settleNotice(status: string): MonitorNotice | null {
  switch (status) {
    case "completed":
      return { tone: "info", marker: "\u2713", phrase: "finished" };
    case "cancelled":
      return { tone: "info", marker: "\u2713", phrase: "stopped" };
    case "failed":
      return { tone: "error", marker: "\u2717", phrase: "failed" };
    case "interrupted":
      return { tone: "error", marker: "\u26a0", phrase: "was interrupted" };
    case "blocked":
      return { tone: "approval", marker: "\u26a0", phrase: "needs review" };
    default:
      return null;
  }
}

/** A settled status stops monitoring; queued/running/cancelling do not. */
export function isTerminalStatus(status: string): boolean {
  return (
    status === "completed" ||
    status === "cancelled" ||
    status === "failed" ||
    status === "interrupted" ||
    status === "blocked"
  );
}

export function formatRow(title: string, notice: MonitorNotice): string {
  return `${notice.marker} ${title} ${notice.phrase}`;
}