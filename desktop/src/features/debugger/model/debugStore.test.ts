// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

const { handlers, calls } = vi.hoisted(() => ({
  handlers: {} as Record<string, (args: unknown) => unknown>,
  calls: [] as { command: string; args: unknown }[],
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args?: unknown) => {
    calls.push({ command, args });
    const handler = handlers[command];
    if (!handler) throw new Error(`Unhandled invoke: ${command}`);
    return handler(args);
  },
}));

import {
  getDebugStore,
  resetDebugStores,
} from "./debugStore";

const emptySnapshot = {
  sessionId: "s1",
  sequence: 0,
  terminated: false,
  connections: [],
  events: [],
};

beforeEach(() => {
  for (const key of Object.keys(handlers)) delete handlers[key];
  calls.length = 0;
  resetDebugStores();
  vi.useFakeTimers();
  return () => vi.useRealTimers();
});

const readyRoot = {
  sessionId: "s1",
  sequence: 1,
  terminated: false,
  connections: [{ id: "root", name: "Node.js", ready: true }],
  events: [],
};

async function startRunning(store: ReturnType<typeof getDebugStore>) {
  handlers.debug_start = () => ({ sessionId: "s1" });
  let snapshot = readyRoot;
  handlers.debug_poll = () => snapshot;
  await store.start(
    { request: "launch", program: "src/index.ts", args: [], port: 0, stopOnEntry: false },
    "/repo",
  );
  expect(store.getSnapshot().phase).toBe("running");
  // Advance one poll cycle; the snapshot provider is updated by the caller.
  return {
    setSnapshot(next: typeof emptySnapshot) {
      snapshot = next;
    },
  };
}

