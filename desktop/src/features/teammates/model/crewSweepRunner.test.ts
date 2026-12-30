// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { newSession, type Session } from "../../sessions/model/session";
import {
  createCrewSweepRunner,
  eligibleStartingTasks,
  resolveMaxParallel,
  type CrewRunnerSubmitOptions,
} from "./crewSweepRunner";
import { createInitialTeammatesState } from "./teammatesStore";
import type { TeammateProfile, TeammateTask } from "./types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  isTauri: () => false,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

const T0 = 3_000_000;

function profile(overrides: Partial<TeammateProfile> = {}): TeammateProfile {
  return {
    id: "tm-1",
    kind: "specialist",
    name: "Backend",
    role: "API",
    mascot: { shape: "square", color: "#1a80fa" },
    scope: { projects: ["/repo"], paths: [] },
    chatModelSelection: { harness: "claude", model: "claude:chat" },
    taskModelSelection: { harness: "codex", model: "codex:task-pro" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: true,
    sessionId: "s-mate",
    status: "idle",
    revision: 1,
    createdAt: T0,
    updatedAt: T0,
    instructions: "",
    memory: "",
    rules: [],
    ...overrides,
  };
}

function startingTask(index: number, overrides: Partial<TeammateTask> = {}): TeammateTask {
  return {
    taskId: `task-${String(index).padStart(2, "0")}`,
    teammateId: "tm-1",
    targetProjectCwd: "/repo",
    title: `Feature ${index}`,
    state: "starting",
    stoppedByUser: false,
    sourceMessageId: "u-req",
    progress: {},
    revision: 1,
    createdAt: T0 + index,
    updatedAt: T0 + index,
    ...overrides,
  };
}

function harness(
  initialTasks: TeammateTask[],
  options: {
    profiles?: TeammateProfile[];
    maxParallelTasks?: number;
    submitResult?: boolean;
  } = {},
) {
  let store = {
    ...createInitialTeammatesState(),
    loaded: true,
    profiles: options.profiles ?? [profile()],
    tasks: initialTasks,
    settings: {
      recapMode: "request" as const,
      controlWithoutAsking: true,
      mergeProofEnabled: false,
      maxParallelTasks: options.maxParallelTasks ?? 8,
      floatingTrayEnabled: true,
    },
  };
  const sessions = new Map<string, Session>();
  const submits: Array<{ sessionId: string; prompt: string; options?: CrewRunnerSubmitOptions }> = [];
  const settledHandlers: Array<(outcome: { status: string; text?: string }) => void> = [];
  const ensureWorkerSession = vi.fn(async (task: TeammateTask, mate: TeammateProfile) => {
    const selection = mate.taskModelSelection?.model
      ? mate.taskModelSelection
      : mate.chatModelSelection;
    const session: Session = {
      ...newSession(selection.harness, `/wt/${task.taskId}`),
      id: task.workerSessionId ?? `worker-${task.taskId}`,
      cwd: `/wt/${task.taskId}`,
      harness: selection.harness,
      model: selection.model,
    };
    sessions.set(session.id, session);
    return session;
  });
  const upsertTask = vi.fn(async (task: TeammateTask) => {
    store = {
      ...store,
      tasks: store.tasks.some((t) => t.taskId === task.taskId)
        ? store.tasks.map((t) => (t.taskId === task.taskId ? task : t))
        : [...store.tasks, task],
    };
    return task;
  });
  const submit = vi.fn(
    (sessionId: string, prompt: string, opts?: CrewRunnerSubmitOptions) => {
      submits.push({ sessionId, prompt, ...(opts ? { options: opts } : {}) });
      if (opts?.onSettled) settledHandlers.push(opts.onSettled);
      return options.submitResult ?? true;
    },
  );
  const appendAssistantMessage = vi.fn(async () => undefined);
  const runner = createCrewSweepRunner({
    getState: () => store,
    getSession: (id) => sessions.get(id),
    ensureSession: vi.fn(async (mate) => ({
      ...newSession("claude", "/repo"),
      id: mate.sessionId,
    })),
    ensureWorkerSession,
    submit,
    upsertTask,
    upsertDelegation: vi.fn(async (d) => d),
    appendAssistantMessage,
  });
  return {
    runner,
    ensureWorkerSession,
    submit,
    appendAssistantMessage,
    submits,
    settledHandlers,
    sessions,
    getTasks: () => store.tasks,
    setTasks: (tasks: TeammateTask[]) => {
      store = { ...store, tasks };
    },
  };
}

describe("crewSweepRunner", () => {
  it("resolves maxParallel bounds and filters starting eligibility", () => {
    expect(resolveMaxParallel(undefined)).toBe(8);
    expect(resolveMaxParallel(0)).toBe(8);
    expect(resolveMaxParallel(3)).toBe(3);
    expect(resolveMaxParallel(50)).toBe(12);
    const tasks = [
      startingTask(2),
      startingTask(1),
      startingTask(3, { progress: { startedAt: T0 + 5 } }),
      startingTask(4, { stoppedByUser: true }),
    ];
    expect(eligibleStartingTasks(tasks, [profile()]).map((t) => t.taskId)).toEqual([
      "task-01",
      "task-02",
    ]);
    expect(
      eligibleStartingTasks(tasks, [profile({ status: "paused" })]),
    ).toHaveLength(0);
  });

  it("M5-Verify: runs 10 parallel tasks capped at 8 in distinct isolated worktrees and promotes FIFO as slots free", async () => {
    const h = harness(Array.from({ length: 10 }, (_, i) => startingTask(i + 1)));
    await h.runner.tick();

    expect(h.submit).toHaveBeenCalledTimes(8);
    const cwds = new Set(
      h.submits.map((s) => h.sessions.get(s.sessionId)?.cwd),
    );
    expect(cwds.size).toBe(8);
    expect([...cwds]).toEqual(
      expect.arrayContaining([
        "/wt/task-01",
        "/wt/task-02",
        "/wt/task-03",
        "/wt/task-04",
        "/wt/task-05",
        "/wt/task-06",
        "/wt/task-07",
        "/wt/task-08",
      ]),
    );
    for (const call of h.submits) {
      const session = h.sessions.get(call.sessionId)!;
      expect(session.harness).toBe("codex");
      expect(session.model).toBe("codex:task-pro");
      expect(call.options?.coldCacheBypass).toBe(true);
      expect(call.prompt).toContain("Do not push to a remote");
    }

    const tasksAfter = h.getTasks();
    expect(tasksAfter.filter((t) => t.state === "working")).toHaveLength(8);
    const requeued = tasksAfter.filter((t) => t.state === "queued");
    expect(requeued.map((t) => t.taskId)).toEqual(["task-09", "task-10"]);
    for (const t of requeued) {
      expect(t.queueReason).toBe("waiting-slot");
      expect(t.queueReasonCode).toBe("concurrency-cap");
      expect(t.progress?.startedAt).toBeUndefined();
    }

    const finished = h.getTasks().find((t) => t.taskId === "task-03")!;
    expect(finished.state).toBe("working");
    h.settledHandlers[2]?.({ status: "completed", text: "Feature 3 shipped locally" });
    await vi.waitFor(() => {
      expect(h.getTasks().find((t) => t.taskId === "task-03")?.state).toBe("completed");
    });
    const completed = h.getTasks().find((t) => t.taskId === "task-03")!;
    expect(completed.resultSummary).toBe("Feature 3 shipped locally");
    expect(completed.progress?.endedAt).toBeTypeOf("number");

    h.setTasks(
      h.getTasks().map((t) =>
        t.taskId === "task-09" ? { ...t, state: "starting", queueReason: undefined } : t,
      ),
    );
    await h.runner.tick();
    expect(h.submit).toHaveBeenCalledTimes(9);
    expect(h.sessions.get(h.submits[8]!.sessionId)?.cwd).toBe("/wt/task-09");
    expect(h.getTasks().find((t) => t.taskId === "task-09")?.state).toBe("working");
    expect(h.getTasks().find((t) => t.taskId === "task-10")?.state).toBe("queued");
  });

  it("respects custom maxParallelTasks and busy worker slots", async () => {
    const busyTasks = [
      startingTask(90, { state: "working", progress: { startedAt: T0 } }),
      startingTask(91, { state: "waiting", progress: { startedAt: T0 } }),
    ];
    const h = harness(
      [...busyTasks, startingTask(1), startingTask(2), startingTask(3)],
      { maxParallelTasks: 3 },
    );
    await h.runner.tick();
    expect(h.submit).toHaveBeenCalledTimes(1);
    expect(h.sessions.get(h.submits[0]!.sessionId)?.cwd).toBe("/wt/task-01");
  });

  it("rolls a task back to queued when submit returns false or provisioning fails", async () => {
    const h = harness([startingTask(1), startingTask(2)], { submitResult: false });
    h.ensureWorkerSession.mockImplementation(async (t: TeammateTask) => {
      if (t.taskId === "task-02") throw new Error("worktree failed");
      return {
        ...newSession("codex", "/wt/task-01"),
        id: "worker-1",
      };
    });
    await h.runner.tick();
    const tasks = h.getTasks();
    expect(tasks.every((t) => t.state === "queued")).toBe(true);
    expect(tasks.every((t) => t.progress?.startedAt === undefined)).toBe(true);
    expect(tasks.find((t) => t.taskId === "task-01")?.queueReasonCode).toBe("teammate-busy");
    expect(tasks.find((t) => t.taskId === "task-02")?.queueReasonCode).toBe("worktree-lock");
  });

  it("allows a fresh start after pausing during worker setup", async () => {
    const task = startingTask(1);
    const h = harness([task]);
    h.ensureWorkerSession.mockImplementationOnce(async () => {
      h.setTasks([{ ...task, state: "idle", stoppedByUser: true }]);
      return newSession("claude", "/repo");
    });
    await h.runner.tick();
    expect(h.submit).not.toHaveBeenCalled();
    h.setTasks([task]);
    await h.runner.tick();
    expect(h.submit).toHaveBeenCalledTimes(1);
  });

  it("ignores late cancellation from a previous attempt after resume", async () => {
    const task = startingTask(1);
    const h = harness([task]);
    await h.runner.tick();
    h.setTasks([task]);
    h.settledHandlers[0]!({ status: "cancelled" });
    expect(h.getTasks()[0]?.state).toBe("starting");
    await h.runner.tick();
    h.settledHandlers[0]!({ status: "cancelled" });
    expect(h.getTasks()[0]?.state).toBe("working");
    h.settledHandlers[1]!({ status: "completed", text: "Done" });
    expect(h.getTasks()[0]?.state).toBe("completed");
  });

  it("keeps a stop made while worker setup fails", async () => {
    const task = startingTask(1);
    const h = harness([task]);
    h.ensureWorkerSession.mockImplementationOnce(async () => {
      h.setTasks([{ ...task, state: "cancelled", stoppedByUser: true }]);
      throw new Error("Interrupted");
    });
    await h.runner.tick();
    expect(h.getTasks()[0]?.state).toBe("cancelled");
  });

  it("auto-pauses and holds dispatch when daily budget cap is exceeded, and records usage when settled", async () => {
    const pausedIds: string[] = [];
    const recorded: Array<{ teammateId: string; outcome: string }> = [];
    let taskState: TeammateTask = startingTask(1);
    const profiles = [profile()];
    const sessions = new Map<string, Session>();
    let settledCb: ((o: { status: string; text?: string }) => void) | undefined;

    const blockedRunner = createCrewSweepRunner({
      getState: () =>
        ({
          profiles,
          tasks: [taskState],
          delegations: [],
          settings: {
            recapMode: "request",
            controlWithoutAsking: true,
            mergeProofEnabled: false,
            maxParallelTasks: 4,
            floatingTrayEnabled: true,
          },
        }) as ReturnType<typeof getTeammatesState>,
      getSession: (id) => sessions.get(id),
      ensureSession: async () => newSession("codex", "/repo"),
      ensureWorkerSession: async (t) => {
        const s = { ...newSession("codex", "/wt"), id: `w-${t.taskId}` };
        sessions.set(s.id, s);
        return s;
      },
      submit: (_sid, _p, opts) => {
        settledCb = opts?.onSettled;
        return true;
      },
      upsertTask: async (next) => {
        taskState = next;
      },
      upsertDelegation: async () => undefined,
      appendAssistantMessage: async () => undefined,
      checkBudget: async () => ({ blocked: true, reason: "Cap reached" }),
      onPauseForBudget: async (id) => {
        pausedIds.push(id);
      },
      recordUsage: async (entry) => {
        recorded.push({ teammateId: entry.teammateId, outcome: entry.outcome });
      },
    });

    await blockedRunner.tick();
    expect(pausedIds).toEqual(["tm-1"]);
    expect(taskState.state).toBe("queued");
    expect(taskState.queueReason).toBe("resume-teammate");
    expect(taskState.queueReasonCode).toBe("rate-limit");

    taskState = startingTask(3);
    const submit = vi.fn(() => true);
    const refusedRunner = createCrewSweepRunner({
      getState: () =>
        ({
          profiles,
          tasks: [taskState],
          delegations: [],
          settings: { recapMode: "request", maxParallelTasks: 4 },
        }) as unknown as ReturnType<typeof getTeammatesState>,
      getSession: (id) => sessions.get(id),
      ensureSession: async () => newSession("codex", "/repo"),
      ensureWorkerSession: async () => ({ ...newSession("pi", "/wt"), id: "w-refused" }),
      submit,
      upsertTask: async (next) => {
        taskState = next;
      },
      upsertDelegation: async () => undefined,
      appendAssistantMessage: async () => undefined,
      refuseSession: async () => "pi cannot enforce the guardrails.",
    });
    await refusedRunner.tick();
    expect(submit).not.toHaveBeenCalled();
    expect(taskState.state).toBe("failed");
    expect(taskState.progress?.attention).toBe("pi cannot enforce the guardrails.");

    taskState = startingTask(2);
    const okRunner = createCrewSweepRunner({
      getState: () =>
        ({
          profiles,
          tasks: [taskState],
          delegations: [],
          settings: {
            recapMode: "request",
            controlWithoutAsking: true,
            mergeProofEnabled: false,
            maxParallelTasks: 4,
            floatingTrayEnabled: true,
          },
        }) as ReturnType<typeof getTeammatesState>,
      getSession: (id) => sessions.get(id),
      ensureSession: async () => newSession("codex", "/repo"),
      ensureWorkerSession: async (t) => {
        const s = { ...newSession("codex", "/wt"), id: `w-${t.taskId}` };
        sessions.set(s.id, s);
        return s;
      },
      submit: (_sid, _p, opts) => {
        settledCb = opts?.onSettled;
        return true;
      },
      upsertTask: async (next) => {
        taskState = next;
      },
      upsertDelegation: async () => undefined,
      appendAssistantMessage: async () => undefined,
      checkBudget: async () => ({ blocked: false }),
      recordUsage: async (entry) => {
        recorded.push({ teammateId: entry.teammateId, outcome: entry.outcome });
      },
    });
    await okRunner.tick();
    settledCb?.({ status: "completed", text: "Done!" });
    await vi.waitFor(() => {
      expect(recorded).toEqual([{ teammateId: "tm-1", outcome: "completed" }]);
    });
  });
});
