import { describe, expect, it, vi } from "vitest";
import type { Session } from "../../sessions/model/session";
import { dispatchHarnessEventBatches } from "../../../app/model/harnessDispatch";
import type { HookBackend } from "./hookBackend";
import { HookRuntime } from "./hookRuntime";
import type {
  HookCommandRequest,
  HookCommandResult,
  HookDefinition,
  HookSettings,
} from "./types";

const baseSettings: HookSettings = {
  enabled: true,
  trustWorkspaceConfig: true,
  hooks: [],
};

function okResult(overrides: Partial<HookCommandResult> = {}): HookCommandResult {
  return {
    ok: true,
    exitCode: 0,
    stdout: "",
    stderr: "",
    timedOut: false,
    durationMs: 5,
    ...overrides,
  };
}

function makeBackend(options: {
  workspaceConfig?: string | null;
  run?: (request: HookCommandRequest) => HookCommandResult | Promise<HookCommandResult>;
  loadError?: string;
} = {}) {
  const requests: HookCommandRequest[] = [];
  const backend: HookBackend = {
    loadWorkspaceConfig: vi.fn(async () => {
      if (options.loadError) throw new Error(options.loadError);
      return options.workspaceConfig ?? null;
    }),
    saveWorkspaceConfig: vi.fn(async () => undefined),
    run: vi.fn(async (request: HookCommandRequest) => {
      requests.push(request);
      return options.run ? options.run(request) : okResult();
    }),
  };
  return { backend, requests };
}

function makeRuntime(
  backend: HookBackend,
  settings: HookSettings = baseSettings,
  now: () => number = () => 1_000,
) {
  const state = { settings };
  const runtime = new HookRuntime({
    backend,
    now,
    getSettings: () => state.settings,
  });
  return { runtime, state };
}

const workspaceHook: HookDefinition = {
  id: "workspace-start",
  event: "session.start",
  command: "echo workspace",
};
const appHook: HookDefinition = {
  id: "app-start",
  event: "session.start",
  command: "echo app",
};

describe("HookRuntime dispatch", () => {
  it("runs matching hooks in deterministic order with payload and env", async () => {
    const { backend, requests } = makeBackend();
    const { runtime, state } = makeRuntime(backend, {
      ...baseSettings,
      hooks: [
        { id: "first", event: "session.start", command: "echo first" },
        { id: "other", event: "session.end", command: "echo other" },
        { id: "second", event: "session.start", command: "echo second" },
      ],
    });
    const outcome = await runtime.dispatch("session.start", {
      cwd: "/repo",
      sessionId: "s1",
      provider: "claude",
      data: { provider: "claude" },
      targets: ["claude"],
    });
    expect(outcome.blocked).toBe(false);
    expect(outcome.ran.map((record) => record.hookId)).toEqual([
      "first",
      "second",
    ]);
    expect(requests.map((request) => request.command)).toEqual([
      "echo first",
      "echo second",
    ]);
    expect(requests[0].env).toMatchObject({
      VIBEGRID_HOOK_EVENT: "session.start",
      VIBEGRID_HOOK_ID: "first",
      VIBEGRID_HOOK_PROVIDER: "claude",
      VIBEGRID_HOOK_SESSION_ID: "s1",
    });
    expect(JSON.parse(requests[0].stdin)).toMatchObject({
      event: "session.start",
      hookId: "first",
      workspace: "/repo",
      provider: "claude",
      data: { provider: "claude" },
    });
    expect(state.settings.hooks).toHaveLength(3);
  });

  it("does not run hooks while the master switch is off", async () => {
    const { backend, requests } = makeBackend();
    const { runtime } = makeRuntime(backend, {
      ...baseSettings,
      enabled: false,
      hooks: [appHook],
    });
    const outcome = await runtime.dispatch("session.start", { cwd: "/repo" });
    expect(outcome.ran).toEqual([]);
    expect(requests).toEqual([]);
    expect(backend.loadWorkspaceConfig).not.toHaveBeenCalled();
  });

  it("ignores workspace hooks until the workspace file is trusted", async () => {
    const { backend, requests } = makeBackend({
      workspaceConfig: JSON.stringify({
        version: 1,
        hooks: [workspaceHook],
      }),
    });
    const { runtime, state } = makeRuntime(backend, {
      ...baseSettings,
      trustWorkspaceConfig: false,
      hooks: [appHook],
    });
    await runtime.dispatch("session.start", { cwd: "/repo" });
    expect(requests.map((request) => request.command)).toEqual(["echo app"]);
    expect(backend.loadWorkspaceConfig).not.toHaveBeenCalled();

    state.settings = { ...state.settings, trustWorkspaceConfig: true };
    requests.length = 0;
    await runtime.dispatch("session.start", { cwd: "/repo" });
    expect(requests.map((request) => request.command)).toEqual([
      "echo workspace",
      "echo app",
    ]);
  });

  it("caches the workspace config until invalidated", async () => {
    const { backend } = makeBackend({
      workspaceConfig: JSON.stringify({
        version: 1,
        hooks: [workspaceHook],
      }),
    });
    const { runtime } = makeRuntime(backend);
    await runtime.dispatch("session.start", { cwd: "/repo" });
    await runtime.dispatch("session.start", { cwd: "/repo" });
    expect(backend.loadWorkspaceConfig).toHaveBeenCalledTimes(1);
    runtime.invalidateWorkspace("/repo");
    await runtime.dispatch("session.start", { cwd: "/repo" });
    expect(backend.loadWorkspaceConfig).toHaveBeenCalledTimes(2);
  });

  it("records a workspace config error once without blocking", async () => {
    const { backend } = makeBackend({ loadError: "permission denied" });
    const { runtime } = makeRuntime(backend);
    const outcome = await runtime.dispatch("session.start", { cwd: "/repo" });
    expect(outcome.blocked).toBe(false);
    expect(runtime.recentErrors()).toHaveLength(1);
    expect(runtime.recentErrors()[0]).toMatchObject({
      hookId: "(workspace config)",
      status: "failed",
    });
    expect(runtime.recentErrors()[0].message).toContain("permission denied");
    await runtime.dispatch("session.start", { cwd: "/repo" });
    expect(runtime.recentErrors()).toHaveLength(1);
  });
});

