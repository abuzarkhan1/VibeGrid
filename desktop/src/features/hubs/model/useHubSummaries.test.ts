// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pathKey } from "../../../shared/lib/paths";
import type { OrchestrationRun } from "../../orchestration/model/orchestration";
import {
  saveProjectGroupAssignments,
  saveProjectGroups,
  type ProjectGroup,
} from "../../projects/model/projectGroups";
import type { RecentProject } from "../../projects/model/recents";
import { signalSessionGoal } from "../../sessions/model/sessionGoalStore";
import type { SessionGoal } from "../../sessions/model/sessionGoal";
import type { Session } from "../../sessions/model/session";
import type { Worktree, Worktrees } from "../../source-control/model/worktrees";
import { useHubSummaries, type HubSummary } from "./useHubSummaries";

const native = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));
vi.mock("../../../integrations/harness", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../integrations/harness")>();
  return {
    ...actual,
    pickTextHarness: vi.fn(() => "codex"),
    canRunHarnessTextPrompt: vi.fn(() => true),
    runHarnessTextPrompt: vi.fn(async () => '{"verified":true,"reason":"ok"}'),
  };
});

type Props = Parameters<typeof useHubSummaries>[0];

let container: HTMLDivElement;
let root: Root;
let summaries: HubSummary[];

function Harness(props: Props) {
  summaries = useHubSummaries(props);
  return null;
}

function group(id: string): ProjectGroup {
  return { id, name: id.toUpperCase(), collapsed: false };
}

function session(
  id: string,
  cwd: string,
  overrides: Partial<Session> = {},
): Session {
  return {
    id,
    cwd,
    harness: "claude",
    model: "sonnet",
    modelSettings: {},
    runtimeMode: "supervised",
    title: id,
    blocks: [],
    ...overrides,
  };
}

function goal(sessionId: string, overrides: Partial<SessionGoal> = {}): SessionGoal {
  return {
    sessionId,
    goal: `Goal for ${sessionId}`,
    startedAt: 1_000,
    pausedAt: null,
    updatedAt: 2_000,
    ...overrides,
  };
}

function worktree(path: string, overrides: Partial<Worktree> = {}): Worktree {
  return {
    path,
    branch: path.split("/").pop() ?? "main",
    head: "abc123",
    isMain: true,
    locked: false,
    prunable: false,
    missing: false,
    dirty: false,
    unpushed: 0,
    sessionIds: [],
    ...overrides,
  };
}

function worktrees(...trees: Worktree[]): Worktrees {
  return { worktrees: trees, defaultRoot: trees[0]?.path ?? "" };
}

function orchestration(leadId: string): OrchestrationRun {
  return {
    version: 2,
    leadId,
    cwd: "/work/alpha",
    status: "active",
    allowedHarnesses: ["codex"],
    maxWorkers: 1,
    cli: "codex",
    tasks: [
      {
        id: "task-1",
        sessionId: "worker-1",
        title: "Verify",
        harness: "codex",
        model: "gpt-5",
        prompt: "Verify",
        files: ["."],
        scopes: ["."],
        dependsOn: [],
        status: "running",
        accepted: true,
        result: "",
        delivered: false,
      },
    ],
    continuations: 0,
    requests: {},
  };
}

function props(overrides: Partial<Props> = {}): Props {
  return {
    recents: [],
    currentCwd: "",
    sessions: [],
    monoSessionIds: new Set(),
    orchestrationRuns: [],
    enabled: true,
    ...overrides,
  };
}

async function render(next: Props) {
  await act(async () => {
    root.render(createElement(Harness, next));
  });
}

