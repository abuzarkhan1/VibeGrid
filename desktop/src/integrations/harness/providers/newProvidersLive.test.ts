import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HarnessEvent, SendTurnInput } from "../core/types";
import { modelsFor, resetHarnessModelOverlays } from "../../../features/sessions/model/models";

const mock = vi.hoisted(() => {
  const listeners = new Map<string, (line: string) => void>();
  const exits = new Map<string, (code: number | null) => void>();
  return {
    listeners,
    exits,
    sent: [] as { thread: string; id?: number; method?: string; params?: Record<string, unknown>; result?: unknown }[],
    spawn: vi.fn(async () => undefined),
    // killChild unwatches in the real bridge; mirror that so a killed
    // generation can never deliver output again.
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
      const result = ["session/new", "session/load", "session/resume"].includes(method)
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
const providers = [
  { id: "kimi", send: kimi.sendKimiTurn, forget: kimi.forgetKimiSession, stop: kimi.stopKimiSession, answer: kimi.respondKimiQuestion, approve: kimi.respondKimiApproval },
  { id: "commandcode", send: commandcode.sendCommandcodeTurn, forget: commandcode.forgetCommandcodeSession, stop: commandcode.stopCommandcodeSession, answer: commandcode.respondCommandcodeQuestion, approve: commandcode.respondCommandcodeApproval },
  { id: "minimax", send: minimax.sendMinimaxTurn, forget: minimax.forgetMinimaxSession, stop: minimax.stopMinimaxSession, answer: minimax.respondMinimaxQuestion, approve: minimax.respondMinimaxApproval },
] as const;

describe.each(providers)("$id lifecycle", (provider) => {
  beforeEach(() => { mock.sent.length = 0; mock.spawn.mockClear(); mock.fail.clear(); mock.silent.clear(); mock.autoPrompt = false; mock.busy = false; mock.setupModes = null; mock.promptStop = "end_turn"; mock.blockWrites = false; mock.setupConfigOptions = null; mock.setConfigResult = null; });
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
    expect(mock.sent.find((message) => message.method === "session/resume")?.params).toMatchObject({ sessionId: "provider-session" });
  });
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
      : [{ optionId: "option_0", name: "One", kind: "allow_once" }, { optionId: "option_1", name: "Two", kind: "allow_once" }];
    mock.listeners.get(key)!(JSON.stringify({jsonrpc:"2.0",id:100,method:"session/request_permission",params:{toolCall:{toolCallId:"question_1",kind:"other",title:"Choose",rawInput:{question:"Choose",options:["One","Two"]}},options}}));
    await vi.waitFor(() => expect(events.some((e) => e.type === "question.asked")).toBe(true));
    expect(mock.sent.some((m) => m.id === 100 && m.result)).toBe(false);
    provider.answer("thread", 100, {kind:"answered", answers:{"acp-choice":[options[1].optionId]}});
    await vi.waitFor(() => expect(mock.sent.find((m) => m.id === 100 && m.result)?.result).toEqual({outcome:{outcome:"selected",optionId:options[1].optionId}}));
    const prompt = mock.sent.findLast((m) => m.method === "session/prompt")!;
    mock.listeners.get(key)!(JSON.stringify({jsonrpc:"2.0",id:prompt.id,result:{stopReason:"end_turn"}}));
    await turn;
    expect(events.some((e) => e.type === "question.resolved")).toBe(true);
  });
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

      // Another account starts a fresh provider session, never the old one.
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

      // A bound provider session resumes under the account it belongs to.
      provider.bind(sessionId, "provider-session", "/repo", "account-work");
      mock.sent.length = 0;
      await provider.send({ ...input, providerAccountId: "account-work" });
      expect(
        mock.sent.find((message) => message.method === "session/resume")
          ?.params,
      ).toMatchObject({ sessionId: "provider-session" });
      await provider.stop(sessionId);

      // The same binding is ignored under a different account.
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