describe("debugStore", () => {
  it("starts a session, polls events, and assembles the paused stack", async () => {
    const store = getDebugStore("/repo");
    const fixture = await startRunning(store);

    handlers.debug_action = ({ input }: { input: { action: string } }) => {
      const { action } = input;
      if (action === "threads")
        return { threads: [{ id: 7, name: "main" }] };
      if (action === "stackTrace")
        return {
          frames: [
            {
              id: 11,
              name: "main",
              line: 3,
              column: 1,
              sourceName: "index.ts",
              relativePath: "src/index.ts",
            },
          ],
        };
      if (action === "scopes")
        return {
          scopes: [{ name: "Local", variablesReference: 100, expensive: false }],
        };
      throw new Error(`unexpected action ${action}`);
    };
    fixture.setSnapshot({
      sessionId: "s1",
      sequence: 2,
      terminated: false,
      connections: [{ id: "root", name: "Node.js", ready: true }],
      events: [
        {
          id: 2,
          connectionId: "root",
          event: "stopped",
          text: "breakpoint",
          threadId: 7,
        },
      ],
    });
    await vi.advanceTimersByTimeAsync(300);

    const state = store.getSnapshot();
    expect(state.phase).toBe("paused");
    expect(state.connectionId).toBe("root");
    expect(state.threadId).toBe(7);
    expect(state.frames).toHaveLength(1);
    expect(state.frames[0]?.relativePath).toBe("src/index.ts");
    expect(state.scopes).toHaveLength(1);
  });

  it("sends breakpoints at launch and applies verified results mid-session", async () => {
    const store = getDebugStore("/repo");
    handlers.debug_start = () => ({ sessionId: "s1" });
    let snapshot = readyRoot;
    handlers.debug_poll = () => snapshot;
    handlers.debug_action = ({ input }: { input: { action: string } }) => {
      const { action } = input;
      if (action === "setBreakpoints")
        return { breakpoints: [{ verified: true, line: 5, message: "" }] };
      if (action === "threads") return { threads: [{ id: 1, name: "main" }] };
      if (action === "stackTrace") return { frames: [] };
      if (action === "scopes") return { scopes: [] };
      return {};
    };
    store.toggleBreakpoint("src/index.ts", 5);
    expect(store.getSnapshot().breakpoints).toHaveLength(1);

    const startPromise = store.start(
      { request: "launch", program: "src/index.ts", args: [], port: 0, stopOnEntry: false },
      "/repo",
    );
    await vi.advanceTimersByTimeAsync(0);
    await startPromise;

    const startCall = calls.find((call) => call.command === "debug_start");
    expect(startCall).toMatchObject({
      args: {
        input: {
          cwd: "/repo",
          program: "src/index.ts",
          breakpoints: [{ relativePath: "src/index.ts", line: 5 }],
        },
      },
    });

    store.toggleBreakpoint("src/index.ts", 9);
    await vi.advanceTimersByTimeAsync(0);
    const setCall = calls.find(
      (call) =>
        call.command === "debug_action" &&
        (call.args as { input: { action: string } }).input.action === "setBreakpoints",
    );
    expect(setCall).toBeTruthy();
    expect(
      (setCall!.args as { input: { breakpoints: { line: number }[] } }).input
        .breakpoints,
    ).toHaveLength(2);
    // The verified lines replace the pending set in state.
    expect(store.getSnapshot().breakpoints).toHaveLength(2);
  });

  it("evaluates console expressions into the output log", async () => {
    const store = getDebugStore("/repo");
    const fixture = await startRunning(store);
    fixture.setSnapshot({
      sessionId: "s1",
      sequence: 2,
      terminated: false,
      connections: [{ id: "root", name: "Node.js", ready: true }],
      events: [
        {
          id: 2,
          connectionId: "root",
          event: "stopped",
          text: "breakpoint",
          threadId: 7,
        },
      ],
    });
    handlers.debug_action = ({ input }: { input: { action: string } }) => {
      const { action } = input;
      if (action === "threads") return { threads: [{ id: 7, name: "main" }] };
      if (action === "stackTrace") return { frames: [] };
      if (action === "scopes") return { scopes: [] };
      if (action === "evaluate")
        return { evaluation: { name: "1+1", value: "2", variablesReference: 0 } };
      throw new Error(`unexpected action ${action}`);
    };
    await vi.advanceTimersByTimeAsync(300);
    await store.console("1+1");
    const output = store.getSnapshot().output.join("");
    expect(output).toContain("> 1+1\n");
    expect(output).toContain("2\n");
  });

  it("stops the session through disconnect", async () => {
    const store = getDebugStore("/repo");
    await startRunning(store);
    handlers.debug_action = () => ({});
    await store.stop();
    expect(store.getSnapshot().phase).toBe("ended");
    const disconnect = calls.find(
      (call) =>
        call.command === "debug_action" &&
        (call.args as { input: { action: string } }).input.action === "disconnect",
    );
    expect(disconnect).toBeTruthy();
  });

  it("ends the session after four consecutive poll failures", async () => {
    const store = getDebugStore("/repo");
    await startRunning(store);
    handlers.debug_poll = () => {
      throw new Error("down");
    };
    await vi.advanceTimersByTimeAsync(1_000);
    expect(store.getSnapshot().phase).toBe("running");
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    const state = store.getSnapshot();
    expect(state.phase).toBe("ended");
    expect(state.error).toContain("Lost the debug connection");
  });

  it("keeps one store per project and rejects double launches", async () => {
    const first = getDebugStore("/repo/a");
    const second = getDebugStore("/repo/a");
    expect(first).toBe(second);
    expect(getDebugStore("/repo/b")).not.toBe(first);
    handlers.debug_start = () => ({ sessionId: "s1" });
    handlers.debug_poll = () => readyRoot;
    await first.start(
      { request: "launch", program: "a.ts", args: [], port: 0, stopOnEntry: false },
      "/repo/a",
    );
    await expect(
      first.start(
        { request: "launch", program: "b.ts", args: [], port: 0, stopOnEntry: false },
        "/repo/a",
      ),
    ).rejects.toThrow("already running");
  });
});
