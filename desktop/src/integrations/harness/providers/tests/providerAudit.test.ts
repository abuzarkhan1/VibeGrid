import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Message = {
  id?: number | string;
  method?: string;
  type?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  [key: string]: unknown;
};

const agent = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  push: (_line: string) => {},
  answer: (_message: Record<string, unknown>): unknown => undefined,
  files: new Map<string, string>(),
}));

vi.mock("../../core/child", async (importOriginal) => {
  const binary = async () => ({ path: "/fake/agent" });
  return {
    ...(await importOriginal<typeof import("../../core/child")>()),
    resolveCursorBinary: binary,
    resolveGrokBinary: binary,
    resolveHermesBinary: binary,
    resolveFxBinary: binary,
    resolvePiBinary: binary,
    resolveOmpBinary: binary,
    resolveCodexBinary: binary,
    resolveKimiBinary: binary,
    spawnChild: async () => undefined,
    killChild: async () => undefined,
    unwatchChild: () => undefined,
    watchChild: (_id: string, onLine: (line: string) => void) => {
      agent.push = onLine;
    },
    writeChild: async (_id: string, line: string) => {
      const message = JSON.parse(line) as Record<string, unknown>;
      agent.sent.push(message);
      const reply = agent.answer(message);
      if (reply !== undefined) agent.push(JSON.stringify(reply));
    },
    readHarnessTextFile: async (path: string) => {
      const text = agent.files.get(path);
      if (text == null) throw new Error("missing");
      return text;
    },
  };
});
vi.mock("../cursor/cursorStore", () => ({
  readStoredCursorToolCalls: async () => new Map(),
  readStoredCursorSubagentRuns: async () => ({ runs: new Map(), revisions: {} }),
}));

import type { HarnessEvent, SendTurnInput } from "../../core/types";
import * as cursor from "../cursor/cursor";
import * as grok from "../grok/grok";
import * as hermes from "../hermes/hermes";
import * as fx from "../fx/fx";
import * as codex from "../codex/codex";
import * as kimi from "../kimi/kimi";
import { piAdapter } from "../pi/piAdapter";

const MINUTE = 60_000;
let counter = 0;
let sessionId = "";
let events: HarnessEvent[] = [];

const sent = () => agent.sent as Message[];
const ofType = <T extends HarnessEvent["type"]>(type: T) =>
  events.filter(
    (event): event is Extract<HarnessEvent, { type: T }> => event.type === type,
  );
const statuses = () => ofType("status").map((event) => event.text);
const answerTo = (id: number | string) =>
  sent().find((message) => message.id === id && !message.method)?.result;
const serverRequest = (id: number | string, method: string, params: unknown) =>
  agent.push(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
const flush = () => vi.advanceTimersByTimeAsync(50);

const PERMISSION = {
  sessionId: "s1",
  toolCall: { toolCallId: "t1", title: "rm -rf build", kind: "execute" },
  options: [
    { optionId: "allow-once", name: "Allow", kind: "allow_once" },
    { optionId: "reject-once", name: "Reject", kind: "reject_once" },
  ],
};

function acpAgent(overrides: Record<string, unknown> = {}) {
  agent.answer = (raw) => {
    const message = raw as Message;
    if (!message.method || message.id == null) return undefined;
    const override = overrides[message.method];
    if (override === null) return undefined;
    if (override instanceof Error)
      return {
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32000, message: override.message },
      };
    const result =
      override ??
      (message.method === "session/new"
        ? {
            sessionId: "s1",
            modes: {
              currentModeId: "default",
              availableModes: [{ id: "default", name: "Default" }],
            },
          }
        : {});
    return { jsonrpc: "2.0", id: message.id, result };
  };
}

function finishPrompt(result: unknown = { stopReason: "end_turn" }) {
  const prompt = sent().findLast((m) => m.method === "session/prompt")!;
  agent.push(JSON.stringify({ jsonrpc: "2.0", id: prompt.id, result }));
}

const input = (extra: Partial<SendTurnInput> = {}): SendTurnInput => ({
  sessionId,
  cwd: "/repo",
  model: "",
  runtimeMode: "supervised",
  text: "hello",
  attachments: [],
  onEvent: (event) => events.push(event),
  ...extra,
});

function start(
  send: (turn: SendTurnInput) => Promise<void>,
  extra: Partial<SendTurnInput> = {},
) {
  const outcome = { error: undefined as Error | undefined, done: false };
  void send(input(extra)).then(
    () => (outcome.done = true),
    (error: Error) => {
      outcome.done = true;
      outcome.error = error;
    },
  );
  return outcome;
}

const ACP = [
  ["Cursor", cursor.sendCursorTurn, cursor.bindCursorSession],
  ["Grok Build", grok.sendGrokTurn, grok.bindGrokSession],
  ["Hermes Agent", hermes.sendHermesTurn, hermes.bindHermesSession],
  ["fx", fx.sendFxTurn, fx.bindFxSession],
] as const;

