import { describe, expect, it } from "vitest";
import {
  CI_AUTO_FIX_MAX_ATTEMPTS,
  CI_AUTO_FIX_NO_PUSH_PAUSE_MS,
  decideCiAutoFix,
  type CiAutoFixInput,
} from "./ciAutoFixDecision";

const BASE: CiAutoFixInput = {
  prState: "open",
  checksSettled: true,
  failedChecks: 2,
  headOid: "head-2",
  attempts: 0,
  lastHandledHeadOid: "head-1",
  lastFixFinishedAtMs: null,
  watchUpdatedAtMs: 90_000,
  treeClean: true,
  sessionBusy: false,
  nowMs: 100_000,
};

describe("ciAutoFixDecision", () => {
  it("fixes a new failing head and resets on green", () => {
    expect(decideCiAutoFix(BASE)).toEqual({ action: "fix" });
    expect(
      decideCiAutoFix({ ...BASE, failedChecks: 0 }),
    ).toEqual({ action: "reset" });
  });

  it("waits while checks run or the head is already handled", () => {
    expect(
      decideCiAutoFix({ ...BASE, checksSettled: false }),
    ).toEqual({ action: "wait", reason: "checks-running" });
    expect(
      decideCiAutoFix({ ...BASE, lastHandledHeadOid: "head-2" }),
    ).toEqual({ action: "wait", reason: "same-head" });
  });

  it("recovers a crash between dispatch and settle as a no-push pause", () => {
    // Same head, no finish stamp, watcher metadata stale past the window.
    expect(
      decideCiAutoFix({
        ...BASE,
        lastHandledHeadOid: "head-2",
        lastFixFinishedAtMs: null,
        watchUpdatedAtMs: 100_000 - CI_AUTO_FIX_NO_PUSH_PAUSE_MS,
      }),
    ).toEqual({ action: "pause", reason: "no-push" });
    // A fresh dispatch is still just in flight — keep waiting.
    expect(
      decideCiAutoFix({
        ...BASE,
        lastHandledHeadOid: "head-2",
        lastFixFinishedAtMs: null,
        watchUpdatedAtMs: 100_000 - 1_000,
      }),
    ).toEqual({ action: "wait", reason: "same-head" });
  });

  it("waits on a dirty tree before carrying edits into a fix", () => {
    expect(decideCiAutoFix({ ...BASE, treeClean: false })).toEqual({
      action: "wait",
      reason: "dirty-tree",
    });
  });

  it("disables on a closed or merged PR", () => {
    expect(decideCiAutoFix({ ...BASE, prState: "closed" })).toEqual({
      action: "disable",
      reason: "pr-closed",
    });
    expect(decideCiAutoFix({ ...BASE, prState: "merged" })).toEqual({
      action: "disable",
      reason: "pr-closed",
    });
  });

  it("waits on a busy session before burning an attempt", () => {
    expect(decideCiAutoFix({ ...BASE, sessionBusy: true })).toEqual({
      action: "wait",
      reason: "session-busy",
    });
  });

  it("pauses at the attempt limit", () => {
    expect(
      decideCiAutoFix({ ...BASE, attempts: CI_AUTO_FIX_MAX_ATTEMPTS }),
    ).toEqual({ action: "pause", reason: "attempt-limit" });
  });

  it("pauses when a finished fix never moved the head", () => {
    expect(
      decideCiAutoFix({
        ...BASE,
        lastHandledHeadOid: "head-2",
        lastFixFinishedAtMs: 100_000 - CI_AUTO_FIX_NO_PUSH_PAUSE_MS,
      }),
    ).toEqual({ action: "pause", reason: "no-push" });
    // Inside the grace window it is still just waiting on the same head.
    expect(
      decideCiAutoFix({
        ...BASE,
        lastHandledHeadOid: "head-2",
        lastFixFinishedAtMs: 100_000 - 1_000,
      }),
    ).toEqual({ action: "wait", reason: "same-head" });
  });

  it("disables when the PR closes or merges", () => {
    expect(decideCiAutoFix({ ...BASE, prState: "merged" })).toEqual({
      action: "disable",
      reason: "pr-closed",
    });
  });
});
