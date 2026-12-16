import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HarnessEvent } from "../../core/types";

const sent: string[] = [];
let onLine: ((line: string) => void) | undefined;
let onExit: ((code: number | null) => void) | undefined;
const spawn = vi.fn(async () => undefined);
const kill = vi.fn(async () => {
  onExit?.(1);
});

vi.mock("../../core/child", () => ({
  resolveMinimaxBinary: async () => ({ path: "/fake/mcode", args: ["acp"] }),
  spawnChild: spawn,
  killChild: kill,
  unwatchChild: () => undefined,
  watchChild: (
    _id: string,
    line: (value: string) => void,
    exit?: (code: number | null) => void,
  ) => {
    onLine = line;
    onExit = exit;
  },
  writeChild: async (_id: string, line: string) => {
    sent.push(line);
  },
}));

const {
  runMinimaxTextPrompt,
  stopMinimaxTextPrompt,
} = await import("./minimaxText");
const { generateMinimaxSessionTitle } = await import("./minimaxTitle");
import {
  resetHarnessModelOverlays,
  setHarnessModelsForAccount,
} from "../../../../features/sessions/model/models";

function messages() {
  return sent.map((line) => JSON.parse(line) as Record<string, unknown>);
}

function outbound(method: string) {
  return messages().find((message) => message.method === method);
}

function reply(method: string, result: unknown, index = 0) {
  const request = messages().filter((message) => message.method === method)[
    index
  ];
  onLine?.(
    JSON.stringify({ jsonrpc: "2.0", id: request?.id, result }),
  );
}

function update(text: string) {
  onLine?.(
    JSON.stringify({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "mm_text",
        update: { sessionUpdate: "agent_message_chunk", content: text },
      },
    }),
  );
}