describe("HookRuntime failure and gate semantics", () => {
  it("logs failures in observe mode and continues to later hooks", async () => {
    const { backend, requests } = makeBackend({
      run: (request) =>
        request.command === "fail"
          ? okResult({ ok: false, exitCode: 1, stderr: "boom" })
          : okResult(),
    });
    const { runtime } = makeRuntime(backend, {
      ...baseSettings,
      hooks: [
        { id: "fail", event: "turn.after", command: "fail" },
        { id: "after", event: "turn.after", command: "echo after" },
      ],
    });
    const outcome = await runtime.dispatch("turn.after", { cwd: "/repo" });
    expect(outcome.blocked).toBe(false);
    expect(requests).toHaveLength(2);
    expect(outcome.ran.map((record) => record.status)).toEqual([
      "failed",
      "ok",
    ]);
    expect(runtime.recentErrors()[0].message).toBe("boom");
  });

  it("vetoes on exit code 2 in gate mode and stops later hooks", async () => {
    const { backend, requests } = makeBackend({
      run: (request) =>
        request.command === "gate"
          ? okResult({ ok: false, exitCode: 2, stderr: "policy denied" })
          : okResult(),
    });
    const { runtime } = makeRuntime(backend, {
      ...baseSettings,
      hooks: [
        { id: "gate", event: "turn.before", command: "gate", mode: "gate" },
        { id: "later", event: "turn.before", command: "later" },
      ],
    });
    const outcome = await runtime.dispatch(
      "turn.before",
      { cwd: "/repo" },
      { gate: true },
    );
    expect(outcome.blocked).toBe(true);
    expect(outcome.reason).toBe("policy denied");
    expect(requests).toHaveLength(1);
    expect(outcome.ran[0]).toMatchObject({
      hookId: "gate",
      status: "vetoed",
      message: "policy denied",
    });
  });

  it("honors JSON deny decisions and ignores them outside gate mode", async () => {
    const { backend } = makeBackend({
      run: () =>
        okResult({
          stdout: '{"decision":"deny","reason":"needs approval"}',
        }),
    });
    const { runtime } = makeRuntime(backend, {
      ...baseSettings,
      hooks: [
        { id: "gate", event: "turn.before", command: "gate", mode: "gate" },
      ],
    });
    const gated = await runtime.dispatch(
      "turn.before",
      { cwd: "/repo" },
      { gate: true },
    );
    expect(gated.blocked).toBe(true);
    expect(gated.reason).toBe("needs approval");
    const observed = await runtime.dispatch("turn.before", { cwd: "/repo" });
    expect(observed.blocked).toBe(false);
    expect(observed.ran[0].status).toBe("ok");
  });

  it("only blocks timeouts when onFailure is explicitly block", async () => {
    const { backend } = makeBackend({
      run: () =>
        okResult({
          ok: false,
          exitCode: null,
          timedOut: true,
          error: "Hook timed out after 50 ms",
        }),
    });
    const { runtime, state } = makeRuntime(backend, {
      ...baseSettings,
      hooks: [
        {
          id: "gate",
          event: "turn.before",
          command: "slow",
          mode: "gate",
        },
      ],
    });
    const failOpen = await runtime.dispatch(
      "turn.before",
      { cwd: "/repo" },
      { gate: true },
    );
    expect(failOpen.blocked).toBe(false);
    expect(failOpen.ran[0].status).toBe("timeout");

    state.settings = {
      ...state.settings,
      hooks: [
        {
          id: "gate",
          event: "turn.before",
          command: "slow",
          mode: "gate",
          onFailure: "block",
        },
      ],
    };
    const failClosed = await runtime.dispatch(
      "turn.before",
      { cwd: "/repo" },
      { gate: true },
    );
    expect(failClosed.blocked).toBe(true);
    expect(failClosed.ran[0].status).toBe("vetoed");
  });

  it("appends promptSuffix modifications for turn.before only", async () => {
    const { backend, requests } = makeBackend({
      run: () =>
        okResult({
          stdout: '{"decision":"modify","promptSuffix":"\\nRun tests.","reason":"policy"}',
        }),
    });
    const { runtime } = makeRuntime(backend, {
      ...baseSettings,
      hooks: [
        { id: "mod", event: "turn.before", command: "mod", mode: "gate" },
        { id: "mod2", event: "turn.before", command: "mod2", mode: "gate" },
      ],
    });
    const outcome = await runtime.runTurnBefore({
      cwd: "/repo",
      sessionId: "s1",
      provider: "claude",
      prompt: "hello",
    });
    expect(outcome.blocked).toBe(false);
    expect(outcome.promptSuffix).toBe("\nRun tests.\nRun tests.");
    expect(outcome.ran.every((record) => record.status === "modified")).toBe(
      true,
    );
    expect(requests[0].env.VIBEGRID_HOOK_EVENT).toBe("turn.before");
  });

  it("runs turn.after observation hooks with the settled status", async () => {
    const { backend, requests } = makeBackend();
    const { runtime } = makeRuntime(backend, {
      ...baseSettings,
      hooks: [{ id: "after", event: "turn.after", command: "echo after" }],
    });
    const outcome = await runtime.runTurnAfter({
      cwd: "/repo",
      sessionId: "s1",
      provider: "codex",
      status: "completed",
      text: "done",
    });
    expect(outcome.blocked).toBe(false);
    expect(JSON.parse(requests[0].stdin).data).toMatchObject({
      status: "completed",
      text: "done",
    });
  });

  it("keeps only the newest records and clears errors on request", async () => {
    const { backend } = makeBackend({
      run: () => okResult({ ok: false, exitCode: 1, stderr: "bad" }),
    });
    const runtime = new HookRuntime({
      backend,
      now: () => 1_000,
      getSettings: () => ({
        ...baseSettings,
        hooks: [{ id: "h", event: "turn.after", command: "x" }],
      }),
      maxRecords: 2,
    });
    await runtime.dispatch("turn.after", { cwd: "/repo" });
    await runtime.dispatch("turn.after", { cwd: "/repo" });
    await runtime.dispatch("turn.after", { cwd: "/repo" });
    expect(runtime.getSnapshot()).toHaveLength(2);
    expect(runtime.recentErrors()).toHaveLength(2);
    runtime.clearRecords();
    expect(runtime.getSnapshot()).toEqual([]);
  });
});

