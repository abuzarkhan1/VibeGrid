import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HarnessEvent, SendTurnInput } from "../core/types";
import { TurnNotReadyError } from "../core/types";
import { modelsFor, resetHarnessModelOverlays } from "../../../features/sessions/model/models";

const mock = vi.hoisted(() => {
  const listeners = new Map<string, (line: string) => void>();
  const exits = new Map<string, (code: number | null) => void>();
  return {
    listeners,
    exits,
    sent: [] as { thread: string; id?: number; method?: string; params?: Record<string, unknown>; result?: unknown }[],
    spawn: vi.fn(async () => undefined),
    kill: vi.fn(async (id: string) => {
      listeners.delete(id);
      exits.delete(id);
    }),
    fail: new Set<string>(),
    silent: new Set<string>(),
    autoPrompt: false,
    busy: false,
    setupModes: null as unknown[] | null,
    promptStop: "end_turn",
    blockWrites: false,
    resolveGates: null as Array<() => void> | null,
    setupConfigOptions: null as unknown[] | null,
    setConfigResult: null as unknown,
    steerError: null as string | null,
    sessionNewError: null as string | null,
    loadReturnsEmpty: false,
    loadConfigNotification: null as unknown[] | null,
  };
});
vi.mock("../../../platform/tauri/fs", () => ({ homeDir: async () => "/home/test" }));
vi.mock("../core/child", () => ({
  resolveKimiBinary: async () => {
    if (mock.resolveGates) {
      await new Promise<void>((resolve) => mock.resolveGates.push(resolve));
    }
    return { path: "/fake/kimi", args: ["acp"] };
  },
  resolveCommandcodeBinary: async () => {
    return { path: "/fake/commandcode", args: ["acp"] };
  },
  resolveMinimaxBinary: async () => {
    return { path: "/fake/mcode", args: ["acp"] };
  },
  resolveAlysisBinary: async () => {
    return { path: "/fake/alysis", args: ["acp"] };
  },
  spawnChild: mock.spawn,
  killChild: mock.kill,
  unwatchChild: (id: string) => {
    mock.listeners.delete(id);
    mock.exits.delete(id);
  },
  watchChild: (id: string, line: (line: string) => void, exit?: (code: number | null) => void) => {
    mock.listeners.set(id, line);
    if (exit) mock.exits.set(id, exit);
  },
  writeChild: async (thread: string, line: string) => {
    const message = JSON.parse(line);
    mock.sent.push({ thread, ...message });
    if (mock.blockWrites) return new Promise<void>(() => undefined);
    if (!message.method || message.id == null) return;
    if (mock.silent.has(message.method)) return;
    if (message.method === "session/prompt" && !mock.autoPrompt) return;
    queueMicrotask(() => {
      const method = message.method;
      if (method === "session/prompt" && mock.busy) {
        mock.listeners.get(thread)?.(JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -32603, message: "Agent busy", data: { code: "turn.agent_busy" } } }));
        return;
      }
      if (method === "mcode/session/steer" && mock.steerError) {
        mock.listeners.get(thread)?.(JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -32602, message: mock.steerError } }));
        return;
      }
      if (method === "session/new" && mock.sessionNewError) {
        mock.listeners.get(thread)?.(JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -32603, message: mock.sessionNewError } }));
        return;
      }
      if (mock.fail.has(method)) {
        mock.listeners.get(thread)?.(JSON.stringify({ jsonrpc: "2.0", id: message.id,
          error: { code: -32601, message: method === "session/new" ? "Authentication required" : "unsupported" },
        }));
        return;
      }
      if (method === "session/load") {
        mock.listeners.get(thread)?.(JSON.stringify({ jsonrpc: "2.0", method: "session/update",
          params: { update: { sessionUpdate: "agent_message_chunk", content: { text: "OLD HISTORY" } } },
        }));
        if (mock.loadConfigNotification) {
          mock.listeners.get(thread)?.(JSON.stringify({ jsonrpc: "2.0", method: "session/update",
            params: { update: { sessionUpdate: "config_option_update", configOptions: mock.loadConfigNotification } },
          }));
        }
      }
      const setup = {
        sessionId: "provider-session",
        modes: { availableModes: mock.setupModes ?? [
          { id: "default" }, { id: "accept-edits" }, { id: "plan" },
        ] },
        configOptions: mock.setupConfigOptions ?? [
          { id: "model", category: "model", currentValue: "m1", options: [
            { value: "m1", name: "Model One" }, { value: "m2", name: "Model Two" },
          ] },
          { id: "thinking", category: "thought_level", currentValue: "low", options: [
            { value: "low", name: "Low" }, { value: "high", name: "High" },
          ] },
        ],
      };
      const result =
        method === "session/load" && mock.loadReturnsEmpty
          ? {}
          : ["session/new", "session/load", "session/resume"].includes(method)
            ? setup
            : method === "session/prompt"
              ? { stopReason: mock.promptStop }
              : method === "session/set_config_option" && mock.setConfigResult != null
                ? mock.setConfigResult
              : {};
      mock.listeners.get(thread)?.(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
    });
  },
}));

