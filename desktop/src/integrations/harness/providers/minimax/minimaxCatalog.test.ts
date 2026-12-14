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
  resolveMinimaxBinary: async () => {
    if (mock.failResolve) throw new Error("minimax binary missing");
    return { path: "/fake/mcode", args: ["acp"] };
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
              sessionId: `mm-sess-${count}`,
              configOptions: [
                {
                  id: "model",
                  category: "model",
                  options: [{ value: "mm-1", name: "MiniMax M1" }],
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
  createMinimaxTerminalConversations,
  discoverMinimaxModels,
  refreshMinimaxCatalog,
} = await import("./minimaxCatalog");
const { minimaxAdapter, ensureMinimaxRegistered } = await import(
  "./minimaxAdapter"
);

describe("minimax catalog and adapter", () => {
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

  it("registers minimaxAdapter independently on the harness registry", () => {
    ensureMinimaxRegistered();
    ensureMinimaxRegistered();
    expect(getHarness("minimax")).toBe(minimaxAdapter);
    expect(minimaxAdapter.id).toBe("minimax");
    expect(minimaxAdapter.live).toBe(true);
    expect(minimaxAdapter.canSteer).toBe(false);
    expect(minimaxAdapter.refreshCatalog).toBe(refreshMinimaxCatalog);
  });

  it("discovers models under the minimax prefix only", async () => {
    const models = await discoverMinimaxModels("/repo");
    expect(models).toEqual([
      {
        id: "minimax:mm-1",
        harness: "minimax",
        nativeId: "mm-1",
        name: "MiniMax M1",
      },
    ]);
    expect(mock.kill).toHaveBeenCalledOnce();
  });

  it("populates the catalog, deduplicates concurrent refreshes, and preserves prior models on error", async () => {
    await Promise.all([refreshMinimaxCatalog(), refreshMinimaxCatalog()]);
    expect(mock.spawn).toHaveBeenCalledOnce();
    expect(modelsFor("minimax").map((model) => model.id)).toContain(
      "minimax:mm-1",
    );

    mock.failResolve = true;
    await expect(refreshMinimaxCatalog()).resolves.toBeUndefined();
    expect(modelsFor("minimax").map((model) => model.id)).toContain(
      "minimax:mm-1",
    );
  });

  it("allocates terminal conversation IDs and stops cleanly on later error", async () => {
    mock.failSessionNewAfter = 1;
    const ids = await createMinimaxTerminalConversations(
      "/fake/mcode",
      "/repo",
      3,
      () => true,
    );
    expect(ids).toEqual(["mm-sess-1"]);
  });
});
