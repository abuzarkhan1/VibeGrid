// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PROJECT_ACTION_MAX_COUNT,
  canRunProjectActions,
  deleteProjectAction,
  loadProjectActions,
  normalizeProjectActionName,
  projectActionTerminalInput,
  subscribeProjectActions,
  upsertProjectAction,
  validateProjectAction,
  type ProjectAction,
} from "./projectActions";

const CWD = "/tmp/demo";

function action(overrides: Partial<ProjectAction> = {}): ProjectAction {
  return {
    id: "a1",
    name: "Dev server",
    command: "npm run dev",
    icon: "play",
    ...overrides,
  };
}

describe("projectActions", () => {
  beforeEach(() => {
    window.localStorage.clear();
    // Drop the module snapshot cache so each test reads fresh storage.
    window.dispatchEvent(new Event("vibegrid:project-actions-changed"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("starts empty and persists an upsert per project", () => {
    expect(loadProjectActions(CWD)).toEqual([]);
    upsertProjectAction(CWD, action());
    expect(loadProjectActions(CWD)).toEqual([action()]);
    expect(loadProjectActions("/other")).toEqual([]);
  });

  it("updates an existing action by id and preserves order", () => {
    upsertProjectAction(CWD, action());
    upsertProjectAction(CWD, action({ id: "a2", name: "Tests", icon: "test" }));
    upsertProjectAction(CWD, action({ id: "a1", command: "npm run dev -- --port 5" }));
    const rows = loadProjectActions(CWD);
    expect(rows.map((row) => row.id)).toEqual(["a1", "a2"]);
    expect(rows[0].command).toBe("npm run dev -- --port 5");
  });

  it("deletes one action and drops the project entry when empty", () => {
    upsertProjectAction(CWD, action());
    upsertProjectAction(CWD, action({ id: "a2" }));
    deleteProjectAction(CWD, "a1");
    expect(loadProjectActions(CWD).map((row) => row.id)).toEqual(["a2"]);
    deleteProjectAction(CWD, "a2");
    expect(loadProjectActions(CWD)).toEqual([]);
    expect(window.localStorage.getItem("vibegrid.projectActions.v1")).toBeNull();
  });

  it("caps the saved actions at the project limit", () => {
    for (let i = 0; i < PROJECT_ACTION_MAX_COUNT + 3; i += 1) {
      upsertProjectAction(CWD, action({ id: `a${i}`, name: `Action ${i}` }));
    }
    expect(loadProjectActions(CWD)).toHaveLength(PROJECT_ACTION_MAX_COUNT);
  });

  it("drops malformed persisted rows instead of throwing", () => {
    window.localStorage.setItem(
      "vibegrid.projectActions.v1",
      JSON.stringify({
        [CWD]: [
          action(),
          { id: "bad", name: "", command: "x", icon: "play" },
          "junk",
        ],
      }),
    );
    expect(loadProjectActions(CWD)).toEqual([action()]);
  });

  it("notifies subscribers through the change event", () => {
    const seen: number[] = [];
    const unsubscribe = subscribeProjectActions(() => seen.push(1));
    upsertProjectAction(CWD, action());
    unsubscribe();
    upsertProjectAction(CWD, action({ id: "a2" }));
    expect(seen).toEqual([1]);
  });

  it("validates name, command, and icon", () => {
    expect(validateProjectAction(action())).toBeNull();
    expect(validateProjectAction(action({ name: "   " }))).toBe("name");
    expect(validateProjectAction(action({ command: "  " }))).toBe("command");
    expect(validateProjectAction(action({ icon: "rocket" as never }))).toBe("icon");
  });

  it("normalizes names and renders terminal input with a return", () => {
    expect(normalizeProjectActionName("  npm   run  dev ")).toBe("npm run dev");
    expect(normalizeProjectActionName("x".repeat(150))).toHaveLength(100);
    expect(projectActionTerminalInput("npm run dev")).toBe("npm run dev\r");
  });

  it("allows local absolute directories only", () => {
    expect(canRunProjectActions("/tmp/demo")).toBe(true);
    expect(canRunProjectActions("")).toBe(false);
    expect(canRunProjectActions(null)).toBe(false);
    expect(canRunProjectActions("remote:host")).toBe(false);
  });
});
