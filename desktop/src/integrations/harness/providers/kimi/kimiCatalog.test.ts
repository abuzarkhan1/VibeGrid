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
  resolveKimiBinary: async () => {
    if (mock.failResolve) throw new Error("kimi binary missing");
    return { path: "/fake/kimi", args: ["acp"] };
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
              sessionId: `kimi-sess-${count}`,
              configOptions: [
                {
                  id: "model",
                  category: "model",
                  options: [{ value: "k2.5", name: "Kimi K2.5" }],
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
  createKimiTerminalConversations,
  discoverKimiModels,
  refreshKimiCatalog,
} = await import("./kimiCatalog");
const { ensureKimiRegistered, kimiAdapter } = await import("./kimiAdapter");

describe("kimi catalog and adapter", () => {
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

  it("registers kimiAdapter idempotently on the harness registry", () => {
    ensureKimiRegistered();
    ensureKimiRegistered();
    expect(getHarness("kimi")).toBe(kimiAdapter);
    expect(kimiAdapter.id).toBe("kimi");
    expect(kimiAdapter.live).toBe(true);
    expect(kimiAdapter.canSteer).toBe(false);
    expect(kimiAdapter.refreshCatalog).toBe(refreshKimiCatalog);
  });

  it("discovers live kimi models and advertises configOptions capability", async () => {
    const models = await discoverKimiModels("/repo");
    expect(models).toEqual([
      {
        id: "kimi:k2.5",
        harness: "kimi",
        nativeId: "k2.5",
        name: "Kimi K2.5",
      },
    ]);
    const init = mock.sent.find((m) => m.method === "initialize");
    expect(init?.params?.clientCapabilities).toMatchObject({
      session: { configOptions: { boolean: {} } },
    });
    expect(mock.kill).toHaveBeenCalledOnce();
  });

  it("populates the catalog, deduplicates concurrent refreshes, and preserves prior models on error", async () => {
    await Promise.all([refreshKimiCatalog(), refreshKimiCatalog()]);
    expect(mock.spawn).toHaveBeenCalledOnce();
    expect(modelsFor("kimi").map((model) => model.id)).toContain("kimi:k2.5");

    mock.failResolve = true;
    await expect(refreshKimiCatalog()).resolves.toBeUndefined();
    expect(modelsFor("kimi").map((model) => model.id)).toContain("kimi:k2.5");
  });

  it("allocates terminal conversation IDs and returns partial results on later error", async () => {
    mock.failSessionNewAfter = 1;
    const ids = await createKimiTerminalConversations(
      "/fake/kimi",
      "/repo",
      3,
      () => true,
    );
    expect(ids).toEqual(["kimi-sess-1"]);
  });
});
