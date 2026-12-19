export const HEALTH_INTERVAL_MS = 60_000;
export const STUCK_RUNNING_QUIET_MS = 10 * 60_000;
export const STUCK_WAITING_MS = 5 * 60_000;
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

export function stuckVerdict(obs: WorkerObservation): StuckKind | null {
  if (obs.status !== "running") return null;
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

export function recoveryAction(obs: WorkerObservation): RecoveryAction {
  const verdict = stuckVerdict(obs);
  if (verdict === "running-quiet") {
    if (obs.recoveryAttempts >= RECOVERY_MAX_ATTEMPTS) return "needs-you";
    if (obs.nudgedAt == null) return "nudge";
    return obs.now - obs.nudgedAt >= RECOVERY_REDELIVER_DELAY_MS
      ? "interrupt-redispatch"
      : "none";
  }
  if (verdict === "tool-overtime" && obs.nudgedAt == null) return "nudge";
  return "none";
}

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