import { describe, expect, it } from "vitest";
import {
  DISCONNECT_GRACE_MS,
  HEALTH_INTERVAL_MS,
  NEVER_STARTED_MS,
  RECOVERY_COMMAND_PREFIX,
  RECOVERY_MAX_ATTEMPTS,
  RECOVERY_NUDGE_TEXT,
  RECOVERY_REDELIVER_DELAY_MS,
  STUCK_RUNNING_QUIET_MS,
  STUCK_WAITING_MS,
  TOOL_OVERTIME_MS,
  formatRow,
  isTerminalStatus,
  recoveryAction,
  settleNotice,
  stuckNotice,
  stuckVerdict,
  type WorkerObservation,
} from "./workerHealth";

const MIN = 60_000;

describe("workerHealth constants mirror the core ladder", () => {
  it("pins the reference thresholds literally", () => {
    expect(HEALTH_INTERVAL_MS).toBe(60_000);
    expect(STUCK_RUNNING_QUIET_MS).toBe(600_000);
    expect(STUCK_WAITING_MS).toBe(300_000);
    expect(TOOL_OVERTIME_MS).toBe(2_700_000);
    expect(NEVER_STARTED_MS).toBe(180_000);
    expect(DISCONNECT_GRACE_MS).toBe(90_000);
    expect(RECOVERY_REDELIVER_DELAY_MS).toBe(300_000);
    expect(RECOVERY_MAX_ATTEMPTS).toBe(2);
    expect(RECOVERY_COMMAND_PREFIX).toBe("agent-recovery:");
    expect(RECOVERY_NUDGE_TEXT).toContain("no output for 10 minutes");
  });
});

function running(now: number): WorkerObservation {
  return {
    status: "running",
    sessionPresent: true,
    createdAt: 0,
    dispatchedAt: 0,
    lastActivity: now,
    toolInFlight: false,
    waitingOnInput: false,
    waitingSince: null,
    recoveryAttempts: 0,
    nudgedAt: null,
    now,
  };
}

describe("workerHealth stuck detection", () => {
  it("a recently active worker is healthy", () => {
    const obs = running(20 * MIN);
    expect(stuckVerdict(obs)).toBeNull();
    expect(recoveryAction(obs)).toBe("none");
  });

  it("settled and queued workers are never stuck", () => {
    const obs = running(20 * MIN);
    obs.lastActivity = 0;
    obs.status = "settled";
    expect(stuckVerdict(obs)).toBeNull();
    obs.status = "queued";
    expect(stuckVerdict(obs)).toBeNull();
  });

  it("quiet past ten minutes is running-quiet", () => {
    const obs = running(10 * MIN + 1);
    obs.lastActivity = 0;
    expect(stuckVerdict(obs)).toBe("running-quiet");
    obs.now = 10 * MIN;
    expect(stuckVerdict(obs)).toBeNull();
  });

  it("a running tool counts as activity until the overtime cap", () => {
    const obs = running(20 * MIN);
    obs.lastActivity = 0;
    obs.toolInFlight = true;
    expect(stuckVerdict(obs)).toBeNull();
    obs.now = 45 * MIN + 1;
    expect(stuckVerdict(obs)).toBe("tool-overtime");
  });

  it("waiting past five minutes is overdue", () => {
    const obs = running(20 * MIN);
    obs.waitingOnInput = true;
    obs.waitingSince = 0;
    obs.now = 5 * MIN + 1;
    expect(stuckVerdict(obs)).toBe("waiting-overdue");
    obs.now = 5 * MIN;
    expect(stuckVerdict(obs)).toBeNull();
  });

  it("a worker that never dispatched is never-started past three minutes", () => {
    const obs = running(3 * MIN + 1);
    obs.dispatchedAt = null;
    obs.createdAt = 0;
    expect(stuckVerdict(obs)).toBe("never-started");
    obs.now = 3 * MIN;
    expect(stuckVerdict(obs)).toBeNull();
  });

  it("a vanished session is disconnected only past the grace", () => {
    const obs = running(20 * MIN);
    obs.sessionPresent = false;
    obs.dispatchedAt = 0;
    obs.now = DISCONNECT_GRACE_MS + 1;
    expect(stuckVerdict(obs)).toBe("disconnected");
    obs.now = DISCONNECT_GRACE_MS;
    expect(stuckVerdict(obs)).toBeNull();
  });
});

describe("workerHealth recovery ladder", () => {
  it("nudges first, then re-dispatches, then gives up", () => {
    const obs = running(10 * MIN + 1);
    obs.lastActivity = 0;
    expect(recoveryAction(obs)).toBe("nudge");
    obs.nudgedAt = 10 * MIN + 1;
    obs.now = 10 * MIN + 1 + RECOVERY_REDELIVER_DELAY_MS - 1;
    expect(recoveryAction(obs)).toBe("none");
    obs.now = 10 * MIN + 1 + RECOVERY_REDELIVER_DELAY_MS;
    expect(recoveryAction(obs)).toBe("interrupt-redispatch");
    obs.recoveryAttempts = RECOVERY_MAX_ATTEMPTS;
    expect(recoveryAction(obs)).toBe("needs-you");
  });

  it("tool overtime only nudges and never interrupts", () => {
    const obs = running(45 * MIN + 1);
    obs.lastActivity = 0;
    obs.toolInFlight = true;
    expect(recoveryAction(obs)).toBe("nudge");
    obs.nudgedAt = 0;
    obs.recoveryAttempts = RECOVERY_MAX_ATTEMPTS;
    expect(recoveryAction(obs)).toBe("none");
  });

  it("a healthy worker has no recovery action", () => {
    expect(recoveryAction(running(20 * MIN))).toBe("none");
  });
});

describe("workerHealth monitor rows", () => {
  it("stuck notices carry the reference markers and phrases", () => {
    expect(stuckNotice("running-quiet")).toEqual({
      tone: "approval",
      marker: "\u26a0",
      phrase: "has not reported for over 10 minutes",
    });
    expect(stuckNotice("disconnected")).toEqual({
      tone: "error",
      marker: "\u2717",
      phrase: "lost its session",
    });
    expect(stuckNotice("never-started").marker).toBe("\u26a0");
    expect(stuckNotice("waiting-overdue").marker).toBe("\u26a0");
    expect(stuckNotice("tool-overtime").marker).toBe("\u26a0");
  });

  it("settle notices map terminal statuses", () => {
    expect(settleNotice("completed")).toEqual({
      tone: "info",
      marker: "\u2713",
      phrase: "finished",
    });
    expect(settleNotice("failed")?.marker).toBe("\u2717");
    expect(settleNotice("cancelled")?.phrase).toBe("stopped");
    expect(settleNotice("interrupted")?.phrase).toBe("was interrupted");
    expect(settleNotice("blocked")?.phrase).toBe("needs review");
    expect(settleNotice("running")).toBeNull();
    expect(settleNotice("queued")).toBeNull();
  });

  it("terminal statuses stop monitoring", () => {
    for (const status of [
      "completed",
      "cancelled",
      "failed",
      "interrupted",
      "blocked",
    ]) {
      expect(isTerminalStatus(status)).toBe(true);
    }
    for (const status of ["queued", "running", "cancelling"]) {
      expect(isTerminalStatus(status)).toBe(false);
    }
  });

  it("formatRow joins marker, title and phrase", () => {
    expect(formatRow("Fix the parser", stuckNotice("running-quiet"))).toBe(
      "\u26a0 Fix the parser has not reported for over 10 minutes",
    );
  });
});