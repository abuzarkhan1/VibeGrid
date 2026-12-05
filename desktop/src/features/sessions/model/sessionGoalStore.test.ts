// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionGoal } from "./sessionGoal";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

function goal(overrides: Partial<SessionGoal> = {}): SessionGoal {
  return {
    sessionId: "session-1",
    goal: "Ship the goal bar",
    startedAt: 100,
    pausedAt: null,
    updatedAt: 100,
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  window.localStorage.clear();
});

async function boot() {
  const core = await import("@tauri-apps/api/core");
  const model = await import("./sessionGoal");
  const store = await import("./sessionGoalStore");
  return { invoke: vi.mocked(core.invoke), model, store };
}

describe("loading", () => {
  it("dedupes concurrent reads and caches the answer", async () => {
    const { invoke, store } = await boot();
    const loaded = goal();
    invoke.mockResolvedValue(loaded);

    const [first, second] = await Promise.all([
      store.loadSessionGoal("session-1"),
      store.loadSessionGoal("session-1"),
    ]);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("session_goal_get", {
      sessionId: "session-1",
    });
    expect(first).toEqual(loaded);
    expect(second).toEqual(loaded);

    await store.loadSessionGoal("session-1");
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(store.readSessionGoal("session-1")).toEqual(loaded);
  });

  it("does not cache a failed read, so a retry can still find the goal", async () => {
    const { invoke, store } = await boot();
    invoke.mockRejectedValueOnce(new Error("disk is busy"));
    await expect(store.loadSessionGoal("session-1")).resolves.toBeNull();
    // Unknown, not "no goal": the next read must be allowed to retry.
    expect(store.readSessionGoal("session-1")).toBeUndefined();

    invoke.mockResolvedValueOnce(goal());
    await expect(store.loadSessionGoal("session-1")).resolves.toEqual(goal());
    expect(store.readSessionGoal("session-1")).toEqual(goal());
  });

  it("keeps sessions apart", async () => {
    const { invoke, store } = await boot();
    invoke.mockResolvedValueOnce(goal({ sessionId: "session-1", goal: "one" }));
    invoke.mockResolvedValueOnce(goal({ sessionId: "session-2", goal: "two" }));
    await store.loadSessionGoal("session-1");
    await store.loadSessionGoal("session-2");
    expect(store.readSessionGoal("session-1")?.goal).toBe("one");
    expect(store.readSessionGoal("session-2")?.goal).toBe("two");
    expect(store.readSessionGoal("session-3")).toBeUndefined();
  });
});

describe("writes", () => {
  it("saves a goal and wakes subscribers with the new value", async () => {
    const { invoke, store } = await boot();
    const listener = vi.fn();
    store.subscribeSessionGoals(listener);
    const saved = goal();
    invoke.mockResolvedValue(saved);

    await expect(store.saveSessionGoal("session-1", " Ship it ")).resolves.toEqual(
      saved,
    );
    expect(invoke).toHaveBeenCalledWith("session_goal_set", {
      sessionId: "session-1",
      goal: " Ship it ",
    });
    expect(store.readSessionGoal("session-1")).toEqual(saved);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("replaces the cached goal when pausing and resuming", async () => {
    const { invoke, store } = await boot();
    invoke.mockResolvedValueOnce(goal());
    await store.loadSessionGoal("session-1");

    const paused = goal({ pausedAt: 200, updatedAt: 200 });
    invoke.mockResolvedValueOnce(paused);
    await expect(store.setSessionGoalPaused("session-1", true)).resolves.toEqual(
      paused,
    );
    expect(invoke).toHaveBeenCalledWith("session_goal_set_paused", {
      sessionId: "session-1",
      paused: true,
    });
    expect(store.readSessionGoal("session-1")?.pausedAt).toBe(200);

    const resumed = goal({ startedAt: 200, updatedAt: 300 });
    invoke.mockResolvedValueOnce(resumed);
    await store.setSessionGoalPaused("session-1", false);
    expect(store.readSessionGoal("session-1")).toEqual(resumed);
  });

  it("removes a cleared goal and reports a missing one as cleared too", async () => {
    const { invoke, store } = await boot();
    invoke.mockResolvedValueOnce(goal());
    await store.loadSessionGoal("session-1");
    const listener = vi.fn();
    store.subscribeSessionGoals(listener);

    invoke.mockResolvedValueOnce(undefined);
    await store.clearSessionGoal("session-1");
    expect(invoke).toHaveBeenCalledWith("session_goal_clear", {
      sessionId: "session-1",
    });
    expect(store.readSessionGoal("session-1")).toBeNull();
    expect(listener).toHaveBeenCalled();

    invoke.mockResolvedValueOnce(undefined);
    await expect(store.clearSessionGoal("session-1")).resolves.toBeUndefined();
  });
});

describe("signals", () => {
  it("signals achieved over IPC, publishes it, and resets the continuation budget", async () => {
    const { invoke, model, store } = await boot();
    for (let index = 0; index < model.GOAL_CONTINUATION_BUDGET; index += 1)
      model.noteGoalContinuation("session-1");
    const listener = vi.fn();
    store.subscribeSessionGoals(listener);
    const achieved = goal({
      outcome: "achieved",
      blockedTurns: 2,
      outcomeAt: 300,
      updatedAt: 300,
    });
    invoke.mockResolvedValueOnce(achieved);

    await expect(
      store.signalSessionGoal("session-1", "achieved"),
    ).resolves.toEqual(achieved);
    expect(invoke).toHaveBeenCalledWith("session_goal_signal", {
      sessionId: "session-1",
      outcome: "achieved",
    });
    expect(store.readSessionGoal("session-1")).toEqual(achieved);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(
      model.goalBudgetExhausted(model.noteGoalContinuation("session-1")),
    ).toBe(false);
  });

  it("publishes a blocked signal without resetting the continuation budget", async () => {
    const { invoke, model, store } = await boot();
    for (let index = 0; index < model.GOAL_CONTINUATION_BUDGET; index += 1)
      model.noteGoalContinuation("session-1");
    const listener = vi.fn();
    store.subscribeSessionGoals(listener);
    const blocked = goal({
      outcome: "active",
      blockedTurns: 1,
      outcomeAt: 300,
      updatedAt: 300,
    });
    invoke.mockResolvedValueOnce(blocked);

    await expect(
      store.signalSessionGoal("session-1", "blocked"),
    ).resolves.toEqual(blocked);
    expect(invoke).toHaveBeenCalledWith("session_goal_signal", {
      sessionId: "session-1",
      outcome: "blocked",
    });
    expect(store.readSessionGoal("session-1")).toEqual(blocked);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(
      model.goalBudgetExhausted(model.noteGoalContinuation("session-1")),
    ).toBe(true);
  });

  it("publishes a missing goal when a signal has no result", async () => {
    const { invoke, store } = await boot();
    const listener = vi.fn();
    store.subscribeSessionGoals(listener);
    invoke.mockResolvedValueOnce(null);

    await expect(
      store.signalSessionGoal("missing", "blocked"),
    ).resolves.toBeNull();
    expect(store.readSessionGoal("missing")).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
