// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  isProjectRailExpanded,
  loadProjectRailExpanded,
  pruneProjectRailExpanded,
  saveProjectRailExpanded,
  subscribeProjectRailExpanded,
} from "./projectRailExpanded";

beforeEach(() => localStorage.clear());

describe("isProjectRailExpanded", () => {
  it("defaults to expanded only for the active project", () => {
    expect(isProjectRailExpanded({}, "/a", "/a")).toBe(true);
    expect(isProjectRailExpanded({}, "/b", "/a")).toBe(false);
  });
  it("lets an explicit false win over the active default", () => {
    expect(isProjectRailExpanded({ "/a": false }, "/a", "/a")).toBe(false);
  });
  it("lets an explicit true win for an inactive project", () => {
    expect(isProjectRailExpanded({ "/b": true }, "/b", "/a")).toBe(true);
  });
});

describe("storage", () => {
  it("round-trips explicit false", () => {
    saveProjectRailExpanded({ "/a": false, "/b": true });
    expect(loadProjectRailExpanded()).toEqual({ "/a": false, "/b": true });
  });
  it("ignores malformed values", () => {
    localStorage.setItem("vibegrid.projectRailExpanded", "[[1]]");
    expect(loadProjectRailExpanded()).toEqual({});
    localStorage.setItem(
      "vibegrid.projectRailExpanded",
      JSON.stringify({ "/a": "yes", "/b": true }),
    );
    expect(loadProjectRailExpanded()).toEqual({ "/b": true });
  });
  it("notifies subscribers", () => {
    const listener = vi.fn();
    const off = subscribeProjectRailExpanded(listener);
    saveProjectRailExpanded({ "/a": true });
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });
});

describe("pruneProjectRailExpanded", () => {
  it("drops paths that are no longer projects", () => {
    expect(
      pruneProjectRailExpanded({ "/a": true, "/gone": false }, ["/a", "/b"]),
    ).toEqual({ "/a": true });
  });
});
