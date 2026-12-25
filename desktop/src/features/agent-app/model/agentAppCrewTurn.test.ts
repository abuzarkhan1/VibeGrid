// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { newSession, type Session } from "../../sessions/model/session";
import type { QuickLaunch } from "../../quick-composer/model/quickComposer";
import {
  handleAgentApp,
  type AgentAppHost,
} from "./agentApp";
import {
  createCrewAgentBridge,
  type CrewTurnHostBridge,
  type TeammateTurnAuthority,
} from "../../teammates/model/crewAgentBridge";
import {
  clearTurnAuthorityForTests,
  recordTurnAuthority,
} from "../../teammates/model/turnAuthority";
import {
  createInitialTeammatesState,
  updateTeammatesState,
} from "../../teammates/model/teammatesStore";
import type {
  TeammateDelegation,
  TeammateProfile,
  TeammateTask,
} from "../../teammates/model/types";

vi.mock("../../../integrations/harness/core/availability", () => ({
  isHarnessAvailable: (id: string) => id === "codex",
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));
vi.mock("../../../integrations/harness", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../integrations/harness")>();
  return {
    ...actual,
    pickTextHarness: vi.fn(() => "codex"),
    canRunHarnessTextPrompt: vi.fn(() => true),
    runHarnessTextPrompt: vi.fn(),
  };
});

