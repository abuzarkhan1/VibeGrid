import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hasLiveCatalog,
  modelsFor,
  resetHarnessModelOverlays,
} from "../../../../features/sessions/model/models";
import { getHarness } from "../../core/registry";

const mock = vi.hoisted(() => {
  const listeners = new Map<string, (line: string) => void>();
  const exits = new Map<string, (code: number | null) => void>();
  const stderrs = new Map<string, (line: string) => void>();
  return {
    listeners,
    exits,
    stderrs,
    sent: [] as Array<{
      id?: number;
      method?: string;
      params?: Record<string, unknown>;
    }>,
    failResolve: false,
    crashOnInit: false,
    sessionModelOptions: null as unknown[] | null,
    broadPaths: new Set<string>(),
    probeDir: vi.fn(async () => "/cache/vibegrid/probe/alysis"),
    spawn: vi.fn(async () => undefined),
    kill: vi.fn(async (id: string) => {
      listeners.delete(id);
      exits.delete(id);
      stderrs.delete(id);
    }),
  };
});

vi.mock("../../core/child", () => ({
  resolveAlysisBinary: async () => {
    if (mock.failResolve) throw new Error("alysis binary missing");
    return { path: "/fake/alysis", args: ["acp"] };
  },
  probeHarnessDir: mock.probeDir,
  spawnChild: mock.spawn,
  killChild: mock.kill,
  unwatchChild: (id: string) => {
    mock.listeners.delete(id);
    mock.exits.delete(id);
    mock.stderrs.delete(id);
  },
  watchChild: (
    id: string,
    onLine: (line: string) => void,
    onExit?: (code: number | null) => void,
    onStderr?: (line: string) => void,
  ) => {
    mock.listeners.set(id, onLine);
    if (onExit) mock.exits.set(id, onExit);
    if (onStderr) mock.stderrs.set(id, onStderr);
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
        if (mock.crashOnInit) {
          mock.stderrs.get(id)?.("ModuleNotFoundError: No module named 'alysis_code'");
          mock.exits.get(id)?.(1);
          return;
        }
        mock.listeners.get(id)?.(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: { protocolVersion: 1 },
          }),
        );
        return;
      }
      if (msg.method === "session/new") {
        const cwd = String(msg.params?.cwd ?? "");
        if (mock.broadPaths.has(cwd)) {
          mock.listeners.get(id)?.(
            JSON.stringify({
              jsonrpc: "2.0",
              id: msg.id,
              error: {
                code: -32603,
                message:
                  cwd === "/tmp"
                    ? "plain directory has many top-level entries"
                    : "home directory is a broad workspace",
              },
            }),
          );
          return;
        }
        mock.listeners.get(id)?.(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              sessionId: "alysis-sess-1",
              configOptions: [
                {
                  id: "model",
                  category: "model",
                  options: mock.sessionModelOptions ?? [
                    { value: "auto", name: "Auto" },
                    { value: "maxi", name: "Maxi" },
                  ],
                },
              ],
            },
          }),
        );
      }
    });
  },
}));

const { discoverAlysisModels, refreshAlysisCatalog } = await import(
  "./alysisCatalog"
);
const { alysisAdapter, ensureAlysisRegistered } = await import(
  "./alysisAdapter"
);