beforeAll(async () => {
  await import("../../../../features/canvas/model/canvasApi");
});
beforeEach(() => {
  vi.useFakeTimers();
  counter += 1;
  sessionId = `audit-${counter}`;
  events = [];
  agent.sent.length = 0;
  agent.files.clear();
  acpAgent();
});
afterEach(() => vi.useRealTimers());

describe("Auto without an AI reviewer", () => {
  it.each([
    ["Cursor", cursor.sendCursorTurn, cursor.respondCursorApproval],
    ["Hermes", hermes.sendHermesTurn, hermes.respondHermesApproval],
  ] as const)("%s asks before running a command", async (_name, send, respond) => {
    acpAgent({ "session/prompt": null });
    const turn = start(send, { runtimeMode: "auto" });
    await flush();
    serverRequest(900, "session/request_permission", PERMISSION);
    await flush();
    expect(answerTo(900)).toBeUndefined();
    const [approval] = ofType("approval.requested");
    respond(sessionId, approval!.requestId, "deny");
    await flush();
    expect(answerTo(900)).toEqual({
      outcome: { outcome: "selected", optionId: "reject-once" },
    });
    finishPrompt();
    await flush();
    expect(turn.done).toBe(true);
  });
});

describe("Grok Auto", () => {
  const permissionAnswer = async () => {
    serverRequest(900, "session/request_permission", PERMISSION);
    await flush();
    return answerTo(900);
  };

  it("keeps approving in a new session, where the reviewer is on", async () => {
    acpAgent({ "session/prompt": null });
    start(grok.sendGrokTurn, { runtimeMode: "auto" });
    await flush();
    expect(
      sent().find((message) => message.method === "session/new")?.params,
    ).toMatchObject({ _meta: { autoMode: true } });
    expect(await permissionAnswer()).toEqual({
      outcome: { outcome: "selected", optionId: "allow-once" },
    });
  });

  it.each(["session/resume", "session/load"])(
    "asks after %s",
    async (method) => {
      acpAgent({
        "session/prompt": null,
        ...(method === "session/load"
          ? { "session/resume": new Error("unsupported") }
          : {}),
      });
      grok.bindGrokSession(sessionId, "old", "/repo");
      start(grok.sendGrokTurn, { runtimeMode: "auto" });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(sent().some((message) => message.method === "session/new")).toBe(false);
      expect(await permissionAnswer()).toBeUndefined();
      grok.respondGrokApproval(
        sessionId,
        ofType("approval.requested")[0]!.requestId,
        "deny",
      );
      await flush();
      expect(answerTo(900)).toEqual({
        outcome: { outcome: "selected", optionId: "reject-once" },
      });
    },
  );

  it("asks after switching to Auto mid-session", async () => {
    acpAgent();
    start(grok.sendGrokTurn);
    await vi.advanceTimersByTimeAsync(1_000);
    acpAgent({ "session/prompt": null });
    start(grok.sendGrokTurn, { runtimeMode: "auto" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await permissionAnswer()).toBeUndefined();
    expect(ofType("approval.requested")).toHaveLength(1);
  });

  it.each(["supervised", "auto-accept-edits"] as const)(
    "resumes in a new process when leaving Auto for %s",
    async (runtimeMode) => {
      start(grok.sendGrokTurn, { runtimeMode: "auto" });
      await vi.advanceTimersByTimeAsync(1_000);
      acpAgent({ "session/prompt": null });
      start(grok.sendGrokTurn, { runtimeMode });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(
        sent().find((message) => message.method === "session/resume")?.params,
      ).toMatchObject({ sessionId: "s1" });
      expect(sent().filter((message) => message.method === "session/new")).toHaveLength(1);
      expect(await permissionAnswer()).toBeUndefined();
      expect(ofType("approval.requested")).toHaveLength(1);
    },
  );

  it("approves again when a lost conversation starts a new session", async () => {
    acpAgent({
      "session/prompt": null,
      "session/resume": new Error("gone"),
      "session/load": new Error("gone"),
    });
    grok.bindGrokSession(sessionId, "old", "/repo");
    start(grok.sendGrokTurn, { runtimeMode: "auto" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await permissionAnswer()).toBeDefined();
  });
});

describe("Codex extra permissions", () => {
  it.each(["auto", "auto-accept-edits"] as const)(
    "asks before granting them in %s",
    async (runtimeMode) => {
      agent.answer = (raw) => {
        const message = raw as Message;
        if (!message.method || message.id == null) return undefined;
        const result =
          message.method === "thread/start"
            ? { thread: { id: "thr" } }
            : message.method === "turn/start"
              ? { turn: { id: "turn" } }
              : {};
        return { id: message.id, result };
      };
      start(codex.sendCodexTurn, { runtimeMode, model: "codex:gpt-5.4" });
      await flush();
      const permissions = { network: { enabled: true } };
      serverRequest(91, "item/permissions/requestApproval", {
        threadId: "thr",
        itemId: "p1",
        permissions,
      });
      await flush();
      expect(answerTo(91)).toBeUndefined();
      const [approval] = ofType("approval.requested");
      codex.respondCodexApproval(sessionId, approval!.requestId, "allow");
      await flush();
      expect(answerTo(91)).toEqual({ scope: "turn", permissions });
      await codex.stopCodexSession(sessionId);
    },
  );
});

it("Codex says when it lost the conversation", async () => {
  agent.answer = (raw) => {
    const message = raw as Message;
    if (!message.method || message.id == null) return undefined;
    if (message.method === "thread/resume")
      return { id: message.id, error: { message: "thread not found" } };
    return { id: message.id, result: { thread: { id: "thr" }, turn: { id: "t" } } };
  };
  codex.bindCodexSession(sessionId, "old", "/repo");
  start(codex.sendCodexTurn, { model: "codex:gpt-5.4" });
  await flush();
  expect(statuses()).toContain(
    "Codex could not restore the previous conversation — starting a new session.",
  );
  await codex.stopCodexSession(sessionId);
});

describe("turn deadline", () => {
  it.each([
    ...ACP,
    ["Kimi", kimi.sendKimiTurn, null] as const,
  ])("%s keeps an active turn past 30 minutes", async (_name, send) => {
    acpAgent({ "session/prompt": null });
    const turn = start(send as (turn: SendTurnInput) => Promise<void>);
    await flush();
    for (let elapsed = 0; elapsed < 60; elapsed += 20) {
      await vi.advanceTimersByTimeAsync(20 * MINUTE);
      agent.push(
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: { sessionId: "s1", update: {} },
        }),
      );
    }
    expect(turn.done).toBe(false);
    await vi.advanceTimersByTimeAsync(31 * MINUTE);
    expect(turn.error?.message).toMatch(/timed out/);
  });

  it("waits for an unanswered approval", async () => {
    acpAgent({ "session/prompt": null });
    const turn = start(grok.sendGrokTurn);
    await flush();
    serverRequest(900, "session/request_permission", PERMISSION);
    await vi.advanceTimersByTimeAsync(3 * 60 * MINUTE);
    expect(turn.done).toBe(false);
    grok.respondGrokApproval(
      sessionId,
      ofType("approval.requested")[0]!.requestId,
      "allow",
    );
    await vi.advanceTimersByTimeAsync(20 * MINUTE);
    expect(turn.done).toBe(false);
    finishPrompt();
    await flush();
    expect(turn).toEqual({ done: true, error: undefined });
  });
});

