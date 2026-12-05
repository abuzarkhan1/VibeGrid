import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  request: vi.fn(),
  resolveBinary: vi.fn(),
  spawnChild: vi.fn(),
  killChild: vi.fn(),
  frames: [] as Array<(record: Record<string, unknown>) => void>,
}));

vi.mock("../../core/child", () => ({
  killChild: mocks.killChild,
  resolveOmpBinary: vi.fn(),
  resolvePiBinary: mocks.resolveBinary,
  spawnChild: mocks.spawnChild,
  unwatchChild: vi.fn(),
  watchChild: vi.fn(),
  writeChild: vi.fn(),
}));

vi.mock("./piClient", () => ({
  PiRpc: class {
    constructor(
      _sessionId: string,
      onFrame: (record: Record<string, unknown>) => void,
    ) {
      mocks.frames.push(onFrame);
    }

    request = mocks.request;
    close = mocks.close;
    pushLine = vi.fn();
  },
}));

import {
  bindPiSession,
  compactPiContext,
  forkPiFromTurn,
  stopPiSession,
} from "./pi";
import type { HarnessEvent } from "../../core/types";

describe("Pi live session", () => {
  beforeEach(() => {
    mocks.close.mockReset();
    mocks.request.mockReset();
    mocks.resolveBinary.mockReset();
    mocks.spawnChild.mockReset();
    mocks.killChild.mockReset();
    mocks.frames.length = 0;
    mocks.resolveBinary.mockResolvedValue({ path: "/fake/pi" });
    mocks.spawnChild.mockResolvedValue(undefined);
    mocks.killChild.mockResolvedValue(undefined);
    mocks.request.mockImplementation(
      async (command: Record<string, unknown>) => {
        if (command.type === "get_state") {
          return {
            data: {
              sessionId: "pi_session",
              model: { contextWindow: 200_000 },
            },
          };
        }
        if (command.type === "compact") {
          return { data: { estimatedTokensAfter: 32_000 } };
        }
        return { data: {} };
      },
    );
  });

  it("publishes the resolved Pi default model for provider usage", async () => {
    mocks.request.mockImplementation(
      async (command: Record<string, unknown>) => {
        if (command.type === "get_state")
          return {
            data: {
              sessionId: "pi_default",
              model: {
                provider: "openai-codex",
                id: "gpt-5.4",
                contextWindow: 200_000,
              },
            },
          };
        return { data: {} };
      },
    );
    const events: HarnessEvent[] = [];
    await compactPiContext({
      sessionId: "pi-default",
      cwd: "/repo",
      model: "pi:default",
      runtimeMode: "supervised",
      onEvent: (event) => events.push(event),
    });
    expect(events).toContainEqual({
      type: "session.configChanged",
      model: "pi:openai-codex/gpt-5.4",
    });
    await stopPiSession("pi-default");
  });

  it("does not publish an intermediate default when explicit model selection fails", async () => {
    mocks.request.mockImplementation(
      async (command: Record<string, unknown>) => {
        if (command.type === "get_state")
          return {
            data: {
              sessionId: "pi_explicit",
              model: {
                provider: "anthropic",
                id: "claude-sonnet-5",
                contextWindow: 200_000,
              },
            },
          };
        if (command.type === "set_model") throw new Error("Model unavailable");
        return { data: {} };
      },
    );
    const events: HarnessEvent[] = [];
    await expect(
      compactPiContext({
        sessionId: "pi-explicit",
        cwd: "/repo",
        model: "pi:openai-codex/gpt-5.4",
        runtimeMode: "supervised",
        onEvent: (event) => events.push(event),
      }),
    ).rejects.toThrow("Model unavailable");
    expect(
      events.filter((event) => event.type === "session.configChanged"),
    ).toEqual([]);
    expect(mocks.request).toHaveBeenCalledWith({
      type: "set_model",
      provider: "openai-codex",
      modelId: "gpt-5.4",
    });
    await stopPiSession("pi-explicit");
  });

  it("uses the compact RPC command and publishes the post-compact estimate", async () => {
    const events: HarnessEvent[] = [];

    await compactPiContext({
      sessionId: "pi-compact",
      cwd: "/repo",
      model: "pi:default",
      runtimeMode: "supervised",
      onEvent: (event) => events.push(event),
    });

    expect(mocks.request).toHaveBeenCalledWith(
      { type: "compact" },
      30 * 60_000,
    );
    expect(events).toContainEqual({
      type: "context",
      used: 32_000,
      window: 200_000,
    });
    await stopPiSession("pi-compact");
  });

  it("publishes readable Ponytail status and extension notifications", async () => {
    const events: HarnessEvent[] = [];
    await compactPiContext({
      sessionId: "pi-ansi",
      cwd: "/repo",
      model: "pi:default",
      runtimeMode: "supervised",
      onEvent: (event) => events.push(event),
    });
    const frame = mocks.frames[0]!;
    frame({
      type: "extension_ui_request",
      id: "ponytail-status",
      method: "setStatus",
      statusKey: "ponytail",
      statusText:
        "\u001b[38;5;241m○\u001b[39m \u001b[38;5;244mponytail:\u001b[39m \u001b[38;5;188m⚡ FULL\u001b[0m",
    });
    frame({
      type: "extension_ui_request",
      id: "plugin-notify",
      method: "notify",
      message: "\u001b[32mPlugin ready\u001b[0m",
    });
    frame({
      type: "extension_ui_request",
      id: "empty-status",
      method: "setStatus",
      statusText: "\u001b[0m",
    });
    expect(events.filter((event) => event.type === "status")).toEqual([
      { type: "status", key: "ponytail", text: "○ ponytail: ⚡ FULL" },
      { type: "status", text: "Plugin ready" },
    ]);
    await stopPiSession("pi-ansi");
  });

  it("clears empty todo snapshots only after successful completion", async () => {
    const events: HarnessEvent[] = [];
    await compactPiContext({
      sessionId: "pi-todos",
      cwd: "/repo",
      model: "pi:default",
      runtimeMode: "supervised",
      onEvent: (event) => events.push(event),
    });
    const frame = mocks.frames[0]!;
    const streamTodo = (id: string, contentIndex: number) => {
      frame({
        type: "message_update",
        assistantMessageEvent: {
          type: "toolcall_start",
          id,
          toolName: "todowrite",
          contentIndex,
        },
      });
      frame({
        type: "message_update",
        assistantMessageEvent: {
          type: "toolcall_delta",
          contentIndex,
          delta: '{"todos":[]}',
        },
      });
    };

    streamTodo("todo_success", 0);
    frame({
      type: "tool_execution_end",
      toolCallId: "todo_success",
      isError: false,
    });
    streamTodo("todo_failed", 1);
    frame({
      type: "tool_execution_end",
      toolCallId: "todo_failed",
      isError: true,
    });

    expect(events.filter((event) => event.type === "tasks.updated")).toEqual([
      { type: "tasks.updated", items: [] },
      { type: "tasks.updated", items: [], clear: true },
      { type: "tasks.updated", items: [] },
      { type: "tasks.updated", items: [] },
    ]);
    await stopPiSession("pi-todos");
  });

  it("publishes animated extension status as one keyed slot", async () => {
    const events: HarnessEvent[] = [];
    await compactPiContext({
      sessionId: "pi-caveman",
      cwd: "/repo",
      model: "pi:default",
      runtimeMode: "supervised",
      onEvent: (event) => events.push(event),
    });
    const frame = mocks.frames[0]!;
    for (const [id, statusText] of [
      ["frame-1", "⠋ \u001b[2mcaveman level: \u001b[0mULTRA"],
      ["frame-2", "⠙ \u001b[2mcaveman level: \u001b[0mULTRA"],
      ["clear", ""],
    ]) {
      frame({
        type: "extension_ui_request",
        id,
        method: "setStatus",
        statusKey: "caveman",
        statusText,
      });
    }
    expect(events.filter((event) => event.type === "status")).toEqual([
      { type: "status", key: "caveman", text: "⠋ caveman level: ULTRA" },
      { type: "status", key: "caveman", text: "⠙ caveman level: ULTRA" },
      { type: "status", key: "caveman", text: "" },
    ]);
    await stopPiSession("pi-caveman");
  });
});

