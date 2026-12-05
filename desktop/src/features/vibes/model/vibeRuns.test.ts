// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const KEY = "vibegrid:mono-runs";
const launch = {
  sessionId: "app-review",
  cwd: "/repo",
  title: "Review the release",
  harness: "codex" as const,
  model: "codex:test",
};

let values: Map<string, string>;

beforeEach(() => {
  vi.resetModules();
  values = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
    clear: () => values.clear(),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

function seed(value: unknown): void {
  values.set(KEY, typeof value === "string" ? value : JSON.stringify(value));
}

function persisted(): { version: number; runs: Record<string, unknown>[] } {
  return JSON.parse(values.get(KEY)!) as {
    version: number;
    runs: Record<string, unknown>[];
  };
}

it("migrates unversioned runs and defaults without touching the Mono roster", async () => {
  const roster = JSON.stringify([
    { id: "mono-a", color: "#fff", projects: [] },
  ]);
  values.set("vibegrid:mono-roster", roster);
  seed({
    runs: [
      {
        id: "old-run",
        monoId: "mono-a",
        sessionId: "old-session",
        running_since: 100,
        launches: [launch],
      },
    ],
  });
  const store = await import("./vibeRuns");

  expect(store.activeVibeRuns()).toEqual([
    {
      id: "old-run",
      monoId: "mono-a",
      sessionId: "old-session",
      startedAt: 100,
      status: "running",
      launches: [launch],
    },
  ]);
  expect(persisted().version).toBe(1);
  store.startVibeRun({ id: "new-run", monoId: "mono-b", startedAt: 200 });
  expect(persisted().version).toBe(1);
  expect(persisted().runs).toHaveLength(2);
  expect(values.get("vibegrid:mono-roster")).toBe(roster);
});

it("makes duplicate starts and repeated metadata updates idempotent", async () => {
  const store = await import("./vibeRuns");
  const first = store.startVibeRun({
    id: "run-1",
    monoId: "mono-a",
    startedAt: 100,
    actor: "actor-a",
    branch: "feature/a",
  });

  expect(
    store.startVibeRun({
      id: "run-1",
      monoId: "mono-b",
      startedAt: 999,
      actor: "actor-b",
      branch: "feature/b",
    }),
  ).toEqual(first);
  expect(store.activeVibeRuns()).toHaveLength(1);

  const updated = store.updateVibeRun("run-1", {
    actor: "actor-c",
    branch: "feature/c",
  });
  const beforeRepeat = values.get(KEY);
  expect(
    store.updateVibeRun("run-1", { actor: "actor-c", branch: "feature/c" }),
  ).toEqual(updated);
  expect(values.get(KEY)).toBe(beforeRepeat);
  expect(store.getVibeRun("run-1")).toMatchObject({
    actor: "actor-c",
    branch: "feature/c",
    startedAt: 100,
  });
});

it("persists launch associations without duplicating retried launches", async () => {
  const store = await import("./vibeRuns");
  store.startVibeRun({ id: "run-1", monoId: "mono-a", startedAt: 100 });
  const second = {
    ...launch,
    sessionId: "app-second",
    title: "Second session",
  };
  store.addVibeRunLaunch("run-1", second);
  store.addVibeRunLaunch("run-1", launch);
  store.addVibeRunLaunch("run-1", second);

  vi.resetModules();
  const reloaded = await import("./vibeRuns");
  expect(reloaded.getVibeRun("run-1")?.launches).toEqual([second, launch]);
});

it("orders active runs oldest first and history newest first with stable ties", async () => {
  const store = await import("./vibeRuns");
  store.startVibeRun({ id: "run-b", monoId: "mono-a", startedAt: 200 });
  store.startVibeRun({ id: "run-a", monoId: "mono-a", startedAt: 200 });
  store.startVibeRun({ id: "run-c", monoId: "mono-a", startedAt: 100 });
  store.startVibeRun({ id: "run-d", monoId: "mono-a", startedAt: 150 });
  expect(store.activeVibeRuns("mono-a").map((run) => run.id)).toEqual([
    "run-c",
    "run-d",
    "run-a",
    "run-b",
  ]);

  store.finishVibeRun("run-d", { status: "finished", finishedAt: 300 });
  store.finishVibeRun("run-b", { status: "failed", finishedAt: 300 });
  store.finishVibeRun("run-a", { status: "stopped", finishedAt: 300 });
  store.finishVibeRun("run-c", { status: "finished", finishedAt: 400 });
  const expected = ["run-c", "run-a", "run-b", "run-d"];

  expect(store.vibeRunHistory("mono-a").map((run) => run.id)).toEqual(expected);
  vi.resetModules();
  const reloaded = await import("./vibeRuns");
  expect(reloaded.activeVibeRuns("mono-a")).toEqual([]);
  expect(reloaded.vibeRunHistory("mono-a").map((run) => run.id)).toEqual(
    expected,
  );
});

it("marks persisted running records interrupted after restart exactly once", async () => {
  const store = await import("./vibeRuns");
  store.startVibeRun({
    id: "run-a",
    monoId: "mono-a",
    sessionId: "session-a",
    startedAt: 100,
    actor: "actor-a",
    branch: "feature/a",
    launches: [launch],
  });
  store.startVibeRun({ id: "run-b", monoId: "mono-a", startedAt: 200 });
  store.finishVibeRun("run-b", { status: "finished", finishedAt: 250 });

  vi.resetModules();
  const restarted = await import("./vibeRuns");
  expect(restarted.reconcileVibeRuns(500)).toMatchObject([
    { id: "run-a", status: "interrupted", finishedAt: 500 },
  ]);
  expect(restarted.activeVibeRuns()).toEqual([]);
  expect(restarted.getVibeRun("run-a")).toMatchObject({
    startedAt: 100,
    actor: "actor-a",
    branch: "feature/a",
    launches: [launch],
  });
  expect(restarted.getVibeRun("run-b")).toMatchObject({
    status: "finished",
    finishedAt: 250,
  });
  const afterReconcile = values.get(KEY);
  expect(restarted.reconcileVibeRuns(600)).toEqual([]);
  expect(values.get(KEY)).toBe(afterReconcile);
});

it("round-trips actor and branch, including later known metadata", async () => {
  const store = await import("./vibeRuns");
  store.startVibeRun({ id: "run-1", monoId: "mono-a", startedAt: 100 });
  store.updateVibeRun("run-1", { actor: "mono-worker", branch: "release/1.0" });

  vi.resetModules();
  const reloaded = await import("./vibeRuns");
  expect(reloaded.getVibeRun("run-1")).toMatchObject({
    actor: "mono-worker",
    branch: "release/1.0",
  });
  const cleared = reloaded.updateVibeRun("run-1", {
    actor: null,
    branch: null,
  });
  expect(cleared).not.toHaveProperty("actor");
  expect(cleared).not.toHaveProperty("branch");
});

it("finishes a run once and ignores missing or repeated finishes", async () => {
  const store = await import("./vibeRuns");
  store.startVibeRun({ id: "run-1", monoId: "mono-a", startedAt: 100 });
  const finished = store.finishVibeRun("run-1", {
    status: "failed",
    finishedAt: 200,
  });
  const afterFinish = values.get(KEY);

  expect(
    store.finishVibeRun("run-1", { status: "stopped", finishedAt: 300 }),
  ).toEqual(finished);
  expect(store.finishVibeRun("missing", { finishedAt: 300 })).toBeUndefined();
  expect(values.get(KEY)).toBe(afterFinish);
  expect(store.vibeRunHistory()).toMatchObject([
    { id: "run-1", status: "failed", finishedAt: 200 },
  ]);
});

it("recovers from corrupt JSON and unsupported schemas without claiming active work", async () => {
  const store = await import("./vibeRuns");
  seed("{not json");
  expect(store.activeVibeRuns()).toEqual([]);
  expect(store.vibeRunHistory()).toEqual([]);
  store.startVibeRun({ id: "run-1", monoId: "mono-a", startedAt: 100 });
  expect(persisted()).toMatchObject({ version: 1 });

  seed({
    version: 99,
    runs: [{ id: "future", monoId: "mono-a", startedAt: 1 }],
  });
  expect(store.activeVibeRuns()).toEqual([]);
  expect(store.vibeRunHistory()).toEqual([]);
});

it("drops malformed records and provider telemetry instead of treating it as a durable launch", async () => {
  seed({
    version: 1,
    runs: [
      null,
      { id: "missing-owner-and-time" },
      {
        id: "run-1",
        monoId: "mono-a",
        startedAt: 100,
        status: "unknown",
        actor: 42,
        branch: "",
        launches: [
          {
            id: "provider-task",
            description: "Provider-owned telemetry",
            startedAt: 100,
            status: "running",
          },
          launch,
          launch,
        ],
      },
    ],
  });
  const store = await import("./vibeRuns");

  expect(store.activeVibeRuns()).toEqual([
    {
      id: "run-1",
      monoId: "mono-a",
      startedAt: 100,
      status: "running",
      launches: [launch],
    },
  ]);
});

it.each([
  ["main", null, true],
  ["main", undefined, true],
  ["main", { projectCwd: "/repo" }, false],
  ["workspace-1", null, false],
  ["workspace-1", { projectCwd: "/repo" }, false],
] as const)(
  "reconciles window %s with transfer %j only when it is the primary boot",
  async (windowLabel, windowTransfer, expected) => {
    const store = await import("./vibeRuns");

    expect(
      store.shouldReconcileVibeRuns(windowLabel, windowTransfer),
    ).toBe(expected);
  },
);

it("keeps conversation turns out of habit claims while exposing them to lifecycle callers", async () => {
  const store = await import("./vibeRuns");
  const conversation = store.startVibeRun({
    id: "turn-1",
    kind: "conversation",
    monoId: "mono-a",
    sessionId: "mono-session",
    startedAt: 100,
    actor: "Skull",
    branch: "feature/a",
  });

  expect(store.activeVibeRuns()).toEqual([]);
  expect(
    store.activeVibeRuns("mono-a", { includeConversations: true }),
  ).toEqual([conversation]);

  vi.resetModules();
  const reloaded = await import("./vibeRuns");
  const habits = await import("./vibeHabits");
  habits.setHabitRunning("habit-a", 200);

  expect(habits.isHabitRun("mono-session")).toBe(false);
  expect(habits.habitRunVibe("mono-session")).toBeUndefined();
  expect(reloaded.getVibeRun("turn-1")).toEqual(conversation);
  expect(reloaded.activeVibeRuns()).toMatchObject([
    { habitId: "habit-a", startedAt: 200, status: "running" },
  ]);
});
