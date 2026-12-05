// FILE: ciAutoFixDecision.ts
// Purpose: Whether a watched PR's failed checks should trigger an automatic
//          repair turn: bounded attempts, no double-handling of the same
//          commit, and pauses a human must lift.
// Layer: Inbox (pure model)

export const CI_AUTO_FIX_MAX_ATTEMPTS = 5;
/** A finished fix turn that did not push gets this long before pausing. */
export const CI_AUTO_FIX_NO_PUSH_PAUSE_MS = 60_000;

export type CiAutoFixDecision =
  | { action: "fix" }
  | { action: "reset" }
  | { action: "wait"; reason: "checks-running" | "same-head" | "session-busy" | "dirty-tree" }
  | {
      action: "pause";
      reason: "attempt-limit" | "no-push";
    }
  | { action: "disable"; reason: "pr-closed" };

export type CiAutoFixInput = {
  prState: "open" | "closed" | "merged";
  /** Any check still running or the head moved under them. */
  checksSettled: boolean;
  failedChecks: number;
  headOid: string;
  /** Repair turns already dispatched for this PR since the last green run. */
  attempts: number;
  lastHandledHeadOid: string | null;
  /** When the last fix turn finished, if it did. */
  lastFixFinishedAtMs: number | null;
  /** Stale watcher metadata, used to recover a crash between dispatch and settle. */
  watchUpdatedAtMs: number;
  /** Uncommitted changes would ride along into the pushed fix. */
  treeClean: boolean;
  sessionBusy: boolean;
  nowMs: number;
};

/** One sweep's decision for one watched PR. */
export function decideCiAutoFix(input: CiAutoFixInput): CiAutoFixDecision {
  if (input.prState !== "open") return { action: "disable", reason: "pr-closed" };
  if (!input.checksSettled) return { action: "wait", reason: "checks-running" };
  if (input.failedChecks === 0) return { action: "reset" };
  if (
    input.headOid === input.lastHandledHeadOid &&
    input.lastFixFinishedAtMs !== null &&
    input.nowMs - input.lastFixFinishedAtMs >= CI_AUTO_FIX_NO_PUSH_PAUSE_MS
  ) {
    // The fix turn finished but the head never moved: the agent could not
    // (or did not) push, so retrying blind would only burn attempts.
    return { action: "pause", reason: "no-push" };
  }
  if (
    input.headOid === input.lastHandledHeadOid &&
    input.lastFixFinishedAtMs === null &&
    input.nowMs - input.watchUpdatedAtMs >= CI_AUTO_FIX_NO_PUSH_PAUSE_MS
  ) {
    // Crash recovery: a fix was dispatched but the app died before the settle
    // hook could stamp the finish. Past the no-push window without a finish,
    // treat it the same way instead of waiting forever.
    return { action: "pause", reason: "no-push" };
  }
  if (input.sessionBusy) return { action: "wait", reason: "session-busy" };
  if (!input.treeClean) return { action: "wait", reason: "dirty-tree" };
  if (input.attempts >= CI_AUTO_FIX_MAX_ATTEMPTS) {
    return { action: "pause", reason: "attempt-limit" };
  }
  if (input.headOid === input.lastHandledHeadOid) {
    return { action: "wait", reason: "same-head" };
  }
  return { action: "fix" };
}