describe("HookRuntime shared HarnessEvent seam", () => {
  const session = (id: string, harness: string): Session =>
    ({
      id,
      harness,
      cwd: "/repo",
      blocks: [],
    }) as unknown as Session;

  function dispatchThroughSeam(
    runtime: HookRuntime,
    sessions: Session[],
    batches: Map<string, import("../../../integrations/harness/core/types").HarnessEvent[]>,
  ) {
    dispatchHarnessEventBatches(batches, {
      readSessions: () => sessions,
      updateSessions: (update) => update(sessions),
      isForeground: () => true,
      applyHarnessEvents: (current) => current,
      foldTurnLifecycle: (current) => current,
      noteStreamApplied: () => undefined,
      syncDockBadge: () => undefined,
      observeHarnessEvents: (current, events) =>
        runtime.observeHarnessEvents(current, events),
    });
  }

  it("fires session.start, tool.request, and session.end for two providers", async () => {
    const { backend, requests } = makeBackend();
    const { runtime } = makeRuntime(backend, {
      ...baseSettings,
      hooks: [
        {
          id: "lifecycle",
          event: "session.start",
          command: "echo start",
        },
        {
          id: "tools",
          event: "tool.request",
          command: "echo tool",
          matcher: "Edit|Bash",
        },
        {
          id: "end",
          event: "session.end",
          command: "echo end",
        },
      ],
    });
    const claude = session("claude-session", "claude");
    const codex = session("codex-session", "codex");
    dispatchThroughSeam(
      runtime,
      [claude, codex],
      new Map([
        [
          claude.id,
          [
            { type: "session.started" },
            {
              type: "tool.started",
              callId: "c1",
              title: "Edit file",
              kind: "edit",
            },
            { type: "session.ended", code: 0 },
          ],
        ],
        [
          codex.id,
          [
            { type: "session.started" },
            {
              type: "tool.started",
              callId: "c2",
              title: "Run tests",
              kind: "Bash",
            },
            { type: "session.ended", code: 0 },
          ],
        ],
      ]),
    );
    await runtime.flush();
    const summary = requests.map((request) => [
      request.env.VIBEGRID_HOOK_EVENT,
      request.env.VIBEGRID_HOOK_PROVIDER,
      request.env.VIBEGRID_HOOK_SESSION_ID,
    ]);
    expect(summary).toEqual([
      ["session.start", "claude", "claude-session"],
      ["tool.request", "claude", "claude-session"],
      ["session.end", "claude", "claude-session"],
      ["session.start", "codex", "codex-session"],
      ["tool.request", "codex", "codex-session"],
      ["session.end", "codex", "codex-session"],
    ]);
    expect(runtime.recentErrors()).toEqual([]);
  });

  it("denies a pending approval when a gate hook vetoes tool.request", async () => {
    const { backend, requests } = makeBackend({
      run: () =>
        okResult({
          ok: false,
          exitCode: 2,
          stderr: "writes are frozen",
        }),
    });
    const { runtime } = makeRuntime(backend, {
      ...baseSettings,
      hooks: [
        {
          id: "freeze-writes",
          event: "tool.request",
          command: "check",
          matcher: "edit|write",
          mode: "gate",
        },
      ],
    });
    const denyApproval = vi.fn();
    const status = vi.fn();
    runtime.setHandlers({ denyApproval, status });
    const claude = session("s1", "claude");
    dispatchThroughSeam(
      runtime,
      [claude],
      new Map([
        [
          claude.id,
          [
            {
              type: "approval.requested",
              requestId: 7,
              title: "Write file",
              kind: "edit",
            },
          ],
        ],
      ]),
    );
    await runtime.flush();
    expect(requests).toHaveLength(1);
    expect(JSON.parse(requests[0].stdin).data).toMatchObject({
      phase: "approval",
      requestId: 7,
      provider: "claude",
    });
    expect(denyApproval).toHaveBeenCalledWith("s1", 7, "writes are frozen");
    expect(status).toHaveBeenCalledWith(
      "s1",
      "Workspace hook vetoed Write file: writes are frozen",
    );
    expect(runtime.recentErrors()[0]).toMatchObject({
      status: "vetoed",
      hookId: "freeze-writes",
    });
  });

  it("does not deny an approval when the matcher misses", async () => {
    const { backend, requests } = makeBackend();
    const { runtime } = makeRuntime(backend, {
      ...baseSettings,
      hooks: [
        {
          id: "edit-only",
          event: "tool.request",
          command: "echo edit",
          matcher: "edit",
          mode: "gate",
        },
      ],
    });
    const denyApproval = vi.fn();
    runtime.setHandlers({ denyApproval });
    const codex = session("s2", "codex");
    dispatchThroughSeam(
      runtime,
      [codex],
      new Map([
        [
          codex.id,
          [
            {
              type: "approval.requested",
              requestId: 9,
              title: "Run shell",
              kind: "bash",
            },
          ],
        ],
      ]),
    );
    await runtime.flush();
    expect(requests).toEqual([]);
    expect(denyApproval).not.toHaveBeenCalled();
  });
});