describe("ACP turn results", () => {
  it.each(ACP)("%s reports a cut-off reply", async (label, send) => {
    acpAgent({ "session/prompt": { stopReason: "max_tokens" } });
    start(send);
    await flush();
    expect(ofType("session.error").map((event) => event.message)).toEqual([
      `${label} ended the turn (max_tokens).`,
    ]);
    expect(ofType("message.completed")).toEqual([]);
  });

  it.each(ACP)("%s says when it lost the conversation", async (label, send, bind) => {
    acpAgent({
      "session/load": new Error("unknown session"),
      "session/resume": new Error("unknown session"),
    });
    bind(sessionId, "old", "/repo");
    start(send);
    await flush();
    expect(statuses()).toContain(
      `${label} could not restore the previous conversation — starting a new session.`,
    );
  });

  it.each(ACP)("%s stays quiet on a normal new session", async (_label, send) => {
    const turn = start(send);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(turn).toEqual({ done: true, error: undefined });
    expect(statuses()).toEqual([]);
  });
});

describe("model switches", () => {
  it.each([
    ["Cursor", cursor.sendCursorTurn, "cursor:some-model"],
    ["Grok Build", grok.sendGrokTurn, "grok:some-model"],
  ] as const)("%s says once when the switch is refused", async (label, send, model) => {
    acpAgent({
      "session/new": { sessionId: "s1", models: { currentModelId: "other" } },
      "session/set_config_option": new Error("invalid model"),
      "session/set_model": new Error("invalid model"),
    });
    start(send, { model });
    await vi.advanceTimersByTimeAsync(1_000);
    start(send, { model });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(statuses()).toHaveLength(1);
    expect(statuses()[0]).toContain(`${label} could not switch to`);
  });
});

