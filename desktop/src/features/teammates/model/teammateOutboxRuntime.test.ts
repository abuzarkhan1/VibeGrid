// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { createTeammateOutboxRuntime } from "./teammateOutboxRuntime";
import type { TeammateDelegation, TeammateOutboxItem, TeammateProfile } from "./types";
import type { Session } from "../../sessions/model/session";

const tauriInvoke = vi.mocked(invoke);

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => undefined),
  isTauri: () => false,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

function profile(overrides: Partial<TeammateProfile> = {}): TeammateProfile {
  return {
    id: "tm-1",
    kind: "specialist",
    name: "Frontend",
    role: "UI",
    mascot: { shape: "clover", color: "#2fb36b" },
    scope: { projects: ["/repo/web"], paths: [] },
    chatModelSelection: { harness: "codex", model: "gpt-5" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: true,
    sessionId: "sess-1",
    status: "idle",
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    instructions: "",
    memory: "",
    rules: [],
    ...overrides,
  };
}

function delegation(overrides: Partial<TeammateDelegation> = {}): TeammateDelegation {
  const now = Date.now();
  return {
    delegationId: "d-1",
    requestId: "r-1",
    rootId: "d-1",
    depth: 1,
    chain: ["main", "tm-1"],
    fromTeammateId: "main",
    fromSessionId: "sess-main",
    toTeammateId: "tm-1",
    toSessionId: "sess-1",
    messageId: "m-1",
    brief: "Check layout",
    sourceMessages: [],
    humanRooted: true,
    state: "sent",
    taskIds: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function item(overrides: Partial<TeammateOutboxItem> = {}): TeammateOutboxItem {
  return {
    requestKey: "key-1",
    teammateId: "tm-1",
    sessionId: "sess-1",
    kind: "watch",
    prompt: "Run the watch",
    payload: { watchId: "w-1" },
    createdAt: 100,
    ...overrides,
  };
}

describe("createTeammateOutboxRuntime", () => {
  let sessionSeq = 0;
  const fakeSession = (id: string): Session =>
    ({ id, cwd: "/repo/web" }) as unknown as Session;

  const makeBridge = (submitImpl?: (...args: any[]) => unknown) => {
    sessionSeq += 1;
    return {
      submit: vi.fn(submitImpl ?? ((...args: any[]) => {
        const opts = args[3] as { onSettled?: (o: unknown) => void } | undefined;
        queueMicrotask(() => opts?.onSettled?.({ status: "completed", text: "All good" }));
        return true;
      })),
      ensureSession: vi.fn(async (p: TeammateProfile) => fakeSession(p.sessionId || `s-${sessionSeq}`)),
    };
  };

  beforeEach(() => {
    tauriInvoke.mockReset();
    tauriInvoke.mockResolvedValue(undefined as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("dispatches a watch item, records outcome and completes the outbox row", async () => {
    const bridge = makeBridge();
    const invokeFn = vi.fn(async (cmd: string) =>
      cmd === "teammates_claim_outbox" ? [{...item(),payload:{watchId:"w-1",modelOverride:"watch-model"}}] : undefined,
    );
    const rt = createTeammateOutboxRuntime({
      invokeFn,
      getBridge: () => bridge,
      getState: () => ({ profiles: [profile()], delegations: [] }),
      pumpIntervalMs: 10_000_000,
    });
    try {
      await rt.pump();
      await rt.idle();
      expect(bridge.submit).toHaveBeenCalledTimes(1);
      expect(bridge.submit.mock.calls[0]![3]).toMatchObject({watchModel:"watch-model",hiddenPrompt:true});
      expect(bridge.submit.mock.calls[0]![0]).toBe("sess-1");
      expect(invokeFn).toHaveBeenCalledWith(
        "teammates_record_watch_outcome",
        { watchId: "w-1", outcome: "All good" },
      );
      expect(invokeFn).toHaveBeenCalledWith("teammates_complete_outbox", {
        requestKeys: ["key-1"],
      });
    } finally {
      rt.stop();
    }
  });

  it("marks silent or empty watch replies as nothing to report", async () => {
    const bridge = makeBridge((...args: any[]) => {
      const opts = args[3] as { onSettled?: (o: unknown) => void };
      queueMicrotask(() => opts.onSettled?.({ status: "completed", text: "SILENT" }));
      return true;
    });
    const invokeFn = vi.fn(async (cmd: string) =>
      cmd === "teammates_claim_outbox" ? [item({ requestKey: "k-silent" })] : undefined,
    );
    const rt = createTeammateOutboxRuntime({
      invokeFn,
      getBridge: () => bridge,
      getState: () => ({ profiles: [profile()], delegations: [] }),
      pumpIntervalMs: 10_000_000,
    });
    try {
      await rt.pump();
      await rt.idle();
      const call = invokeFn.mock.calls.find(
        ([c]) => c === "teammates_record_watch_outcome",
      ) as unknown as [string, { outcome: string }];
      expect(call).toBeTruthy();
      expect(call[1].outcome).toBe("Checked — nothing to report");
    } finally {
      rt.stop();
    }
  });

  it("releases with cooldown when bridge rejects or is unavailable and retries after cooldown", async () => {
    let clock = 1_000;
    const bridge = makeBridge(() => false);
    const invokeFn = vi.fn(async (cmd: string) =>
      cmd === "teammates_claim_outbox" ? [item({ kind: "habit", payload: { habitId: "h-1" } })] : undefined,
    );
    const rt = createTeammateOutboxRuntime({
      invokeFn,
      getBridge: () => bridge,
      getState: () => ({ profiles: [profile()], delegations: [] }),
      now: () => clock,
      pumpIntervalMs: 10_000_000,
    });
    try {
      await rt.pump();
      await rt.idle();
      expect(invokeFn).toHaveBeenCalledWith("teammates_release_outbox", {
        requestKeys: ["key-1"],
      });
      expect(invokeFn).not.toHaveBeenCalledWith(
        "teammates_complete_outbox",
        expect.anything(),
      );
      bridge.submit.mockClear();
      await rt.pump();
      await rt.idle();
      expect(bridge.submit).not.toHaveBeenCalled();
      clock += 31_000;
      await rt.pump();
      await rt.idle();
      expect(bridge.submit).toHaveBeenCalledTimes(1);
    } finally {
      rt.stop();
    }
  });

  it("defers paused teammate prompts and drops work for removed teammates", async () => {
    const bridge = makeBridge();
    const invokeFn = vi.fn(async (cmd: string) =>
      cmd === "teammates_claim_outbox"
        ? [
            item({ requestKey: "k-paused" }),
            item({ requestKey: "k-removed", teammateId: "missing", sessionId: "sess-x" }),
          ]
        : undefined,
    );
    const rt = createTeammateOutboxRuntime({
      invokeFn,
      getBridge: () => bridge,
      getState: () => ({
        profiles: [profile({ status: "paused" })],
        delegations: [],
      }),
      pumpIntervalMs: 10_000_000,
    });
    try {
      await rt.pump();
      await rt.idle();
      expect(bridge.submit).not.toHaveBeenCalled();
      expect(invokeFn).toHaveBeenCalledWith("teammates_release_outbox", {
        requestKeys: ["k-paused"],
      });
      expect(invokeFn).toHaveBeenCalledWith("teammates_complete_outbox", {
        requestKeys: ["k-removed"],
      });
    } finally {
      rt.stop();
    }
  });

  it("completes terminal delegations without resending and updates state on live dispatch", async () => {
    const bridge = makeBridge();
    const terminal = delegation({ state: "completed" });
    const live = delegation({ delegationId: "d-live", state: "sent" });
    const invokeFn = vi.fn(async (cmd: string) =>
      cmd === "teammates_claim_outbox"
        ? [
            item({
              requestKey: "k-term",
              kind: "delegation",
              prompt: "Do task",
              payload: { delegationId: "d-1" },
            }),
            item({
              requestKey: "k-live",
              kind: "delegation",
              prompt: "Do live",
              payload: { delegationId: "d-live" },
            }),
          ]
        : undefined,
    );
    const rt = createTeammateOutboxRuntime({
      invokeFn,
      getBridge: () => bridge,
      getState: () => ({
        profiles: [profile()],
        delegations: [terminal, live],
      }),
      pumpIntervalMs: 10_000_000,
    });
    try {
      await rt.pump();
      await rt.idle();
      expect(bridge.submit).toHaveBeenCalledTimes(1);
      expect(invokeFn).toHaveBeenCalledWith("teammates_complete_outbox", {
        requestKeys: ["k-term"],
      });
      expect(tauriInvoke).toHaveBeenCalledWith(
        "teammates_upsert_delegation",
        expect.objectContaining({
          delegation: expect.objectContaining({
            delegationId: "d-live",
            state: "working",
            settledAt: undefined,
          }),
        }),
      );
    } finally {
      rt.stop();
    }
  });

  it("runs memory-capture items through text prompt runner and releases failures with memory cooldown", async () => {
    const batch = [{ messageId: "m1", text: "User prefers pnpm" }];
    const cursor = { messageId: "m1", messageCreatedAt: 50 };
    const memItem = item({
      requestKey: "k-mem",
      kind: "memory-capture",
      prompt: "Extract memory",
      payload: { batch, cursor, harness: "codex", cwd: "/repo" },
    });
    const runTextPrompt = vi
      .fn()
      .mockResolvedValueOnce('{"facts":["User prefers pnpm"]}')
      .mockRejectedValueOnce(new Error("model offline"));
    const invokeFn = vi.fn(async (cmd: string) =>
      cmd === "teammates_claim_outbox" ? [memItem] : undefined,
    );
    let clock = 5_000;
    const rt = createTeammateOutboxRuntime({
      invokeFn,
      runTextPrompt,
      now: () => clock,
      getState: () => ({ profiles: [profile()], delegations: [] }),
      pumpIntervalMs: 10_000_000,
    });
    try {
      await rt.pump();
      await rt.idle();
      expect(runTextPrompt).toHaveBeenCalledTimes(1);
      expect(invokeFn).toHaveBeenCalledWith(
        "teammates_apply_memory_capture",
        expect.objectContaining({ teammateId: "tm-1", rawOutput: '{"facts":["User prefers pnpm"]}', batch, cursor }),
      );
      expect(invokeFn).toHaveBeenCalledWith("teammates_complete_outbox", {
        requestKeys: ["k-mem"],
      });

      await rt.pump();
      await rt.idle();
      expect(invokeFn).toHaveBeenCalledWith("teammates_release_outbox", {
        requestKeys: ["k-mem"],
      });
      clock += 60_000;
      await rt.pump();
      await rt.idle();
      expect(runTextPrompt).toHaveBeenCalledTimes(2);
    } finally {
      rt.stop();
    }
  });

  it("stop releases claimed in-flight keys and stops pumping", async () => {
    let releaseSubmit: () => void = () => {};
    const bridge = makeBridge(
      (...args: unknown[]) =>
        new Promise<boolean>((resolve) => {
          const opts = args[3] as { onSettled?: (o: unknown) => void } | undefined;
          releaseSubmit = () => {
            resolve(true);
            opts?.onSettled?.({ status: "completed", text: "ok" });
          };
        }),
    );
    const claimed = item({ requestKey: "k-inflight", kind: "habit" });
    const invokeFn = vi.fn(async (cmd: string) =>
      cmd === "teammates_claim_outbox" ? [claimed] : undefined,
    );
    const rt = createTeammateOutboxRuntime({
      invokeFn,
      getBridge: () => bridge,
      getState: () => ({ profiles: [profile()], delegations: [] }),
      pumpIntervalMs: 10_000_000,
    });
    await rt.pump();
    rt.stop();
    releaseSubmit();
    await rt.idle();
    expect(invokeFn).toHaveBeenCalledWith("teammates_release_outbox", {
      requestKeys: ["k-inflight"],
    });
    invokeFn.mockClear();
    await rt.pump();
    expect(invokeFn).not.toHaveBeenCalledWith("teammates_claim_outbox");
  });

  it("renews the claim of a long turn until it settles", async () => {
    let settle: () => void = () => {};
    const bridge = makeBridge((...args: any[]) => {
      settle = () => args[3].onSettled({ status: "completed", text: "ok" });
      return true;
    });
    const invokeFn = vi.fn(async (cmd: string) =>
      cmd === "teammates_claim_outbox" ? [item()] : undefined,
    );
    const renewals = () =>
      invokeFn.mock.calls.filter(([cmd]) => cmd === "teammates_renew_outbox");
    const rt = createTeammateOutboxRuntime({
      invokeFn,
      getBridge: () => bridge,
      getState: () => ({ profiles: [profile()], delegations: [] }),
      pumpIntervalMs: 10_000_000,
      renewIntervalMs: 5,
    });
    try {
      await rt.pump();
      await vi.waitFor(() => expect(renewals().length).toBeGreaterThan(1));
      expect(renewals()[0]).toEqual(["teammates_renew_outbox", { requestKeys: ["key-1"] }]);
      settle();
      await rt.idle();
      const settled = renewals().length;
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(renewals()).toHaveLength(settled);
    } finally {
      rt.stop();
    }
  });

  it("pumps on its timer only in the leader window", async () => {
    const invokeFn = vi.fn(async () => []);
    const rt = createTeammateOutboxRuntime({
      invokeFn,
      getState: () => ({ profiles: [], delegations: [] }),
      pumpIntervalMs: 5,
      runIfLeader: () => {},
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    rt.stop();
    expect(invokeFn).not.toHaveBeenCalled();
  });

  it("holds memory capture while the teammate is over its spend cap", async () => {
    const runTextPrompt = vi.fn(async () => "{}");
    const invokeFn = vi.fn(async (cmd: string) =>
      cmd === "teammates_claim_outbox"
        ? [item({ kind: "memory-capture", payload: { batch: [{}], cursor: { messageId: "m" } } })]
        : undefined,
    );
    const rt = createTeammateOutboxRuntime({
      invokeFn,
      runTextPrompt,
      getState: () => ({ profiles: [profile()], delegations: [] }),
      pumpIntervalMs: 10_000_000,
      checkBudget: async () => ({ blocked: true }),
    });
    await rt.pump();
    await rt.idle();
    rt.stop();
    expect(runTextPrompt).not.toHaveBeenCalled();
    expect(invokeFn).toHaveBeenCalledWith("teammates_release_outbox", { requestKeys: ["key-1"] });
    expect(invokeFn).not.toHaveBeenCalledWith("teammates_complete_outbox", expect.anything());
  });
});