describe("Pi fork from turn", () => {
  let forked: boolean;
  let forkEntryId: string | undefined;

  beforeEach(() => {
    forked = false;
    forkEntryId = undefined;
    mocks.close.mockReset();
    mocks.request.mockReset();
    mocks.resolveBinary.mockReset();
    mocks.spawnChild.mockReset();
    mocks.killChild.mockReset();
    mocks.frames.length = 0;
    mocks.resolveBinary.mockResolvedValue({ path: "/fake/pi" });
    mocks.spawnChild.mockResolvedValue(undefined);
    mocks.killChild.mockResolvedValue(undefined);
    mocks.request.mockImplementation(
      async (command: Record<string, unknown>) => {
        if (command.type === "get_state") {
          return {
            data: {
              sessionId: forked ? "pi_forked" : "pi_original",
              model: { contextWindow: 200_000 },
            },
          };
        }
        if (command.type === "get_fork_messages") {
          return {
            data: {
              messages: [
                { entryId: "e1", text: "hello" },
                { entryId: "e2", text: "world" },
              ],
            },
          };
        }
        if (command.type === "fork") {
          forkEntryId = command.entryId as string;
          forked = true;
          return { data: {} };
        }
        return { data: {} };
      },
    );
  });

  const forkInput = (turnText: string, sessionId = "thread-1") => ({
    sessionId,
    cwd: "/repo",
    model: "pi:default",
    runtimeMode: "supervised" as const,
    turnText,
    onEvent: () => {},
  });

  it("forks at the matched turn on a disposable child, leaving the original untouched", async () => {
    bindPiSession("thread-1", "pi_original", "/repo");

    const result = await forkPiFromTurn(forkInput("hello"));

    expect(result).toEqual({ providerSessionId: "pi_forked" });
    expect(forkEntryId).toBe("e1");
    // The original thread never spawns or kills a child; only the disposable does.
    expect(
      mocks.spawnChild.mock.calls.every((call) => call[0] !== "thread-1"),
    ).toBe(true);
    expect(
      mocks.spawnChild.mock.calls.some((call) =>
        String(call[0]).startsWith("thread-1__fork__"),
      ),
    ).toBe(true);
    expect(
      mocks.killChild.mock.calls.some((call) =>
        String(call[0]).startsWith("thread-1__fork__"),
      ),
    ).toBe(true);
  });

  it("rejects an unmatched turn and still cleans up the disposable child", async () => {
    bindPiSession("thread-1", "pi_original", "/repo");

    await expect(forkPiFromTurn(forkInput("absent"))).rejects.toThrow(
      "Could not locate this turn in the provider history",
    );

    expect(forkEntryId).toBeUndefined();
    expect(
      mocks.killChild.mock.calls.some((call) =>
        String(call[0]).startsWith("thread-1__fork__"),
      ),
    ).toBe(true);
  });

  it("refuses to fork without a saved provider session", async () => {
    await expect(forkPiFromTurn(forkInput("hello", "unknown"))).rejects.toThrow(
      "The conversation has no saved provider session to fork",
    );
    expect(mocks.spawnChild).not.toHaveBeenCalled();
  });
});