const browserMcp = vi.hoisted(() => ({ descriptor: vi.fn() }));
vi.mock("../../../platform/tauri/browser", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../platform/tauri/browser")>()),
  browserMcpServer: browserMcp.descriptor,
}));

const kimi = await import("./kimi/kimi");
const commandcode = await import("./commandcode/commandcode");
const minimax = await import("./minimax/minimax");
const alysis = await import("./alysis/alysis");
const providers = [
  { id: "kimi", send: kimi.sendKimiTurn, steer: kimi.steerKimiTurn, forget: kimi.forgetKimiSession, stop: kimi.stopKimiSession, answer: kimi.respondKimiQuestion, approve: kimi.respondKimiApproval, bind: kimi.bindKimiSession },
  { id: "commandcode", send: commandcode.sendCommandcodeTurn, steer: commandcode.steerCommandcodeTurn, forget: commandcode.forgetCommandcodeSession, stop: commandcode.stopCommandcodeSession, answer: commandcode.respondCommandcodeQuestion, approve: commandcode.respondCommandcodeApproval, bind: commandcode.bindCommandcodeSession },
  { id: "minimax", send: minimax.sendMinimaxTurn, steer: minimax.steerMinimaxTurn, forget: minimax.forgetMinimaxSession, stop: minimax.stopMinimaxSession, answer: minimax.respondMinimaxQuestion, approve: minimax.respondMinimaxApproval, bind: minimax.bindMinimaxSession },
  { id: "alysis", send: alysis.sendAlysisTurn, steer: alysis.steerAlysisTurn, forget: alysis.forgetAlysisSession, stop: alysis.stopAlysisSession, answer: alysis.respondAlysisQuestion, approve: alysis.respondAlysisApproval, bind: alysis.bindAlysisSession },
] as const;