async function waitFor(predicate: () => boolean, label: string) {
  for (let index = 0; index < 200; index += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${label}`);
}

beforeEach(() => {
  sent.length = 0;
  onLine = undefined;
  onExit = undefined;
  spawn.mockClear();
  kill.mockClear();
  resetHarnessModelOverlays();
});

afterEach(async () => {
  await stopMinimaxTextPrompt();
});

it("runs an isolated MiniMax ACP prompt and merges streamed text", async () => {
  const events: HarnessEvent[] = [];
  const result = runMinimaxTextPrompt({
    cwd: "/repo",
    prompt: "question",
    onEvent: (event) => events.push(event),
  });

  await waitFor(() => !!outbound("initialize"), "initialize");
  reply("initialize", {});
  await waitFor(() => !!outbound("session/new"), "session/new");
  reply("session/new", {
    sessionId: "mm_text",
    configOptions: [{ id: "model", category: "model" }],
  });
  await waitFor(() => !!outbound("session/prompt"), "session/prompt");

  update("Hel");
  update("Hello");
  reply("session/prompt", { stopReason: "end_turn" });

  await expect(result).resolves.toBe("Hello");
  expect(events).toEqual([
    { type: "message.delta", text: "Hel" },
    { type: "message.delta", text: "lo" },
  ]);
  expect(spawn).toHaveBeenCalledWith(
    "vibegrid-minimax-text",
    "/fake/mcode",
    ["acp"],
    "/repo",
    { provider: "minimax", id: "default" },
    "minimax",
  );
  expect(kill).toHaveBeenCalledWith("vibegrid-minimax-text");
});

it("applies model and effort selection and rejects empty output", async () => {
  const result = runMinimaxTextPrompt({
    cwd: "/repo",
    model: "minimax:mm-1",
    modelSettings: { effort: "high" },
    prompt: "question",
  });

  await waitFor(() => !!outbound("initialize"), "initialize");
  reply("initialize", {});
  await waitFor(() => !!outbound("session/new"), "session/new");
  reply("session/new", {
    sessionId: "mm_text",
    configOptions: [
      { id: "model", category: "model", type: "select" },
      { id: "thinkingEffort", category: "thought_level", type: "select" },
    ],
  });
  await waitFor(
    () =>
      messages().filter((message) => message.method === "session/set_config_option")
        .length === 1,
    "model selection",
  );
  reply("session/set_config_option", {}, 0);
  await waitFor(
    () =>
      messages().filter((message) => message.method === "session/set_config_option")
        .length === 2,
    "effort selection",
  );
  reply("session/set_config_option", {}, 1);
  await waitFor(() => !!outbound("session/prompt"), "session/prompt");
  const options = messages().filter(
    (message) => message.method === "session/set_config_option",
  );
  expect(options.map((message) => message.params)).toEqual([
    { sessionId: "mm_text", configId: "model", value: "mm-1" },
    { sessionId: "mm_text", configId: "thinkingEffort", value: "high" },
  ]);
  reply("session/prompt", { stopReason: "end_turn" });

  await expect(result).rejects.toThrow("empty output");
});

it("cancels the isolated prompt when its signal aborts", async () => {
  const controller = new AbortController();
  const result = runMinimaxTextPrompt({
    cwd: "/repo",
    prompt: "question",
    signal: controller.signal,
  });

  await waitFor(() => !!outbound("initialize"), "initialize");
  reply("initialize", {});
  await waitFor(() => !!outbound("session/new"), "session/new");
  reply("session/new", { sessionId: "mm_text", configOptions: [] });
  await waitFor(() => !!outbound("session/prompt"), "session/prompt");
  controller.abort();

  await expect(result).rejects.toThrow("By-the-way request cancelled");
  expect(
    messages().some(
      (message) =>
        message.method === "session/cancel" &&
        (message.params as { sessionId?: string })?.sessionId === "mm_text",
    ),
  ).toBe(true);
});

it("falls back to the account catalog model when no model is requested", async () => {
  setHarnessModelsForAccount("minimax", "work", [
    {
      id: "minimax:mm-1",
      harness: "minimax",
      name: "MiniMax M1",
      nativeId: "mm-1",
    },
  ]);
  const result = runMinimaxTextPrompt({
    cwd: "/repo",
    providerAccountId: "work",
    prompt: "question",
  });
  await waitFor(() => !!outbound("initialize"), "initialize");
  reply("initialize", {});
  await waitFor(() => !!outbound("session/new"), "session/new");
  reply("session/new", {
    sessionId: "mm_text",
    configOptions: [{ id: "model", category: "model", type: "select" }],
  });
  await waitFor(
    () => !!outbound("session/set_config_option"),
    "model selection",
  );
  const selection = outbound("session/set_config_option");
  expect(selection?.params).toEqual({
    sessionId: "mm_text",
    configId: "model",
    value: "mm-1",
  });
  reply("session/set_config_option", {});
  await waitFor(() => !!outbound("session/prompt"), "session/prompt");
  update("Hello");
  reply("session/prompt", { stopReason: "end_turn" });
  await expect(result).resolves.toBe("Hello");
});

it("generates a MiniMax session title under the session's account", async () => {
  const result = generateMinimaxSessionTitle({
    sessionId: "session",
    cwd: "/repo",
    message: "fix the login bug",
    providerAccountId: "account-work",
  });

  await waitFor(() => !!outbound("initialize"), "initialize");
  reply("initialize", {});
  await waitFor(() => !!outbound("session/new"), "session/new");
  reply("session/new", { sessionId: "mm_text", configOptions: [] });
  await waitFor(() => !!outbound("session/prompt"), "session/prompt");
  update('{"title":"Fix login bug","workItem":null}');
  reply("session/prompt", { stopReason: "end_turn" });

  await expect(result).resolves.toEqual({
    title: "Fix login bug",
    workItem: null,
  });
  expect(spawn).toHaveBeenCalledWith(
    "vibegrid-minimax-text",
    "/fake/mcode",
    ["acp"],
    "/repo",
    { provider: "minimax", id: "account-work" },
    "minimax",
  );
});