async function flush() {
  await act(async () => {
    for (let index = 0; index < 50; index += 1) await Promise.resolve();
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  summaries = [];
  native.invoke.mockReset().mockImplementation(async (command: string) => {
    if (command === "session_goal_get") return null;
    if (command === "git_worktrees") return worktrees();
    throw new Error(`Unexpected command: ${command}`);
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("projects local rail sessions, excludes Mono, and loads goals and worktrees", async () => {
  saveProjectGroups([group("delivery")]);
  saveProjectGroupAssignments({
    [pathKey("/work/alpha")]: "delivery",
    [pathKey("/work/current")]: "delivery",
    [pathKey("remote://host/work/remote")]: "delivery",
  });
  const alphaGoal = goal("projection-alpha");
  const currentGoal = goal("projection-current", { pausedAt: 3_000, updatedAt: 3_000 });
  native.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
    if (command === "session_goal_get") {
      return args?.sessionId === alphaGoal.sessionId
        ? alphaGoal
        : args?.sessionId === currentGoal.sessionId
          ? currentGoal
          : null;
    }
    if (command === "git_worktrees") {
      const cwd = String(args?.cwd);
      return worktrees(worktree(cwd));
    }
    throw new Error(`Unexpected command: ${command}`);
  });

  await render(
    props({
      recents: [
        { path: "/work/alpha", openedAt: 1 },
        { path: "remote://host/work/remote", openedAt: 2 },
        { path: "/work/unassigned", openedAt: 3 },
      ],
      currentCwd: "/work/current",
      sessions: [
        session("projection-alpha", "/work/alpha"),
        session("projection-current", "/work/current"),
        session("projection-mono", "/work/alpha"),
        session("projection-remote", "remote://host/work/remote"),
        session("projection-unassigned", "/work/unassigned"),
      ],
      monoSessionIds: new Set(["projection-mono"]),
      orchestrationRuns: [orchestration("projection-alpha")],
    }),
  );
  await flush();

  expect(summaries).toHaveLength(1);
  expect(summaries[0].projects.map((project) => project.path)).toEqual([
    "/work/alpha",
    "/work/current",
  ]);
  expect(summaries[0].sessions.map((row) => row.id)).toEqual([
    "projection-alpha",
    "projection-current",
  ]);
  expect(summaries[0].goals.map((row) => [row.sessionId, row.state])).toEqual([
    ["projection-current", "paused"],
    ["projection-alpha", "active"],
  ]);
  expect(summaries[0].worktrees).toMatchObject({ available: true, total: 2 });
  expect(summaries[0].orchestration[0]).toMatchObject({
    leadId: "projection-alpha",
    status: "active",
    tasks: [{ sessionId: "worker-1", status: "running" }],
  });
  expect(
    native.invoke.mock.calls
      .filter(([command]) => command === "session_goal_get")
      .map(([, args]) => args?.sessionId)
      .sort(),
  ).toEqual(["projection-alpha", "projection-current"]);
  expect(
    native.invoke.mock.calls
      .filter(([command]) => command === "git_worktrees")
      .map(([, args]) => args?.cwd)
      .sort(),
  ).toEqual(["/work/alpha", "/work/current"]);
});

it("refreshes Hub membership when project groups or assignments change", async () => {
  saveProjectGroups([group("alpha")]);
  saveProjectGroupAssignments({ [pathKey("/work/a")]: "alpha" });
  const current = props({
    recents: [{ path: "/work/a", openedAt: 1 }],
    sessions: [session("membership-session", "/work/a")],
  });
  await render(current);
  await flush();
  expect(summaries[0].id).toBe("alpha");

  await act(async () => {
    saveProjectGroups([group("beta")]);
    saveProjectGroupAssignments({ [pathKey("/work/a")]: "beta" });
  });
  await flush();

  expect(summaries.map((summary) => summary.id)).toEqual(["beta"]);
  expect(summaries[0].sessions.map((row) => row.id)).toEqual([
    "membership-session",
  ]);
});

it("updates a Hub goal when the persisted goal store publishes a signal", async () => {
  saveProjectGroups([group("delivery")]);
  saveProjectGroupAssignments({ [pathKey("/work/a")]: "delivery" });
  const initial = goal("signal-session");
  const achieved = goal("signal-session", {
    outcome: "achieved",
    outcomeAt: 4_000,
    updatedAt: 4_000,
  });
  native.invoke.mockImplementation(async (command: string) => {
    if (command === "session_goal_get") return initial;
    if (command === "session_goal_signal") return achieved;
    if (command === "git_worktrees") return worktrees();
    throw new Error(`Unexpected command: ${command}`);
  });

  await render(
    props({
      recents: [{ path: "/work/a", openedAt: 1 }],
      sessions: [session("signal-session", "/work/a")],
    }),
  );
  await flush();
  expect(summaries[0].goals[0].state).toBe("active");

  await act(async () => {
    await signalSessionGoal("signal-session", "achieved");
  });
  await flush();

  expect(summaries[0].goals[0].state).toBe("achieved");
  expect(summaries[0].goalCounts).toEqual({
    active: 0,
    paused: 0,
    achieved: 1,
    blocked: 0,
  });
});

it("bounds worktree aggregation to twenty projects and four concurrent reads", async () => {
  saveProjectGroups([group("delivery")]);
  const recents: RecentProject[] = Array.from({ length: 25 }, (_, index) => ({
    path: `/work/project-${index}`,
    openedAt: index,
  }));
  saveProjectGroupAssignments(
    Object.fromEntries(recents.map((project) => [pathKey(project.path), "delivery"])),
  );
  let active = 0;
  let maximumActive = 0;
  native.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
    if (command !== "git_worktrees") throw new Error(`Unexpected command: ${command}`);
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    try {
      await Promise.resolve();
      return worktrees(worktree(String(args?.cwd)));
    } finally {
      active -= 1;
    }
  });

  await render(props({ recents }));
  await flush();

  const calls = native.invoke.mock.calls.filter(([command]) => command === "git_worktrees");
  expect(calls).toHaveLength(20);
  expect(maximumActive).toBe(4);
  expect(summaries[0].projects).toHaveLength(20);
  expect(summaries[0].worktrees).toMatchObject({ available: true, total: 20 });
});

it("ignores a stale worktree aggregation after the rail project set changes", async () => {
  saveProjectGroups([group("delivery")]);
  saveProjectGroupAssignments({
    [pathKey("/work/shared")]: "delivery",
    [pathKey("/work/old")]: "delivery",
    [pathKey("/work/new")]: "delivery",
  });
  const stale = deferred<Worktrees>();
  let sharedReads = 0;
  native.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
    if (command !== "git_worktrees") throw new Error(`Unexpected command: ${command}`);
    const cwd = String(args?.cwd);
    if (cwd === "/work/shared") {
      sharedReads += 1;
      if (sharedReads === 1) return stale.promise;
      return worktrees(worktree(cwd));
    }
    return worktrees(worktree(cwd));
  });

  await render(
    props({
      recents: [
        { path: "/work/shared", openedAt: 2 },
        { path: "/work/old", openedAt: 1 },
      ],
    }),
  );
  await flush();
  await render(
    props({
      recents: [
        { path: "/work/shared", openedAt: 2 },
        { path: "/work/new", openedAt: 3 },
      ],
    }),
  );
  await flush();
  expect(summaries[0].worktrees).toMatchObject({ available: true, total: 2, healthy: 2 });

  await act(async () => {
    stale.resolve(worktrees(worktree("/work/shared", { dirty: true })));
  });
  await flush();

  expect(summaries[0].worktrees).toMatchObject({ total: 2, healthy: 2, dirty: 0 });
});

