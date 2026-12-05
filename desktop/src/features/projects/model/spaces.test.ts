// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  VOID_SPACE_KEY,
  emptySpacesUi,
  lastProject,
  lastThread,
  loadSpacesUi,
  orderedSpaceIds,
  reconcileSpaces,
  rememberProject,
  rememberThread,
  resolveActiveSpaceId,
  saveSpacesUi,
  spaceKey,
} from "./spaces";

beforeEach(() => localStorage.clear());

describe("spaces", () => {
  it("maps the unfiled default to the void sentinel", () => {
    expect(spaceKey(null)).toBe(VOID_SPACE_KEY);
    expect(spaceKey(undefined)).toBe(VOID_SPACE_KEY);
    expect(spaceKey("s1")).toBe("s1");
  });

  it("resolves a deleted active space to void and keeps a live one", () => {
    const known = ["a", "b"];
    expect(resolveActiveSpaceId("a", known)).toBe("a");
    expect(resolveActiveSpaceId("gone", known)).toBeNull();
    expect(resolveActiveSpaceId(null, known)).toBeNull();
  });

  it("orders the active space first, then void, then the rest", () => {
    const known = ["a", "b", "c"];
    expect(orderedSpaceIds(known, "b")).toEqual(["b", null, "a", "c"]);
    expect(orderedSpaceIds(known, null)).toEqual([null, "a", "b", "c"]);
  });

  it("keeps thread and project memory mutually exclusive per space", () => {
    let ui = emptySpacesUi();
    ui = rememberThread(ui, "a", "t7");
    expect(lastThread(ui, "a")).toBe("t7");
    expect(lastProject(ui, "a")).toBeNull();
    ui = rememberProject(ui, "a", "/p");
    expect(lastProject(ui, "a")).toBe("/p");
    expect(lastThread(ui, "a")).toBeNull();
    // A different space keeps its own memory untouched.
    ui = rememberThread(ui, "b", "t9");
    expect(lastThread(ui, "b")).toBe("t9");
    expect(lastProject(ui, "a")).toBe("/p");
    // The unfiled default space has its own slot too.
    ui = rememberProject(ui, null, "/void");
    expect(lastProject(ui, null)).toBe("/void");
  });

  it("reconcile drops a deleted active space and prunes moved memory", () => {
    let ui = { ...emptySpacesUi(), activeSpaceId: "a" };
    ui = rememberProject(ui, "a", "/p");
    ui = rememberThread(ui, "b", "t7");
    const projectSpace: Record<string, string> = { "/p": "a", "/q": "b" };
    const threadProject: Record<string, string> = { t7: "/q" };
    // Both spaces exist and each project still belongs to its remembered space.
    ui = reconcileSpaces(ui, ["a", "b"], projectSpace, threadProject);
    expect(ui.activeSpaceId).toBe("a");
    expect(lastProject(ui, "a")).toBe("/p");
    expect(lastThread(ui, "b")).toBe("t7");
    // Delete "a" and move /p into "b": active falls back to void and the stale
    // project memory is pruned; "b"'s thread memory still matches.
    projectSpace["/p"] = "b";
    ui = reconcileSpaces(ui, ["b"], projectSpace, threadProject);
    expect(ui.activeSpaceId).toBeNull();
    expect(lastProject(ui, "a")).toBeNull();
    expect(lastThread(ui, "b")).toBe("t7");
  });

  it("reconcile keeps memory that still matches its space", () => {
    let ui = emptySpacesUi();
    ui = rememberProject(ui, null, "/unfiled");
    ui = rememberProject(ui, "a", "/assigned");
    // /unfiled is absent from the assignments, so it stays in the void slot.
    ui = reconcileSpaces(ui, ["a"], { "/assigned": "a" }, {});
    expect(lastProject(ui, null)).toBe("/unfiled");
    expect(lastProject(ui, "a")).toBe("/assigned");
  });

  it("round-trips through storage and falls back to empty when malformed", () => {
    const ui = rememberThread(
      { ...emptySpacesUi(), activeSpaceId: "a" },
      "a",
      "t3",
    );
    saveSpacesUi(ui);
    expect(loadSpacesUi()).toEqual(ui);
    localStorage.setItem("vibegrid.spacesUi", "not json");
    expect(loadSpacesUi()).toEqual(emptySpacesUi());
  });

  it("loads an empty selection when nothing is stored", () => {
    expect(loadSpacesUi()).toEqual({
      activeSpaceId: null,
      lastThreadIdBySpace: {},
      lastProjectIdBySpace: {},
    });
  });
});