function profile(id: string, sessionId: string, name: string): TeammateProfile {
  return {
    id,
    kind: id === "lead" ? "main" : "specialist",
    name,
    role: "Build",
    mascot: { shape: "circle", color: "#1a80fa" },
    scope: { projects: ["/repo"], paths: [] },
    chatModelSelection: { harness: "codex", model: "codex:test" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: false,
    sessionId,
    status: "idle",
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    instructions: "",
    memory: "",
    rules: [],
  };
}

function delegation(): TeammateDelegation {
  return {
    delegationId: "del-1",
    requestId: "req-del-1",
    rootId: "del-1",
    depth: 1,
    chain: ["lead"],
    fromTeammateId: "lead",
    fromSessionId: "s-lead",
    toTeammateId: "back",
    toSessionId: "s-back",
    messageId: "m-del-1",
    brief: "Build the API",
    sourceMessages: [],
    humanRooted: true,
    state: "working",
    taskIds: [],
    startedAt: 10,
    createdAt: 10,
    updatedAt: 10,
  };
}

function authority(overrides: Partial<TeammateTurnAuthority> = {}): TeammateTurnAuthority {
  return {
    sessionId: "s-lead",
    turnId: "turn-1",
    prompt: "Delegate this",
    humanRooted: true,
    startedAt: 100,
    depth: 0,
    chain: [],
    userMessageId: "u-1",
    sourceMessageId: "u-1",
    isReportTurn: false,
    ...overrides,
  };
}

function hostFixture(bridge: CrewTurnHostBridge) {
  const source = { ...newSession("codex", "/repo", "codex:test"), id: "s-lead" };
  const target = { ...newSession("codex", "/repo", "codex:test"), id: "s-back" };
  const host: AgentAppHost = {
    crewTurn: bridge,
    start: vi.fn(async () => {}),
    sessions: vi.fn(async () => [{ id: "s-back", title: "Backend", harness: "codex", model: "codex:test", busy: false, hasDraft: false, archived: false }]),
    session: vi.fn(async (id) => (id === target.id ? target : id === source.id ? source : null)),
    send: vi.fn(async () => ({ alreadySubmitted: false })),
    draft: vi.fn(async () => ({ alreadySaved: false, draft: true })),
    stop: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    worktrees: vi.fn(async () => ({ worktrees: [], defaultRoot: "/repo-wt" })),
    createWorktree: vi.fn(),
    notes: vi.fn(async () => []),
    note: vi.fn(async () => null),
    saveNote: vi.fn(),
    isMono: () => false,
  };
  return { source, host };
}

describe("agentApp Crew turn routing", () => {
  it("refuses cross-chat sessions.send from non-humanRooted Crew turns and never calls host.send", async () => {
    const bridge: CrewTurnHostBridge = {
      isCrewSession: (id) => id === "s-lead",
      authority: () => authority({ humanRooted: false, isReportTurn: true }),
      delegateToSession: vi.fn(async () => ({ delegationId: "d-x", state: "working" })),
    };
    const { source, host } = hostFixture(bridge);
    await expect(
      handleAgentApp(
        source,
        "req-send-1",
        "sessions.send",
        { sessionId: "s-back", prompt: "Go do X", notifyOnComplete: false },
        host,
      ),
    ).rejects.toThrow(/Refused: cross-chat messages/);
    expect(host.send).not.toHaveBeenCalled();
    expect(bridge.delegateToSession).not.toHaveBeenCalled();
  });

  it("routes humanRooted Crew sessions.send to another mate through delegation without host.send", async () => {
    const delegate = vi.fn(async () => ({ delegationId: "del-99", state: "working" }));
    const bridge: CrewTurnHostBridge = {
      isCrewSession: (id) => id === "s-lead" || id === "s-back",
      authority: () => authority({ humanRooted: true }),
      delegateToSession: delegate,
    };
    const { source, host } = hostFixture(bridge);
    const result = await handleAgentApp(
      source,
      "req-send-2",
      "sessions.send",
      { sessionId: "s-back", prompt: "Please review auth", notifyOnComplete: false },
      host,
    );
    expect(result).toMatchObject({
      sessionId: "s-back",
      submitted: true,
      delegationId: "del-99",
      state: "working",
    });
    expect(delegate).toHaveBeenCalledWith(
      expect.objectContaining({ targetSessionId: "s-back", prompt: "Please review auth" }),
    );
    expect(host.send).not.toHaveBeenCalled();
  });

  it("refuses humanRooted Crew sessions.send when controlWithoutAsking is disabled", async () => {
    const bridge: CrewTurnHostBridge = {
      isCrewSession: (id) => id === "s-lead",
      authority: () => authority({ humanRooted: true }),
      delegateToSession: vi.fn(async () => null),
    };
    const { source, host } = hostFixture(bridge);
    let saved = true;
    updateTeammatesState((state) => {
      saved = state.settings.controlWithoutAsking;
      return {
        ...state,
        settings: { ...state.settings, controlWithoutAsking: false },
      };
    });
    try {
      await expect(
        handleAgentApp(
          source,
          "req-send-guard",
          "sessions.send",
          { sessionId: "s-back", prompt: "Plain message", notifyOnComplete: false },
          host,
        ),
      ).rejects.toThrow(/Control chats without asking is turned off/);
      expect(host.send).not.toHaveBeenCalled();
      expect(bridge.delegateToSession).not.toHaveBeenCalled();
    } finally {
      updateTeammatesState((state) => ({
        ...state,
        settings: { ...state.settings, controlWithoutAsking: saved },
      }));
    }
  });

  it("falls back to host.send for humanRooted Crew sessions.send to a non-Crew target", async () => {
    const bridge: CrewTurnHostBridge = {
      isCrewSession: (id) => id === "s-lead",
      authority: () => authority({ humanRooted: true }),
      delegateToSession: vi.fn(async () => null),
    };
    const { source, host } = hostFixture(bridge);
    const result = await handleAgentApp(
      source,
      "req-send-3",
      "sessions.send",
      { sessionId: "s-back", prompt: "Plain message", notifyOnComplete: false },
      host,
    );
    expect(result).toMatchObject({ sessionId: "s-back", submitted: true });
    expect(host.send).toHaveBeenCalledTimes(1);
  });

  it("routes Crew sessions.start to startWorkerTask (including report turns) and blocks non-task fallback on report turns", async () => {
    const startWorkerTask = vi.fn(async () => ({
      taskId: "task-7",
      workerSessionId: "w-7",
      queued: false,
    }));
    const bridge: CrewTurnHostBridge = {
      isCrewSession: (id) => id === "s-lead",
      authority: () => authority({ humanRooted: false, isReportTurn: true, sourceMessageId: "u-1" }),
      startWorkerTask,
    };
    const { source, host } = hostFixture(bridge);
    const result = await handleAgentApp(
      source,
      "req-start-1",
      "sessions.start",
      { prompt: "Follow-up fix", notifyOnComplete: false },
      host,
    );
    expect(result).toMatchObject({
      id: "w-7",
      taskId: "task-7",
      queued: false,
      submitted: true,
    });
    expect(startWorkerTask).toHaveBeenCalledTimes(1);
    expect(host.start).not.toHaveBeenCalled();

    startWorkerTask.mockResolvedValueOnce(null);
    await expect(
      handleAgentApp(
        source,
        "req-start-2",
        "sessions.start",
        { prompt: "Draft or plain session", draft: true, notifyOnComplete: false },
        host,
      ),
    ).rejects.toThrow(/Refused: starting non-task sessions/);
    expect(host.start).not.toHaveBeenCalled();
  });
});

describe("createCrewAgentBridge", () => {
  beforeEach(() => {
    clearTurnAuthorityForTests();
  });

  function bridgeFixture() {
    const mates = [profile("lead", "s-lead", "Lead"), profile("back", "s-back", "Backend")];
    const deleg = delegation();
    const tasks: TeammateTask[] = [];
    const state = {
      ...createInitialTeammatesState(),
      profiles: mates,
      tasks,
      delegations: [deleg],
    };
    const source: Session = { ...newSession("codex", "/repo"), id: "s-lead" };
    recordTurnAuthority(authority());
    const createDelegationFn = vi.fn(async (input: { brief: string }) => ({
      delegationId: "del-new",
      state: "working",
      brief: input.brief,
    }));
    const createTaskFn = vi.fn(async (input: Record<string, unknown>) => {
      const task: TeammateTask = {
        taskId: `task-${tasks.length + 1}`,
        teammateId: String(input.teammateId),
        targetProjectCwd: String(input.targetProjectCwd),
        title: String(input.title),
        brief: String(input.brief),
        state: "queued",
        stoppedByUser: false,
        revision: 1,
        createdAt: 100 + tasks.length,
        updatedAt: 100 + tasks.length,
        ...(typeof input.sourceMessageId === "string" ? { sourceMessageId: input.sourceMessageId } : {}),
        ...(input.selfStep !== undefined ? { progress: { selfStep: input.selfStep as boolean } } : {}),
      };
      tasks.push(task);
      return task;
    });
    const bridge = createCrewAgentBridge({
      getState: () => state,
      getSession: (id) => (id === source.id ? source : undefined),
      createDelegationFn: createDelegationFn as never,
      createTaskFn: createTaskFn as never,
      notifySweep: vi.fn(),
    });
    return { bridge, source, createDelegationFn, createTaskFn, tasks, state };
  }

  it("recognizes mate coordinator and worker sessions and maps delegation payloads", async () => {
    const { bridge, source, createDelegationFn } = bridgeFixture();
    expect(bridge.isCrewSession("s-lead")).toBe(true);
    expect(bridge.isCrewSession("s-back")).toBe(true);
    expect(bridge.isCrewSession("unknown")).toBe(false);
    expect(bridge.authority("s-lead").humanRooted).toBe(true);

    const result = await bridge.delegateToSession!({
      source,
      targetSessionId: "s-back",
      prompt: "  Implement endpoint  ",
      requestId: "req-1",
      authority: authority({ turnId: "turn-42" }),
    });
    expect(result).toEqual({ delegationId: "del-new", state: "working" });
    expect(createDelegationFn).toHaveBeenCalledWith(
      expect.objectContaining({
        fromTeammateId: "lead",
        fromSessionId: "s-lead",
        fromTurnId: "turn-42",
        toTeammateId: "back",
        brief: "Implement endpoint",
        humanRooted: true,
      }),
    );
  });

  it("links worker tasks to active incoming delegations and enforces 2 self-steps per originating request", async () => {
    const backSource: Session = { ...newSession("codex", "/repo"), id: "s-back" };
    const { bridge, tasks, createTaskFn } = bridgeFixture();
    const launch: QuickLaunch = {
      prompt: "## Fix flaky test\nMake CI green",
      cwd: "/repo",
      worktreeCwd: "/wt/existing",
      harness: "codex",
      model: "codex:test",
    } as QuickLaunch;

    const first = await bridge.startWorkerTask!({
      source: backSource,
      launch,
      requestId: "r1",
      authority: authority({
        sessionId: "s-back",
        humanRooted: false,
        isReportTurn: true,
        sourceMessageId: "u-root",
      }),
    });
    expect(first?.taskId).toBe("task-1");
    expect(first?.delegationId).toBe("del-1");
    expect(createTaskFn).toHaveBeenCalledWith(
      expect.objectContaining({
        teammateId: "back",
        title: "Fix flaky test",
        brief: launch.prompt,
        worktreeCwd: "/wt/existing",
        sourceMessageId: "u-root",
        delegationId: "del-1",
        selfStep: true,
      }),
    );

    await bridge.startWorkerTask!({
      source: backSource,
      launch,
      requestId: "r2",
      authority: authority({
        sessionId: "s-back",
        humanRooted: false,
        isReportTurn: true,
        sourceMessageId: "u-root",
      }),
    });
    await expect(
      bridge.startWorkerTask!({
        source: backSource,
        launch,
        requestId: "r3",
        authority: authority({
          sessionId: "s-back",
          humanRooted: false,
          isReportTurn: true,
          sourceMessageId: "u-root",
        }),
      }),
    ).rejects.toThrow(/Self-step limit reached/);
    expect(tasks).toHaveLength(2);

    const humanTurn = await bridge.startWorkerTask!({
      source: backSource,
      launch,
      requestId: "r4",
      authority: authority({
        sessionId: "s-back",
        humanRooted: true,
        isReportTurn: false,
        sourceMessageId: "u-root",
      }),
    });
    expect(humanTurn?.taskId).toBe("task-3");
    expect(createTaskFn).toHaveBeenLastCalledWith(
      expect.objectContaining({ selfStep: false }),
    );
  });
});
