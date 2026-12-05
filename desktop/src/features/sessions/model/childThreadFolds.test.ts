// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  CHILD_THREAD_FOLDS_CAP,
  loadCollapsedChildParentIds,
  pruneChildThreadFolds,
  saveCollapsedChildParentIds,
  toggleChildThreadFold,
} from "./childThreadFolds";

beforeEach(() => localStorage.clear());

describe("child thread folds", () => {
  it("starts empty and remembers a fold across a reload", () => {
    expect(loadCollapsedChildParentIds().size).toBe(0);
    saveCollapsedChildParentIds(new Set(["parent-1", "parent-2"]));
    // A fresh read is what a restart does.
    expect([...loadCollapsedChildParentIds()]).toEqual(["parent-1", "parent-2"]);
  });

  it("folds an open parent and unfolds a folded one", () => {
    const folded = toggleChildThreadFold(new Set<string>(), "parent-1");
    expect(folded.has("parent-1")).toBe(true);
    const unfolded = toggleChildThreadFold(folded, "parent-1");
    expect(unfolded.has("parent-1")).toBe(false);
    // The input set is never mutated: React state replaces it.
    expect(folded.has("parent-1")).toBe(true);
  });

  it("keeps a bounded list so an old install cannot grow forever", () => {
    const ids = new Set(
      Array.from({ length: CHILD_THREAD_FOLDS_CAP + 25 }, (_, index) => `p-${index}`),
    );
    const saved = saveCollapsedChildParentIds(ids);
    expect(saved).toHaveLength(CHILD_THREAD_FOLDS_CAP);
    expect(saved).toContain(`p-${CHILD_THREAD_FOLDS_CAP + 24}`);
    expect(loadCollapsedChildParentIds().size).toBe(CHILD_THREAD_FOLDS_CAP);
  });

  it("forgets a fold whose parent is gone", () => {
    const current = new Set(["a", "b"]);
    expect(pruneChildThreadFolds(current, ["a", "b"])).toBe(current);
    expect([...pruneChildThreadFolds(current, ["a"])]).toEqual(["a"]);
  });

  it("ignores a stored value that is not a fold list", () => {
    localStorage.setItem("vibegrid.collapsedChildThreads.v1", '{"nope":1}');
    expect(loadCollapsedChildParentIds().size).toBe(0);
    localStorage.setItem("vibegrid.collapsedChildThreads.v1", "not json");
    expect(loadCollapsedChildParentIds().size).toBe(0);
  });
});
