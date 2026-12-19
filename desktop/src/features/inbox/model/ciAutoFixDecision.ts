export const CI_AUTO_FIX_MAX_ATTEMPTS = 5;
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
  checksSettled: boolean;
  failedChecks: number;
  headOid: string;
  attempts: number;
  lastHandledHeadOid: string | null;
  lastFixFinishedAtMs: number | null;
  watchUpdatedAtMs: number;
  treeClean: boolean;
  sessionBusy: boolean;
  nowMs: number;
};

export function decideCiAutoFix(input: CiAutoFixInput): CiAutoFixDecision {
  if (input.prState !== "open") return { action: "disable", reason: "pr-closed" };
  if (!input.checksSettled) return { action: "wait", reason: "checks-running" };
  if (input.failedChecks === 0) return { action: "reset" };
  if (
    input.headOid === input.lastHandledHeadOid &&
    input.lastFixFinishedAtMs !== null &&
    input.nowMs - input.lastFixFinishedAtMs >= CI_AUTO_FIX_NO_PUSH_PAUSE_MS
  ) {
    return { action: "pause", reason: "no-push" };
  }
  if (
    input.headOid === input.lastHandledHeadOid &&
    input.lastFixFinishedAtMs === null &&
    input.nowMs - input.watchUpdatedAtMs >= CI_AUTO_FIX_NO_PUSH_PAUSE_MS
  ) {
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