describe.each(providers)("$id lifecycle", (provider) => {
  beforeEach(() => { mock.sent.length = 0; mock.spawn.mockClear(); mock.fail.clear(); mock.silent.clear(); mock.autoPrompt = false; mock.busy = false; mock.setupModes = null; mock.promptStop = "end_turn"; mock.blockWrites = false; mock.setupConfigOptions = null; mock.setConfigResult = null; mock.steerError = null; mock.sessionNewError = null; mock.loadReturnsEmpty = false; mock.loadConfigNotification = null; });
  afterEach(async () => { await provider.forget("thread"); resetHarnessModelOverlays(); });
  it("releases an outstanding question when the session stops", async () => {
    const events: HarnessEvent[] = [];
    const turn = provider.send({ sessionId: "thread", cwd: "/repo", model: `${provider.id}:m1`, text: "hello", runtimeMode: "supervised", onEvent: (event) => events.push(event) });
    const settled = turn.catch(() => undefined);
    await vi.waitFor(() => expect(mock.sent.some((m) => m.method === "session/prompt")).toBe(true));
    const key = [...mock.listeners.keys()].find((entry) => entry.startsWith("thread#"))!;
    mock.listeners.get(key)!(JSON.stringify({jsonrpc:"2.0",id:110,method:"session/request_permission",params:{toolCall:{title:"Choose",rawInput:{question:"Choose",options:["One"]}},options:[{optionId:"option_0",name:"One",kind:"allow_once"}]}}));
    await vi.waitFor(() => expect(events.some((event) => event.type === "question.asked")).toBe(true));
    await provider.stop("thread");
    await settled;
    expect(events.some((event) => event.type === "question.resolved")).toBe(true);
  });
  it("resumes the provider conversation after a stopped transport", async () => {
    mock.autoPrompt = true;
    const input: SendTurnInput = { sessionId: "thread", cwd: "/repo", model: `${provider.id}:m1`, text: "hello", runtimeMode: "supervised", onEvent: () => {} };
    await provider.send(input);
    await provider.stop("thread");
    await provider.send(input);
    if (provider.id === "alysis") {
      expect(mock.sent.some((message) => message.method === "session/resume")).toBe(false);
      expect(mock.sent.find((message) => message.method === "session/load")?.params).toMatchObject({ sessionId: "provider-session" });
    } else {
      expect(mock.sent.find((message) => message.method === "session/resume")?.params).toMatchObject({ sessionId: "provider-session" });
    }
  });
  it("restores a persisted binding when session/load returns an empty result", async () => {
    mock.autoPrompt = true;
    mock.loadReturnsEmpty = true;
    mock.fail.add("session/resume");
    provider.bind("thread", "provider-session", "/repo");
    const events: HarnessEvent[] = [];
    await provider.send({ sessionId: "thread", cwd: "/repo", model: `${provider.id}:m1`, text: "hello", runtimeMode: "supervised", onEvent: (event) => events.push(event) });
    expect(mock.sent.find((m) => m.method === "session/load")?.params).toMatchObject({ sessionId: "provider-session" });
    expect(mock.sent.findLast((m) => m.method === "session/set_mode")?.params).toMatchObject({ modeId: "default" });
    expect(mock.sent.some((m) => m.method === "session/prompt")).toBe(true);
    expect(events.some((event) => event.type === "session.error")).toBe(false);
  });
  it("fails closed for planning on a persisted binding whose load returned no modes", async () => {
    mock.autoPrompt = true;
    mock.loadReturnsEmpty = true;
    mock.fail.add("session/resume");
    provider.bind("thread", "provider-session", "/repo");
    await expect(provider.send({ sessionId: "thread", cwd: "/repo", model: `${provider.id}:m1`, text: "plan", intent: "plan", runtimeMode: "full-access", onEvent: () => {} })).rejects.toThrow("safe permission mode");
    expect(mock.sent.some((m) => m.method === "session/prompt")).toBe(false);
  });
  it("reuses cached config options after an empty session/load and syncs updates across stops and re-binds", async () => {
    mock.autoPrompt = true;
    mock.fail.add("session/resume");
    mock.fail.add("session/set_model");
    const input: SendTurnInput = { sessionId: "thread", cwd: "/repo", model: `${provider.id}:m1`, text: "hello", runtimeMode: "supervised", onEvent: () => {} };
    await provider.send(input);
    mock.setConfigResult = {
      configOptions: [
        { id: "model", category: "model", currentValue: "m2", options: [
          { value: "m1", name: "Model One" }, { value: "m2", name: "Model Two" },
        ] },
        { id: "thinking", category: "thought_level", currentValue: "high", options: [
          { value: "low", name: "Low" }, { value: "high", name: "High" },
        ] },
      ],
    };
    await provider.send({ ...input, model: `${provider.id}:m2`, modelSettings: { thinking: "high" } });
    await provider.stop("thread");
    provider.bind("thread", "provider-session", "/repo");
    mock.loadReturnsEmpty = true;
    mock.setConfigResult = null;
    mock.sent.length = 0;
    await provider.send({ ...input, model: `${provider.id}:m1`, modelSettings: { thinking: "low" } });
    const options = mock.sent.filter((m) => m.method === "session/set_config_option");
    expect(options.some((m) => m.params?.configId === "model" && m.params?.value === "m1")).toBe(true);
    expect(options.some((m) => m.params?.configId === "thinking" && m.params?.value === "low")).toBe(true);
    expect(mock.sent.some((m) => m.method === "session/set_model")).toBe(false);
  });
  it("captures config option updates sent while session/load is still pending", async () => {
    mock.autoPrompt = true;
    mock.loadReturnsEmpty = true;
    mock.fail.add("session/resume");
    mock.loadConfigNotification = [
      { id: "model", category: "model", currentValue: "m1", options: [
        { value: "m1", name: "Model One" }, { value: "m2", name: "Model Two" },
      ] },
      { id: "thinking", category: "thought_level", currentValue: "low", options: [
        { value: "low", name: "Low" }, { value: "high", name: "High" },
      ] },
    ];
    provider.bind("thread", "provider-session", "/repo");
    await provider.send({ sessionId: "thread", cwd: "/repo", model: `${provider.id}:m2`, modelSettings: { thinking: "high" }, text: "hello", runtimeMode: "supervised", onEvent: () => {} });
    const options = mock.sent.filter((m) => m.method === "session/set_config_option");
    expect(options.some((m) => m.params?.configId === "model" && m.params?.value === "m2")).toBe(true);
    expect(options.some((m) => m.params?.configId === "thinking" && m.params?.value === "high")).toBe(true);
    expect(mock.sent.some((m) => m.method === "session/set_model")).toBe(false);
  });
  it.runIf(provider.id === "alysis")(
    "runs Alysis planning in read_only, maps full-access to auto, and refuses unadvertised read_only",
    async () => {
      mock.autoPrompt = true;
      mock.setupModes = [{ id: "default" }, { id: "auto" }, { id: "read_only" }];
      await provider.send({
        sessionId: "thread",
        cwd: "/repo",
        model: "alysis:m1",
        text: "plan this",
        intent: "plan",
        runtimeMode: "full-access",
        onEvent: () => {},
      });
      expect(mock.sent.find((m) => m.method === "initialize")?.params).toMatchObject({
        clientCapabilities: { _meta: { alysis: { aiSources: true } } },
      });
      expect(mock.sent.findLast((m) => m.method === "session/set_mode")?.params).toMatchObject({
        modeId: "read_only",
      });

      await provider.send({
        sessionId: "thread",
        cwd: "/repo",
        model: "alysis:m1",
        text: "execute this",
        runtimeMode: "full-access",
        onEvent: () => {},
      });
      expect(mock.sent.findLast((m) => m.method === "session/set_mode")?.params).toMatchObject({
        modeId: "auto",
      });

      await provider.stop("thread");
      mock.loadReturnsEmpty = true;
      await provider.send({
        sessionId: "thread",
        cwd: "/repo",
        model: "alysis:m1",
        text: "after reload",
        intent: "plan",
        runtimeMode: "supervised",
        onEvent: () => {},
      });
      expect(mock.sent.findLast((m) => m.method === "session/set_mode")?.params).toMatchObject({
        modeId: "read_only",
      });

      await provider.forget("thread");
      mock.loadReturnsEmpty = false;
      mock.setupModes = [{ id: "default" }, { id: "auto" }];
      await expect(
        provider.send({
          sessionId: "thread",
          cwd: "/repo",
          model: "alysis:m1",
          text: "plan without read_only",
          intent: "plan",
          runtimeMode: "full-access",
          onEvent: () => {},
        }),
      ).rejects.toThrow("safe permission mode");
    },
  );
  it.runIf(provider.id === "alysis")(
    "surfaces broad-workspace guidance once for both home and large plain folders and places --add-dir before acp",
    async () => {
      mock.sessionNewError = "home directory is a broad workspace";
      const homeErr = await provider
        .send({
          sessionId: "thread",
          cwd: "/home/user",
          model: "alysis:m1",
          text: "hello",
          runtimeMode: "supervised",
          additionalFolders: ["/extra"],
          onEvent: () => {},
        })
        .catch((error: Error) => error.message);
      expect(homeErr).toContain("Open a project folder");
      expect(homeErr?.split("Open a project folder").length).toBe(2);
      expect(mock.spawn).toHaveBeenCalledWith(
        expect.any(String),
        "/fake/alysis",
        ["--add-dir", "/extra", "acp"],
        "/home/user",
        expect.anything(),
        "alysis",
      );

      mock.sessionNewError = "plain directory has many top-level entries";
      await expect(
        provider.send({
          sessionId: "thread",
          cwd: "/tmp",
          model: "alysis:m1",
          text: "hello",
          runtimeMode: "supervised",
          onEvent: () => {},
        }),
      ).rejects.toThrow("Open a project folder");
    },
  );
  it("refuses read-only planning when plan mode is not advertised", async () => {
    mock.setupModes = [{ id: "default" }];
    await expect(provider.send({ sessionId: "thread", cwd: "/repo", model: `${provider.id}:m1`, text: "hello", intent: "plan", runtimeMode: "supervised", onEvent: () => {} })).rejects.toThrow("safe permission mode");
    expect(mock.sent.some((m) => m.method === "session/prompt")).toBe(false);
  });
  it("refuses to send a prompt when the safe mode is unavailable", async () => {
    mock.setupModes = [{ id: "bypass" }];
    await expect(provider.send({ sessionId: "thread", cwd: "/repo", model: `${provider.id}:m1`, text: "hello", runtimeMode: "supervised", onEvent: () => {} })).rejects.toThrow("safe permission mode");
    expect(mock.sent.some((m) => m.method === "session/prompt")).toBe(false);
  });
  it.runIf(provider.id === "kimi")("keeps the child alive when a background turn is busy", async () => {
    mock.autoPrompt = true;
    const input: SendTurnInput = { sessionId: "thread", cwd: "/repo", model: `${provider.id}:m1`, text: "hello", runtimeMode: "supervised", onEvent: () => {} };
    await provider.send(input);
    const key = [...mock.listeners.keys()].find((entry) => entry.startsWith("thread#"))!;
    mock.busy = true;
    await expect(provider.send(input)).rejects.toThrow("finishing background work");
    expect(mock.listeners.has(key)).toBe(true);
  });
  it.runIf(provider.id === "kimi")("handles a background approval after the prompt ends", async () => {
    mock.autoPrompt = true;
    const events: HarnessEvent[] = [];
    await provider.send({ sessionId: "thread", cwd: "/repo", model: `${provider.id}:m1`, text: "hello", runtimeMode: "supervised", onEvent: (event) => events.push(event) });
    const key = [...mock.listeners.keys()].find((key) => key.startsWith("thread#"))!;
    mock.listeners.get(key)!(JSON.stringify({jsonrpc:"2.0",id:101,method:"session/request_permission",params:{toolCall:{toolCallId:"background",kind:"execute",title:"Run command"},options:[{optionId:"yes",name:"Allow",kind:"allow_once"},{optionId:"no",name:"Reject",kind:"reject_once"}]}}));
    await vi.waitFor(() => expect(events.some((event) => event.type === "approval.requested")).toBe(true));
    expect(mock.sent.some((m) => m.id === 101 && m.result)).toBe(false);
    provider.approve("thread", 101, "allow");
    await vi.waitFor(() => expect(mock.sent.find((m) => m.id === 101 && m.result)?.result).toEqual({outcome:{outcome:"selected",optionId:"yes"}}));
  });
  it("sends prompt, routes real choice IDs, and completes", async () => {
    const events: HarnessEvent[] = [];
    const turn = provider.send({ sessionId: "thread", cwd: "/repo", model: `${provider.id}:m1`, text: "hello", runtimeMode: "full-access", onEvent: (event) => events.push(event) });
    await vi.waitFor(() => expect(mock.sent.some((m) => m.method === "session/prompt")).toBe(true));
    const key = [...mock.listeners.keys()].find((key) => key.startsWith("thread#"))!;
    const options = provider.id === "kimi"
      ? [{ optionId: "q0_opt_0", name: "One", kind: "allow_once" }, { optionId: "q0_opt_1", name: "Two", kind: "allow_once" }, { optionId: "q0_skip", name: "Skip", kind: "reject_once" }]
      : provider.id === "minimax"
        ? [{ optionId: "questionnaire:req-1:opt-one", name: "One", kind: "allow_once" }, { optionId: "questionnaire:req-1:opt-two", name: "Two", kind: "allow_once" }, { optionId: "questionnaire:req-1:cancel", name: "Cancel", kind: "reject_once" }]
        : [{ optionId: "option_0", name: "One", kind: "allow_once" }, { optionId: "option_1", name: "Two", kind: "allow_once" }];
    const params = provider.id === "minimax"
      ? { toolCall: { toolCallId: "req-1", kind: "other", title: "Choose" }, options }
      : { toolCall: { toolCallId: "question_1", kind: "other", title: "Choose", rawInput: { question: "Choose", options: ["One", "Two"] } }, options };
    mock.listeners.get(key)!(JSON.stringify({jsonrpc:"2.0",id:100,method:"session/request_permission",params}));
    await vi.waitFor(() => expect(events.some((e) => e.type === "question.asked")).toBe(true));
    expect(mock.sent.some((m) => m.id === 100 && m.result)).toBe(false);
    provider.answer("thread", 100, {kind:"answered", answers:{"acp-choice":[options[1].optionId]}});
    await vi.waitFor(() => expect(mock.sent.find((m) => m.id === 100 && m.result)?.result).toEqual({outcome:{outcome:"selected",optionId:options[1].optionId}}));
    const prompt = mock.sent.findLast((m) => m.method === "session/prompt")!;
    mock.listeners.get(key)!(JSON.stringify({jsonrpc:"2.0",id:prompt.id,result:{stopReason:"end_turn"}}));
    await turn;
    expect(events.some((e) => e.type === "question.resolved")).toBe(true);
  });
  it.runIf(provider.id === "minimax")(
    "maps a dismissed MiniMax questionnaire to its cancel option",
    async () => {
      const events: HarnessEvent[] = [];
      const turn = provider.send({ sessionId: "thread", cwd: "/repo", model: "minimax:m1", text: "hello", runtimeMode: "supervised", onEvent: (event) => events.push(event) });
      await vi.waitFor(() => expect(mock.sent.some((m) => m.method === "session/prompt")).toBe(true));
      const key = [...mock.listeners.keys()].find((entry) => entry.startsWith("thread#"))!;
      mock.listeners.get(key)!(JSON.stringify({
        jsonrpc: "2.0",
        id: 120,
        method: "session/request_permission",
        params: {
          toolCall: { toolCallId: "req-2:step-a", kind: "other", title: "Pick a target" },
          options: [
            { optionId: "questionnaire:req-2:step-a:staging", name: "Staging", kind: "allow_once" },
            { optionId: "questionnaire:req-2:step-a:prod", name: "Prod", kind: "allow_once" },
            { optionId: "questionnaire:req-2:step-a:cancel", name: "Reply in chat instead", kind: "reject_once" },
          ],
        },
      }));
      await vi.waitFor(() => expect(events.some((event) => event.type === "question.asked")).toBe(true));
      provider.answer("thread", 120, { kind: "skipped" });
      await vi.waitFor(() => expect(mock.sent.find((m) => m.id === 120 && m.result)?.result).toEqual({
        outcome: { outcome: "selected", optionId: "questionnaire:req-2:step-a:cancel" },
      }));
      const prompt = mock.sent.findLast((m) => m.method === "session/prompt")!;
      mock.listeners.get(key)!(JSON.stringify({ jsonrpc: "2.0", id: prompt.id, result: { stopReason: "end_turn" } }));
      await turn;
    },
  );
  it("signals acceptance once the prompt request is sent", async () => {
    mock.autoPrompt = true;
    const onAccepted = vi.fn();
    await provider.send({
      sessionId: "thread",
      cwd: "/repo",
      model: `${provider.id}:m1`,
      text: "hello",
      runtimeMode: "supervised",
      onEvent: () => {},
      onAccepted,
    });
    expect(onAccepted).toHaveBeenCalledOnce();
  });
  it.runIf(provider.id === "minimax")(
    "steers an in-flight prompt through MiniMax's extension",
    async () => {
      const turn = provider.send({
        sessionId: "thread",
        cwd: "/repo",
        model: "minimax:m1",
        text: "hello",
        runtimeMode: "supervised",
        onEvent: () => {},
      });
      await vi.waitFor(() =>
        expect(mock.sent.some((m) => m.method === "session/prompt")).toBe(true),
      );
      await provider.steer({
        sessionId: "thread",
        cwd: "/repo",
        model: "minimax:m1",
        text: "  focus on tests  ",
      });
      const steer = mock.sent.find((m) => m.method === "mcode/session/steer");
      expect(steer?.params).toMatchObject({
        sessionId: "provider-session",
        text: "focus on tests",
      });
      expect(steer?.params?.clientRequestId).toEqual(expect.any(String));
      const prompt = mock.sent.findLast((m) => m.method === "session/prompt")!;
      const key = [...mock.listeners.keys()].find((entry) =>
        entry.startsWith("thread#"),
      )!;
      mock.listeners.get(key)?.(
        JSON.stringify({
          jsonrpc: "2.0",
          id: prompt.id,
          result: { stopReason: "end_turn" },
        }),
      );
      await turn;
    },
  );
  it.runIf(provider.id === "minimax")(
    "defers steering when no prompt turn is active",
    async () => {
      await expect(
        provider.steer({
          sessionId: "thread",
          cwd: "/repo",
          model: "minimax:m1",
          text: "focus",
        }),
      ).rejects.toBeInstanceOf(TurnNotReadyError);
    },
  );
  it.runIf(provider.id === "minimax")(
    "maps MiniMax's non-steerable rejection to a deferred steer",
    async () => {
      const turn = provider.send({
        sessionId: "thread",
        cwd: "/repo",
        model: "minimax:m1",
        text: "hello",
        runtimeMode: "supervised",
        onEvent: () => {},
      });
      await vi.waitFor(() =>
        expect(mock.sent.some((m) => m.method === "session/prompt")).toBe(true),
      );
      mock.steerError =
        "Steering requires an admitted, active ACP prompt Turn for this Session.";
      await expect(
        provider.steer({
          sessionId: "thread",
          cwd: "/repo",
          model: "minimax:m1",
          text: "focus",
        }),
      ).rejects.toBeInstanceOf(TurnNotReadyError);
      const prompt = mock.sent.findLast((m) => m.method === "session/prompt")!;
      const key = [...mock.listeners.keys()].find((entry) =>
        entry.startsWith("thread#"),
      )!;
      mock.listeners.get(key)?.(
        JSON.stringify({
          jsonrpc: "2.0",
          id: prompt.id,
          result: { stopReason: "end_turn" },
        }),
      );
      await turn;
    },
  );
  it.runIf(provider.id === "minimax")(
    "rejects steering with attachments instead of dropping them",
    async () => {
      const turn = provider.send({
        sessionId: "thread",
        cwd: "/repo",
        model: "minimax:m1",
        text: "hello",
        runtimeMode: "supervised",
        onEvent: () => {},
      });
      await vi.waitFor(() =>
        expect(mock.sent.some((m) => m.method === "session/prompt")).toBe(true),
      );
      await expect(
        provider.steer({
          sessionId: "thread",
          cwd: "/repo",
          model: "minimax:m1",
          text: "focus",
          attachments: [
            {
              id: "a1",
              name: "shot.png",
              mimeType: "image/png",
              kind: "image",
              size: 1,
            },
          ],
        }),
      ).rejects.toThrow("cannot attach files to a mid-turn steer");
      const prompt = mock.sent.findLast((m) => m.method === "session/prompt")!;
      const key = [...mock.listeners.keys()].find((entry) =>
        entry.startsWith("thread#"),
      )!;
      mock.listeners.get(key)?.(
        JSON.stringify({
          jsonrpc: "2.0",
          id: prompt.id,
          result: { stopReason: "end_turn" },
        }),
      );
      await turn;
    },
  );
});

