// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import {
  COMPARE_REFS_KEY,
  loadCompareRef,
  normalizeCompareRef,
  setCompareRef,
  subscribeCompareRefs,
} from "./compareRefs";

beforeEach(() => {
  localStorage.clear();
});

it("normalizes typed references and refuses input git would read as a flag", () => {
  expect(normalizeCompareRef("  main ")).toBe("main");
  expect(normalizeCompareRef("HEAD~2")).toBe("HEAD~2");
  expect(normalizeCompareRef("origin/release-1.2")).toBe("origin/release-1.2");
  expect(normalizeCompareRef("")).toBeNull();
  expect(normalizeCompareRef("   ")).toBeNull();
  expect(normalizeCompareRef(null)).toBeNull();
  expect(normalizeCompareRef("--output=/tmp/x")).toBeNull();
  expect(normalizeCompareRef("a".repeat(300))).toBeNull();
});

it("keeps one reference per project", () => {
  setCompareRef("/repo", "main");
  setCompareRef("/other", "release");

  expect(loadCompareRef("/repo")).toBe("main");
  expect(loadCompareRef("/other")).toBe("release");
  expect(JSON.parse(localStorage.getItem(COMPARE_REFS_KEY) ?? "{}")).toEqual({
    "/repo": "main",
    "/other": "release",
  });
});

it("clearing a project returns it to the working tree", () => {
  setCompareRef("/repo", "main");
  setCompareRef("/repo", null);

  expect(loadCompareRef("/repo")).toBeNull();
  expect(loadCompareRef("/never-set")).toBeNull();
});

it("ignores saved values it cannot read", () => {
  localStorage.setItem(COMPARE_REFS_KEY, "not json");
  expect(loadCompareRef("/repo")).toBeNull();

  localStorage.setItem(
    COMPARE_REFS_KEY,
    JSON.stringify({ "/blank": "  ", "/flag": "--stat", "/number": 4 }),
  );
  expect(loadCompareRef("/blank")).toBeNull();
  expect(loadCompareRef("/flag")).toBeNull();
  expect(loadCompareRef("/number")).toBeNull();
});

it("notifies subscribers when a reference changes", () => {
  const listener = vi.fn();
  const unsubscribe = subscribeCompareRefs(listener);

  setCompareRef("/repo", "main");
  expect(listener).toHaveBeenCalledTimes(1);

  unsubscribe();
  setCompareRef("/repo", null);
  expect(listener).toHaveBeenCalledTimes(1);
});
