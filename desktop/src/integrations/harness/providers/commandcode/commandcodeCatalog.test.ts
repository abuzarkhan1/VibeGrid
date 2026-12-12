import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  modelsFor,
  resetHarnessModelOverlays,
} from "../../../../features/sessions/model/models";
import { getHarness } from "../../core/registry";

const mock = vi.hoisted(() => {
  const listeners = new Map<string, (line: string) => void>();
  return {
    listeners,
    sent: [] as Array<{ id?: number; method?: string; params?: Record<string, unknown> }>,
    failResolve: false,
    failSessionNewAfter: 0,
    spawn: vi.fn(async () => undefined),
    kill: vi.fn(async () => undefined),
  };
});

vi.mock("../../../../platform/tauri/fs", () => ({
  homeDir: async () => "/home/test",
}));

vi.mock("../../core/child", () => ({
  resolveCommandcodeBinary: async () => {
    if (mock.failResolve) throw new Error("commandcode binary missing");
    return { path: "/fake/commandcode", args: ["acp"] };
  },
  spawnChild: mock.spawn,
  killChild: mock.kill,
  unwatchChild: (id: string) => {
    mock.listeners.delete(id);
  },
  watchChild: (id: string, onLine: (line: string) => void) => {
    mock.listeners.set(id, onLine);
  },
  writeChild: async (id: string, line: string) => {
    const msg = JSON.parse(line) as {
      id?: number;
      method?: string;
      params?: Record<string, unknown>;
    };
    mock.sent.push(msg);
    if (!msg.method || msg.id == null) return;
    queueMicrotask(() => {
      if (msg.method === "initialize") {
        mock.listeners.get(id)?.(
          JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } }),
        );
        return;
      }
      if (msg.method === "session/new") {
        const count = mock.sent.filter((m) => m.method === "session/new").length;
        if (mock.failSessionNewAfter > 0 && count > mock.failSessionNewAfter) {
          mock.listeners.get(id)?.(
            JSON.stringify({
              jsonrpc: "2.0",
              id: msg.id,
              error: { code: -32000, message: "session limit" },
            }),
          );
          return;
        }
        mock.listeners.get(id)?.(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              sessionId: `cc-sess-${count}`,
              configOptions: [
                {
                  id: "model",
                  category: "model",
                  options: [{ value: "cc-1", name: "CommandCode One" }],
                },
              ],
            },
          }),
        );
      }
    });
  },
}));

const {
  createCommandcodeTerminalConversations,
  discoverCommandcodeModels,
  refreshCommandcodeCatalog,
} = await import("./commandcodeCatalog");
const { commandcodeAdapter, ensureCommandcodeRegistered } = await import(
  "./commandcodeAdapter"
);

describe("commandcode catalog and adapter", () => {
  beforeEach(() => {
    mock.listeners.clear();
    mock.sent.length = 0;
    mock.failResolve = false;
    mock.failSessionNewAfter = 0;
    mock.spawn.mockClear();
    mock.kill.mockClear();
  });

  afterEach(() => {
    resetHarnessModelOverlays();
  });

  it("registers commandcodeAdapter independently on the harness registry", () => {
    ensureCommandcodeRegistered();
    ensureCommandcodeRegistered();
    expect(getHarness("commandcode")).toBe(commandcodeAdapter);
    expect(commandcodeAdapter.id).toBe("commandcode");
    expect(commandcodeAdapter.live).toBe(true);
    expect(commandcodeAdapter.canSteer).toBe(false);
    expect(commandcodeAdapter.refreshCatalog).toBe(refreshCommandcodeCatalog);
  });

  it("discovers models under the commandcode prefix only", async () => {
    const models = await discoverCommandcodeModels("/repo");
    expect(models).toEqual([
      {
        id: "commandcode:cc-1",
        harness: "commandcode",
        nativeId: "cc-1",
        name: "CommandCode One",
      },
    ]);
    expect(mock.kill).toHaveBeenCalledOnce();
  });

  it("populates the catalog, deduplicates concurrent refreshes, and preserves prior models on error", async () => {
    await Promise.all([
      refreshCommandcodeCatalog(),
      refreshCommandcodeCatalog(),
    ]);
    expect(mock.spawn).toHaveBeenCalledOnce();
    expect(modelsFor("commandcode").map((model) => model.id)).toContain(
      "commandcode:cc-1",
    );

    mock.failResolve = true;
    await expect(refreshCommandcodeCatalog()).resolves.toBeUndefined();
    expect(modelsFor("commandcode").map((model) => model.id)).toContain(
      "commandcode:cc-1",
    );
  });

  it("allocates terminal conversation IDs and stops cleanly on later error", async () => {
    mock.failSessionNewAfter = 1;
    const ids = await createCommandcodeTerminalConversations(
      "/fake/commandcode",
      "/repo",
      3,
      () => true,
    );
    expect(ids).toEqual(["cc-sess-1"]);
  });
});