describe("Cursor", () => {
  it.each(["initialize", "session/new"])(
    "stops waiting when %s is never answered",
    async (method) => {
      acpAgent({ [method]: null });
      const turn = start(cursor.sendCursorTurn);
      await vi.advanceTimersByTimeAsync(2 * MINUTE);
      expect(turn.error?.message).toBe(`${method} timed out`);
    },
  );

  it("delivers a typed answer", async () => {
    acpAgent({ "session/prompt": null });
    start(cursor.sendCursorTurn);
    await flush();
    serverRequest(70, "cursor/ask_question", {
      questions: [
        {
          id: "db",
          prompt: "Which database?",
          options: [
            { id: "pg", label: "Postgres" },
            { id: "other", label: "Other" },
          ],
        },
      ],
    });
    await flush();
    cursor.respondCursorQuestion(
      sessionId,
      ofType("question.asked")[0]!.requestId,
      { kind: "answered", answers: { db: ["other"] }, custom: { db: "DuckDB" } },
    );
    await flush();
    expect(answerTo(70)).toEqual({
      outcome: {
        outcome: "answered",
        answers: [{ questionId: "db", selectedOptionIds: ["other"] }],
      },
    });
    const steer = sent().find((message) => message.method === "session/steer");
    expect(JSON.stringify(steer?.params)).toContain("My answer: DuckDB");
  });
});

describe("string request ids", () => {
  it("answers with the exact id the agent sent", async () => {
    acpAgent({ "session/prompt": null });
    start(grok.sendGrokTurn);
    await flush();
    serverRequest("req-a1", "session/request_permission", PERMISSION);
    await flush();
    grok.respondGrokApproval(
      sessionId,
      ofType("approval.requested")[0]!.requestId,
      "allow",
    );
    await flush();
    expect(answerTo("req-a1")).toBeDefined();
  });
});

describe("quiet warning", () => {
  it("does not fire while a question waits for the user", async () => {
    acpAgent({ "session/prompt": null });
    start(kimi.sendKimiTurn);
    await flush();
    serverRequest(71, "session/request_permission", {
      sessionId: "s1",
      toolCall: { toolCallId: "q1", title: "Which one?", kind: "other" },
      options: [
        { optionId: "q0_opt_0", name: "One", kind: "allow_once" },
        { optionId: "q0_opt_1", name: "Two", kind: "allow_once" },
        { optionId: "q0_skip", name: "Skip", kind: "reject_once" },
      ],
    });
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(ofType("question.asked")).toHaveLength(1);
    expect(statuses()).toEqual([]);
  });
});

describe("Hermes background work", () => {
  it("gives up after 30 minutes without progress", async () => {
    acpAgent({ "session/prompt": null });
    const turn = start(hermes.sendHermesTurn);
    await flush();
    agent.push(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "s1",
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId: "bg",
            rawOutput: {
              status: "dispatched",
              mode: "background",
              delegation_id: "d1",
              live_transcripts: ["/tmp/d1/task.log"],
            },
          },
        },
      }),
    );
    finishPrompt();
    for (let step = 0; step < 3; step += 1) {
      agent.files.set("/tmp/d1/task.log", "x".repeat(step + 1));
      await vi.advanceTimersByTimeAsync(20 * MINUTE);
      expect(turn.done).toBe(false);
    }
    await vi.advanceTimersByTimeAsync(15 * MINUTE);
    expect(turn).toEqual({ done: true, error: undefined });
    expect(statuses()[0]).toContain("made no progress for 30 minutes");
  });
});

describe("Pi", () => {
  const piAgent = (failResume = false) => {
    let resuming = failResume;
    agent.answer = (raw) => {
      const message = raw as Message;
      if (!message.id || message.type === "extension_ui_response") return undefined;
      const fail = resuming && message.type === "get_state";
      if (fail) resuming = false;
      return {
        type: "response",
        id: message.id,
        command: message.type,
        success: !fail,
        ...(fail ? { error: "no such session" } : { data: { sessionId: "pi-1" } }),
      };
    };
  };

  it("sends the option the user picked", async () => {
    piAgent();
    start(piAdapter.sendTurn);
    await flush();
    agent.push(
      JSON.stringify({
        type: "extension_ui_request",
        id: "ui-1",
        method: "select",
        title: "Deploy where?",
        options: ["production", "staging"],
      }),
    );
    await flush();
    const [asked] = ofType("question.asked");
    piAdapter.respondQuestion!(sessionId, asked!.requestId, {
      kind: "answered",
      answers: { "ui-1": ["1"] },
    });
    await flush();
    expect(sent().at(-1)).toEqual({
      type: "extension_ui_response",
      id: "ui-1",
      value: "staging",
    });
    await piAdapter.stopSession(sessionId);
  });

  it("says when it lost the conversation", async () => {
    piAgent(true);
    piAdapter.bindSession!(sessionId, "old", "/repo");
    start(piAdapter.sendTurn);
    await flush();
    expect(statuses()[0]).toContain("Pi could not restore the previous conversation");
    await piAdapter.stopSession(sessionId);
  });
});