it("does not read goals or worktrees while Hubs are closed", async () => {
  saveProjectGroups([group("delivery")]);
  saveProjectGroupAssignments({ [pathKey("/work/a")]: "delivery" });
  const current = props({
    recents: [{ path: "/work/a", openedAt: 1 }],
    sessions: [session("disabled-session", "/work/a")],
    enabled: false,
  });

  await render(current);
  await flush();
  expect(native.invoke).not.toHaveBeenCalled();

  await render({ ...current, enabled: true });
  await flush();
  expect(native.invoke).toHaveBeenCalledWith("session_goal_get", {
    sessionId: "disabled-session",
  });
  expect(native.invoke).toHaveBeenCalledWith("git_worktrees", { cwd: "/work/a" });
});

it("refreshes relative activity only while Hubs are open", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(180_000);
  saveProjectGroups([group("delivery")]);
  saveProjectGroupAssignments({ [pathKey("/work/a")]: "delivery" });
  const current = props({
    recents: [{ path: "/work/a", openedAt: 1 }],
    sessions: [session("clock-session", "/work/a", { turnStateAt: 1_000 })],
  });

  await render(current);
  await flush();
  expect(summaries[0].lastActivityLabel).toBe("2m");

  await act(async () => {
    vi.advanceTimersByTime(60_000);
  });
  expect(summaries[0].lastActivityLabel).toBe("3m");

  await render({ ...current, enabled: false });
  await act(async () => {
    vi.advanceTimersByTime(60_000);
  });
  await render({ ...current, enabled: true });
  expect(summaries[0].lastActivityLabel).toBe("4m");
});
