// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  activeDockTerminalId,
  addDockTerminal,
  closeDockTerminal,
  DOCK_TERMINALS_KEY,
  emptyDockTerminals,
  loadDockTerminals,
  saveDockTerminals,
  selectDockTerminal,
} from "./dockTerminal";

beforeEach(() => {
  localStorage.clear();
});

describe("dock terminal stack", () => {
  it("starts empty for a project that never opened the terminal pane", () => {
    expect(loadDockTerminals("/work/app")).toEqual(emptyDockTerminals());
  });

  it("adds a terminal and makes it active", () => {
    const state = addDockTerminal(emptyDockTerminals(), "/work/app");
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0].cwd).toBe("/work/app");
    expect(state.tabs[0].title).toBe("app");
    expect(state.activeId).toBe(state.tabs[0].id);
  });

  it("uniquifies ids and titles for repeated terminals in one folder", () => {
    let state = addDockTerminal(emptyDockTerminals(), "/work/app");
    state = addDockTerminal(state, "/work/app");
    state = addDockTerminal(state, "/work/app");
    const ids = state.tabs.map((tab) => tab.id);
    expect(new Set(ids).size).toBe(3);
    expect(state.tabs.map((tab) => tab.title)).toEqual(["app", "app 2", "app 3"]);
  });

  it("selects an existing tab and ignores an unknown id", () => {
    let state = addDockTerminal(emptyDockTerminals(), "/work/app");
    state = addDockTerminal(state, "/work/app");
    const first = state.tabs[0].id;
    expect(activeDockTerminalId(selectDockTerminal(state, first))).toBe(first);
    expect(selectDockTerminal(state, "nope")).toBe(state);
  });

  it("closes the active tab onto its neighbour and stops at empty", () => {
    let state = addDockTerminal(emptyDockTerminals(), "/work/app");
    state = addDockTerminal(state, "/work/app");
    state = addDockTerminal(state, "/work/app");
    const [first, second, third] = state.tabs.map((tab) => tab.id);
    state = closeDockTerminal(state, third);
    expect(activeDockTerminalId(state)).toBe(second);
    state = closeDockTerminal(state, second);
    expect(activeDockTerminalId(state)).toBe(first);
    state = closeDockTerminal(state, first);
    expect(state).toEqual(emptyDockTerminals());
  });

  it("keeps the active tab when a background tab closes", () => {
    let state = addDockTerminal(emptyDockTerminals(), "/work/app");
    state = addDockTerminal(state, "/work/app");
    const [first, second] = state.tabs.map((tab) => tab.id);
    state = selectDockTerminal(state, second);
    state = closeDockTerminal(state, first);
    expect(activeDockTerminalId(state)).toBe(second);
  });

  it("restores each project's stack and active tab independently", () => {
    let a = addDockTerminal(emptyDockTerminals(), "/work/a");
    a = addDockTerminal(a, "/work/a");
    const b = addDockTerminal(emptyDockTerminals(), "/work/b");
    saveDockTerminals("/work/a", a);
    saveDockTerminals("/work/b", b);
    expect(loadDockTerminals("/work/a")).toEqual(a);
    expect(loadDockTerminals("/work/b")).toEqual(b);
    expect(loadDockTerminals("/work/c")).toEqual(emptyDockTerminals());
  });

  it("drops corrupt storage instead of crashing the pane", () => {
    localStorage.setItem(DOCK_TERMINALS_KEY, "{not json");
    expect(loadDockTerminals("/work/app")).toEqual(emptyDockTerminals());
    localStorage.setItem(
      DOCK_TERMINALS_KEY,
      JSON.stringify({ "/work/app": { tabs: [{ id: 1 }], activeId: "x" } }),
    );
    expect(loadDockTerminals("/work/app")).toEqual(emptyDockTerminals());
  });
});
