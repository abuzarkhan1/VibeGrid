import { describe, expect, it, vi } from "vitest";
import { createAcpHarness, type AcpHarnessProfile } from "./acpHarness";

const mock = vi.hoisted(() => {
  const listeners = new Map<string, (line: string) => void>();
  return {
    listeners,
    sent: [] as Array<{
      id?: number;
      method?: string;
      params?: Record<string, unknown>;
    }>,
    respond: null as
      | ((message: { id?: number; method?: string; params?: Record<string, unknown> }) => unknown)
      | null,
    spawn: vi.fn(async () => undefined),
    kill: vi.fn(async (id: string) => {
      listeners.delete(id);
    }),
  };
});

vi.mock("./child", () => ({
  spawnChild: mock.spawn,
  killChild: mock.kill,
  unwatchChild: (id: string) => {
    mock.listeners.delete(id);
  },
  watchChild: (
    id: string,
    onLine: (line: string) => void,
  ) => {
    mock.listeners.set(id, onLine);
  },
  writeChild: async (
    id: string,
    line: string,
  ) => {
    const message = JSON.parse(line) as {
      id?: number;
      method?: string;
      params?: Record<string, unknown>;
    };
    mock.sent.push(message);
    if (!message.method || message.id == null) return;
    const result = mock.respond?.(message);
    if (result === undefined) return;
    queueMicrotask(() => {
      if (result instanceof Error) {
        mock.listeners.get(id)?.(
          JSON.stringify({
            jsonrpc: "2.0",
            id: message.id,
            error: { code: -32000, message: result.message },
          }),
        );
        return;
      }
      mock.listeners.get(id)?.(
        JSON.stringify({ jsonrpc: "2.0", id: message.id, result }),
      );
    });
  },
}));

vi.mock("./acp", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./acp")>();
  return { ...actual, acpBrowserServers: async () => [] };
});

function profile(overrides: Partial<AcpHarnessProfile> = {}): AcpHarnessProfile {
  return {
    id: "alysis",
    label: "Alysis",
    authHelp: "Run alysis login",
    resolveBinary: async () => ({ path: "/fake/alysis", args: ["acp"] }),
    ...overrides,
  };
}

const modelOption = {
  id: "model",
  type: "select",
  currentValue: "maxi",
  options: [{ value: "auto", name: "Auto" }, { value: "maxi", name: "Maxi" }],
};

function turn(harness: ReturnType<typeof createAcpHarness>, text = "hi") {
  return harness.sendTurn({
    sessionId: "thread-1",
    cwd: "/work",
    model: "auto",
    runtimeMode: "supervised",
    text,
    onEvent: () => undefined,
  });
}

describe("ACP harness startup", () => {
  it("skips session/resume when the profile disables resume and loads with configOptions", async () => {
    mock.sent.length = 0;
    mock.respond = (message) => {
      if (message.method === "initialize") return { protocolVersion: 1 };
      if (message.method === "session/load") {
        return { sessionId: "acp-1", configOptions: [modelOption] };
      }
      if (message.method === "session/prompt") return { stopReason: "end_turn" };
      return {};
    };
    const harness = createAcpHarness(profile({ supportsResume: false }));
    harness.bindSession("thread-1", "acp-1", "/work");
    await turn(harness);
    expect(mock.sent.map((message) => message.method)).not.toContain("session/resume");
    const load = mock.sent.find((message) => message.method === "session/load");
    expect(load?.params).toEqual({
      sessionId: "acp-1",
      cwd: "/work",
      mcpServers: [],
    });
    expect(
      mock.sent.find((message) => message.method === "session/set_config_option")?.params,
    ).toMatchObject({
      sessionId: "acp-1",
      configId: "model",
      value: "auto",
    });
  });

  it("prefers session/resume and falls back to session/load when resume fails", async () => {
    mock.sent.length = 0;
    mock.respond = (message) => {
      if (message.method === "initialize") return { protocolVersion: 1 };
      if (message.method === "session/resume") return new Error("resume unsupported");
      if (message.method === "session/load") {
        return { sessionId: "acp-1", configOptions: [modelOption] };
      }
      if (message.method === "session/prompt") return { stopReason: "end_turn" };
      return {};
    };
    const harness = createAcpHarness(profile());
    harness.bindSession("thread-1", "acp-1", "/work");
    await turn(harness);
    expect(mock.sent.map((message) => message.method)).toEqual(
      expect.arrayContaining(["session/resume", "session/load"]),
    );
    expect(
      mock.sent.findIndex((message) => message.method === "session/resume"),
    ).toBeLessThan(
      mock.sent.findIndex((message) => message.method === "session/load"),
    );
  });

  it("recovers a bound session when session/load returns an empty result", async () => {
    mock.sent.length = 0;
    mock.respond = (message) => {
      if (message.method === "initialize") return { protocolVersion: 1 };
      if (message.method === "session/resume") return new Error("resume unsupported");
      if (message.method === "session/load") return {};
      if (message.method === "session/prompt") return { stopReason: "end_turn" };
      return {};
    };
    const harness = createAcpHarness(profile({ supportsResume: false }));
    harness.bindSession("thread-1", "acp-1", "/work");
    await turn(harness);
    expect(mock.sent.map((message) => message.method)).toContain("session/load");
    expect(mock.sent.find((message) => message.method === "session/set_mode")?.params)
      .toMatchObject({ sessionId: "acp-1" });
  });

  it("still rejects planning when a loaded session does not advertise modes", async () => {
    mock.sent.length = 0;
    mock.respond = (message) => {
      if (message.method === "initialize") return { protocolVersion: 1 };
      if (message.method === "session/load") return {};
      return {};
    };
    const harness = createAcpHarness(profile({ supportsResume: false }));
    harness.bindSession("thread-1", "acp-1", "/work");
    await expect(
      harness.sendTurn({
        sessionId: "thread-1",
        cwd: "/work",
        model: "auto",
        runtimeMode: "supervised",
        intent: "plan",
        text: "hi",
        onEvent: () => undefined,
      }),
    ).rejects.toThrow("safe permission mode");
  });

  it("honors a profile-specific initialize timeout", async () => {
    mock.sent.length = 0;
    mock.respond = () => undefined;
    const harness = createAcpHarness(profile({ initializeTimeoutMs: 20 }));
    await expect(turn(harness)).rejects.toThrow(/initialize timed out/);
  });
});