describe.each([
  { id: "kimi", send: kimi.sendKimiTurn, stop: kimi.stopKimiSession, forget: kimi.forgetKimiSession, bind: kimi.bindKimiSession, binary: "/fake/kimi" },
  { id: "minimax", send: minimax.sendMinimaxTurn, stop: minimax.stopMinimaxSession, forget: minimax.forgetMinimaxSession, bind: minimax.bindMinimaxSession, binary: "/fake/mcode" },
] as const)("$id account binding", (provider) => {
  it("spawns under the selected account and resumes only within it", async () => {
    mock.autoPrompt = true;
    mock.spawn.mockClear();
    mock.sent.length = 0;
    const sessionId = `acct-${provider.id}`;
    const input = {
      sessionId,
      cwd: "/repo",
      model: `${provider.id}:m1`,
      runtimeMode: "supervised" as const,
      text: "hello",
      onEvent: () => {},
    };
    try {
      await provider.send({ ...input, providerAccountId: "account-work" });
      expect(mock.spawn).toHaveBeenCalledWith(
        expect.stringMatching(new RegExp(`^${sessionId}#`)),
        provider.binary,
        ["acp"],
        "/repo",
        { provider: provider.id, id: "account-work" },
        provider.id,
      );
      await provider.stop(sessionId);

      mock.spawn.mockClear();
      mock.sent.length = 0;
      await provider.send({ ...input, providerAccountId: "account-personal" });
      expect(mock.spawn).toHaveBeenCalledWith(
        expect.any(String),
        provider.binary,
        ["acp"],
        "/repo",
        { provider: provider.id, id: "account-personal" },
        provider.id,
      );
      expect(
        mock.sent.some(
          (message) =>
            message.method === "session/resume" ||
            message.method === "session/load",
        ),
      ).toBe(false);
      expect(
        mock.sent.some((message) => message.method === "session/new"),
      ).toBe(true);
      await provider.stop(sessionId);

      provider.bind(sessionId, "provider-session", "/repo", "account-work");
      mock.sent.length = 0;
      await provider.send({ ...input, providerAccountId: "account-work" });
      expect(
        mock.sent.find((message) => message.method === "session/resume")
          ?.params,
      ).toMatchObject({ sessionId: "provider-session" });
      await provider.stop(sessionId);

      provider.bind(sessionId, "provider-session", "/repo", "account-work");
      mock.sent.length = 0;
      await provider.send({ ...input, providerAccountId: "account-personal" });
      expect(
        mock.sent.some(
          (message) =>
            message.method === "session/resume" ||
            message.method === "session/load",
        ),
      ).toBe(false);
    } finally {
      await provider.forget(sessionId);
    }
  });
});
