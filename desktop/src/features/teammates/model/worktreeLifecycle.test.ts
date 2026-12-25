import { describe, expect, it } from "vitest";
import {
  decideWorktreeCreationFailure,
  selectAutoCleanableTasks,
} from "./worktreeLifecycle";
import type { TeammateTask } from "./types";

describe("worktreeLifecycle", () => {
  it("refuses silent fallback onto main checkout when worktree creation fails in a git repo", () => {
    const decision = decideWorktreeCreationFailure({
      projectCwd: "/repo/app",
      error: "fatal: branch already checked out",
      allowMainCheckoutFallback: false,
    });
    expect(decision.kind).toBe("block");
    if (decision.kind === "block") {
      expect(decision.reason).toMatch(/worktree/i);
      expect(decision.reason).toMatch(/main checkout/i);
    }
  });

  it("allows fallback only when explicitly opted in", () => {
    const decision = decideWorktreeCreationFailure({
      projectCwd: "/repo/app",
      error: "not a git repository",
      allowMainCheckoutFallback: true,
    });
    expect(decision).toEqual({ kind: "fallback", cwd: "/repo/app" });
  });

  it("selects only merged, locally applied, or cancelled tasks older than threshold with an active worktree", () => {
    const now = 10_000_000;
    const oldTs = now - 48 * 3_600_000;
    const base: TeammateTask = {
      taskId: "t1",
      teammateId: "m1",
      targetProjectCwd: "/repo/app",
      title: "Fix",
      branch: "mc/crew-t1",
      worktreeCwd: "/repo/.worktrees/t1",
      state: "completed",
      stoppedByUser: false,
      revision: 1,
      createdAt: oldTs,
      updatedAt: oldTs,
      progress: { appliedLocalAt: oldTs },
    };
    const mergedPr: TeammateTask = {
      ...base,
      taskId: "t-merged",
      progress: { pr: { number: 12, url: "https://github.com/a/b/pull/12", state: "merged" }, endedAt: oldTs },
    };
    const unmerged: TeammateTask = { ...base, taskId: "t2", progress: { endedAt: oldTs } };
    const fresh: TeammateTask = {
      ...base,
      taskId: "t-fresh",
      updatedAt: now - 1000,
      progress: { appliedLocalAt: now - 1000 },
    };
    const alreadyCleaned: TeammateTask = {
      ...base,
      taskId: "t3",
      progress: { appliedLocalAt: oldTs, worktreeCleanedAt: now - 1000 },
    };
    const picked = selectAutoCleanableTasks(
      [base, mergedPr, unmerged, fresh, alreadyCleaned],
      now,
      24 * 3_600_000,
    );
    expect(picked.map((t) => t.taskId)).toEqual(["t1", "t-merged"]);
  });
});
