// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionGoal } from "./sessionGoal";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../../../integrations/harness", () => ({
  pickTextHarness: vi.fn(() => "codex"),
  canRunHarnessTextPrompt: vi.fn(() => true),
  runHarnessTextPrompt: vi.fn(),
}));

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
  const harness = await import("../../../integrations/harness");
  const model = await import("./sessionGoal");
  const store = await import("./sessionGoalStore");
  vi.mocked(harness.pickTextHarness).mockReturnValue("codex");
  vi.mocked(harness.canRunHarnessTextPrompt).mockReturnValue(true);
  vi.mocked(harness.runHarnessTextPrompt).mockReset();
  return {
    invoke: vi.mocked(core.invoke),
    harness: {
      pickTextHarness: vi.mocked(harness.pickTextHarness),
      canRunHarnessTextPrompt: vi.mocked(harness.canRunHarnessTextPrompt),
      runHarnessTextPrompt: vi.mocked(harness.runHarnessTextPrompt),
    },
    model,
    store,
  };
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
  it("verifies achieved before signaling, publishes it, and resets the continuation budget", async () => {
    const { invoke, harness, model, store } = await boot();
    for (let index = 0; index < model.GOAL_CONTINUATION_BUDGET; index += 1)
      model.noteGoalContinuation("session-1");
    const listener = vi.fn();
    store.subscribeSessionGoals(listener);
    invoke.mockResolvedValueOnce(goal());
    await store.loadSessionGoal("session-1");
    harness.runHarnessTextPrompt.mockResolvedValueOnce(
      '{"verified":true,"reason":"Tests pass","evidence":["npm test"]}',
    );
    const achieved = goal({
      outcome: "achieved",
      blockedTurns: 2,
      outcomeAt: 300,
      updatedAt: 300,
      verificationStatus: "verified",
      verificationNote: "Tests pass",
      verificationEvidence: ["npm test"],
      verifiedAt: 300,
    });
    invoke.mockResolvedValueOnce(achieved);

    await expect(
      store.signalSessionGoal("session-1", "achieved"),
    ).resolves.toEqual(achieved);
    expect(harness.pickTextHarness).toHaveBeenCalled();
    expect(harness.runHarnessTextPrompt).toHaveBeenCalledWith(
      expect.objectContaining({
        harness: "codex",
        intent: "plan",
        timeoutMs: expect.any(Number),
        prompt: expect.stringContaining("Ship the goal bar"),
      }),
    );
    expect(invoke).toHaveBeenCalledWith("session_goal_signal", {
      sessionId: "session-1",
      outcome: "achieved",
      verification: {
        status: "verified",
        note: "Tests pass",
        evidence: ["npm test"],
      },
      expectedGoal: "Ship the goal bar",
      expectedStartedAt: 100,
    });
    expect(store.readSessionGoal("session-1")).toEqual(achieved);
    expect(store.readSessionGoal("session-1")?.verificationStatus).toBe("verified");
    expect(store.readSessionGoal("session-1")?.verificationNote).toBe("Tests pass");
    expect(store.readSessionGoal("session-1")?.verificationEvidence).toEqual([
      "npm test",
    ]);
    expect(store.readSessionGoal("session-1")?.verifiedAt).toBe(300);
    expect(listener).toHaveBeenCalled();
    expect(
      model.goalBudgetExhausted(model.noteGoalContinuation("session-1")),
    ).toBe(false);
  });

  it("publishes verifying state while the verifier runs", async () => {
    const { invoke, harness, store } = await boot();
    invoke.mockResolvedValueOnce(goal());
    await store.loadSessionGoal("session-1");
    let resolvePrompt!: (value: string) => void;
    harness.runHarnessTextPrompt.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolvePrompt = resolve;
        }),
    );
    const rejected = goal({
      outcome: "active",
      verificationStatus: "rejected",
      verificationNote: "Missing tests",
      verificationEvidence: [],
      verifiedAt: null,
    });
    invoke.mockResolvedValueOnce(rejected);

    const pending = store.signalSessionGoal("session-1", "achieved");
    await Promise.resolve();
    await Promise.resolve();
    expect(store.isSessionGoalVerifying("session-1")).toBe(true);
    resolvePrompt('{"verified":false,"reason":"Missing tests"}');
    await expect(pending).resolves.toEqual(rejected);
    expect(store.isSessionGoalVerifying("session-1")).toBe(false);
    expect(invoke).toHaveBeenCalledWith("session_goal_signal", {
      sessionId: "session-1",
      outcome: "achieved",
      verification: { status: "rejected", note: "Missing tests", evidence: [] },
      expectedGoal: "Ship the goal bar",
      expectedStartedAt: 100,
    });
  });

  it("passes bounded conversation and working-tree diff evidence to the verifier", async () => {
    const { invoke, harness, store } = await boot();
    invoke.mockResolvedValueOnce(goal({ goal: "Finish the search work" }));
    await store.loadSessionGoal("session-1");
    invoke.mockImplementation(async (command: string) => {
      if (command === "git_diff_files") {
        return {
          branch: "main",
          files: [
            {
              relative: "src/search.ts",
              status: "modified",
              additions: 4,
              deletions: 1,
            },
          ],
        };
      }
      if (command === "git_file_diff") {
        return {
          relative: "src/search.ts",
          original: "old line\n",
          current: "old line\nnew search line\n",
          binary: false,
          tooLarge: false,
        };
      }
      if (command === "session_goal_signal") {
        return goal({
          outcome: "achieved",
          verificationStatus: "verified",
          verificationNote: "Search done",
          verificationEvidence: ["src/search.ts"],
          verifiedAt: 10,
        });
      }
      throw new Error(`Unexpected command: ${command}`);
    });
    harness.runHarnessTextPrompt.mockResolvedValueOnce(
      '```json\n{"verified":true,"reason":"Search done","evidence":["src/search.ts"]}\n```',
    );

    await store.signalSessionGoal("session-1", "achieved", {
      cwd: "/repo",
      harness: "claude",
      providerAccountId: "account-2",
      conversationSummary: "user: finish search\nassistant: implemented it",
    });

    expect(harness.pickTextHarness).toHaveBeenCalledWith("claude");
    const call = harness.runHarnessTextPrompt.mock.calls[0]![0];
    expect(call.cwd).toBe("/repo");
    expect(call.providerAccountId).toBe("account-2");
    expect(call.intent).toBe("plan");
    expect(call.prompt).toContain("Finish the search work");
    expect(call.prompt).toContain("user: finish search");
    expect(call.prompt).toContain("modified src/search.ts (+4 -1)");
    expect(call.prompt).toContain("+new search line");
    expect(call.prompt).toContain("strict JSON");
    expect(invoke).toHaveBeenCalledWith("git_diff_files", { cwd: "/repo" });
    expect(invoke).toHaveBeenCalledWith("git_file_diff", {
      cwd: "/repo",
      relative: "src/search.ts",
      staged: false,
    });
  });

  it("fails closed when no text runner is available", async () => {
    const { invoke, harness, store } = await boot();
    invoke.mockResolvedValueOnce(goal());
    await store.loadSessionGoal("session-1");
    harness.canRunHarnessTextPrompt.mockReturnValue(false);
    const active = goal({
      outcome: "active",
      verificationStatus: "unverified",
      verificationNote: "No isolated text runner is available to verify goal completion",
      verificationEvidence: [],
      verifiedAt: null,
    });
    invoke.mockResolvedValueOnce(active);

    await expect(
      store.signalSessionGoal("session-1", "achieved"),
    ).resolves.toEqual(active);
    expect(harness.runHarnessTextPrompt).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledWith("session_goal_signal", {
      sessionId: "session-1",
      outcome: "achieved",
      verification: {
        status: "unverified",
        note: "No isolated text runner is available to verify goal completion",
        evidence: [],
      },
      expectedGoal: "Ship the goal bar",
      expectedStartedAt: 100,
    });
  });

  it("fails closed on verifier timeout, abort, and model errors", async () => {
    const cases: Array<{
      name: string;
      run: (harness: Awaited<ReturnType<typeof boot>>["harness"], signal?: AbortSignal) => void;
      note: string;
    }> = [
      {
        name: "timeout",
        run: (harness) =>
          harness.runHarnessTextPrompt.mockRejectedValueOnce(
            new Error("Prompt timed out"),
          ),
        note: "Goal verification timed out",
      },
      {
        name: "abort",
        run: (harness, signal) => {
          harness.runHarnessTextPrompt.mockRejectedValueOnce(
            new Error("By-the-way request cancelled"),
          );
          void signal;
        },
        note: "Goal verification was cancelled",
      },
      {
        name: "model error",
        run: (harness) =>
          harness.runHarnessTextPrompt.mockRejectedValueOnce(
            new Error("model overloaded"),
          ),
        note: "Goal verification failed: model overloaded",
      },
    ];
    for (const [index, entry] of cases.entries()) {
      const sessionId = `session-error-${index}`;
      const { invoke, harness, store } = await boot();
      invoke.mockResolvedValueOnce(goal({ sessionId }));
      await store.loadSessionGoal(sessionId);
      const active = goal({
        sessionId,
        outcome: "active",
        verificationStatus: "error",
        verificationNote: entry.note,
        verificationEvidence: [],
        verifiedAt: null,
      });
      invoke.mockResolvedValueOnce(active);
      entry.run(harness);
      const result = await store.signalSessionGoal(sessionId, "achieved");
      expect(result?.outcome).toBe("active");
      expect(invoke).toHaveBeenCalledWith("session_goal_signal", {
        sessionId,
        outcome: "achieved",
        verification: { status: "error", note: entry.note, evidence: [] },
        expectedGoal: "Ship the goal bar",
        expectedStartedAt: 100,
      });
    }

    const { invoke, harness, store } = await boot();
    invoke.mockResolvedValueOnce(goal({ sessionId: "session-aborted" }));
    await store.loadSessionGoal("session-aborted");
    const controller = new AbortController();
    controller.abort();
    const active = goal({
      sessionId: "session-aborted",
      outcome: "active",
      verificationStatus: "error",
      verificationNote: "Goal verification was cancelled",
      verificationEvidence: [],
      verifiedAt: null,
    });
    invoke.mockResolvedValueOnce(active);
    await store.signalSessionGoal("session-aborted", "achieved", {
      signal: controller.signal,
    });
    expect(harness.runHarnessTextPrompt).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledWith("session_goal_signal", {
      sessionId: "session-aborted",
      outcome: "achieved",
      verification: {
        status: "error",
        note: "Goal verification was cancelled",
        evidence: [],
      },
      expectedGoal: "Ship the goal bar",
      expectedStartedAt: 100,
    });
  });

  it("rejects invalid verifier JSON and never marks achieved", async () => {
    const { invoke, harness, store } = await boot();
    invoke.mockResolvedValueOnce(goal());
    await store.loadSessionGoal("session-1");
    harness.runHarnessTextPrompt.mockResolvedValueOnce("not json at all");
    const active = goal({
      outcome: "active",
      verificationStatus: "rejected",
      verificationNote: "Verifier response was not valid JSON",
      verificationEvidence: [],
      verifiedAt: null,
    });
    invoke.mockResolvedValueOnce(active);
    await store.signalSessionGoal("session-1", "achieved");
    expect(invoke).toHaveBeenCalledWith("session_goal_signal", {
      sessionId: "session-1",
      outcome: "achieved",
      verification: {
        status: "rejected",
        note: "Verifier response was not valid JSON",
        evidence: [],
      },
      expectedGoal: "Ship the goal bar",
      expectedStartedAt: 100,
    });
  });

  it("keeps an already achieved goal idempotent without re-running verification", async () => {
    const { invoke, harness, store } = await boot();
    const achieved = goal({
      outcome: "achieved",
      outcomeAt: 50,
      verificationStatus: "verified",
      verificationNote: "Done",
      verificationEvidence: [],
      verifiedAt: 50,
    });
    invoke.mockResolvedValueOnce(achieved);
    await store.loadSessionGoal("session-1");
    await expect(
      store.signalSessionGoal("session-1", "achieved"),
    ).resolves.toEqual(achieved);
    expect(harness.runHarnessTextPrompt).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledTimes(1);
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