describe("alysis catalog and adapter", () => {
  beforeEach(() => {
    mock.listeners.clear();
    mock.exits.clear();
    mock.stderrs.clear();
    mock.sent.length = 0;
    mock.failResolve = false;
    mock.crashOnInit = false;
    mock.sessionModelOptions = null;
    mock.broadPaths.clear();
    mock.probeDir.mockClear();
    mock.spawn.mockClear();
    mock.kill.mockClear();
  });

  afterEach(() => {
    resetHarnessModelOverlays();
  });

  it("registers alysisAdapter on the harness registry", () => {
    ensureAlysisRegistered();
    ensureAlysisRegistered();
    expect(getHarness("alysis")).toBe(alysisAdapter);
    expect(alysisAdapter.id).toBe("alysis");
    expect(alysisAdapter.live).toBe(true);
    expect(alysisAdapter.canSteer).toBe(false);
    expect(alysisAdapter.refreshCatalog).toBe(refreshAlysisCatalog);
  });

  it("succeeds on repeated catalog probes using the backend probe directory", async () => {
    const first = await discoverAlysisModels();
    const second = await discoverAlysisModels();
    expect(first).toEqual([
      { id: "alysis:auto", harness: "alysis", nativeId: "auto", name: "Auto" },
      { id: "alysis:maxi", harness: "alysis", nativeId: "maxi", name: "Maxi" },
    ]);
    expect(second).toEqual(first);
    expect(mock.probeDir).toHaveBeenCalledTimes(2);
    expect(mock.probeDir).toHaveBeenCalledWith("alysis");
    expect(mock.kill).toHaveBeenCalledTimes(2);
    expect(
      mock.sent.find((message) => message.method === "initialize")?.params,
    ).toMatchObject({
      clientCapabilities: { _meta: { alysis: { aiSources: true } } },
    });
  });

  it("ignores degraded offline plan-only responses so live refresh can retry", async () => {
    mock.sessionModelOptions = [
      {
        group: "alysis",
        name: "Alysis",
        _meta: { alysis: { kind: "plan" } },
        options: [{ value: "auto", name: "Auto" }],
      },
    ];
    await refreshAlysisCatalog();
    expect(hasLiveCatalog("alysis")).toBe(false);

    mock.sessionModelOptions = [
      {
        group: "alysis",
        name: "Alysis",
        _meta: { alysis: { kind: "plan" } },
        options: [
          { value: "auto", name: "Auto" },
          { value: "deepseek-flash", name: "DeepSeek V4.1 Flash" },
        ],
      },
    ];
    await refreshAlysisCatalog();
    expect(hasLiveCatalog("alysis")).toBe(true);
    expect(modelsFor("alysis").map((model) => model.name)).toEqual([
      "Auto",
      "DeepSeek V4.1 Flash",
    ]);
  });

  it("falls back to the probe directory when a supplied cwd is rejected as broad", async () => {
    mock.broadPaths.add("/home/user");
    mock.broadPaths.add("/tmp");

    const fromHome = await discoverAlysisModels("/home/user");
    expect(fromHome.map((m) => m.id)).toEqual(["alysis:auto", "alysis:maxi"]);
    expect(
      mock.sent
        .filter((m) => m.method === "session/new")
        .map((m) => m.params?.cwd),
    ).toEqual(["/home/user", "/cache/vibegrid/probe/alysis"]);

    mock.sent.length = 0;
    const fromTmp = await discoverAlysisModels("/tmp");
    expect(fromTmp.map((m) => m.id)).toEqual(["alysis:auto", "alysis:maxi"]);
    expect(
      mock.sent
        .filter((m) => m.method === "session/new")
        .map((m) => m.params?.cwd),
    ).toEqual(["/tmp", "/cache/vibegrid/probe/alysis"]);
  });

  it("deduplicates concurrent refreshes and preserves prior models on error", async () => {
    await Promise.all([refreshAlysisCatalog(), refreshAlysisCatalog()]);
    expect(mock.spawn).toHaveBeenCalledOnce();
    expect(modelsFor("alysis").map((model) => model.id)).toContain("alysis:auto");

    mock.failResolve = true;
    await expect(refreshAlysisCatalog()).resolves.toBeUndefined();
    expect(modelsFor("alysis").map((model) => model.id)).toContain("alysis:auto");
  });

  it("surfaces probe stderr when the Alysis process exits unexpectedly", async () => {
    mock.crashOnInit = true;
    await expect(discoverAlysisModels()).rejects.toThrow(
      "No module named 'alysis_code'",
    );
  });
});
