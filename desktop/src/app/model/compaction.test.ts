import { describe, expect, it, vi } from "vitest";
import type { HarnessEvent } from "../../integrations/harness/core/types";
import { applyHarnessEvent } from "../../integrations/harness/core/apply";
import { applyVibeGridCompaction } from "../../features/sessions/model/contextCompaction";
import {
  newSession,
  type Session,
} from "../../features/sessions/model/session";
import {
  autoCompactionKey,
  buildNativeCompactionRequest,
  claimAutoCompaction,
  decideCompactionRoute,
  runCompaction,
  type CompactionDeps,
} from "./compaction";

function session(overrides: Partial<Session> = {}): Session {
  return {
    ...newSession("claude", "/repo", undefined, "supervised"),
    id: "s1",
    title: "Fixture",
    ...overrides,
  };
}

function compactionFixture(
  overrides: {
    sessions?: Session[];
    compactNative?: CompactionDeps["compactNative"];
    runVibeCompaction?: CompactionDeps["runVibeCompaction"];
  } = {},
) {
  let sessions = overrides.sessions ?? [session()];
  const committed: Session[][] = [];
  const events: HarnessEvent[] = [];
  const generations = new Map<string, number>();
  const flushes: number[] = [];
  const deps: CompactionDeps = {
    readSessions: () => sessions,
    commitSessions: (next) => {
      sessions = next;
      committed.push(next);
    },
    sessionWorkCwd: (entry) => entry.worktreeCwd ?? entry.cwd,
    turnGen: {
      get: (id) => generations.get(id),
      set: (id, value) => {
        generations.set(id, value);
      },
    },
    enqueueHarnessEvent: (_id, event) => events.push(event),
    flushHarnessEvents: () => flushes.push(1),
    applyHarnessEvent,
    applyVibeGridCompaction,
    compactNative:
      overrides.compactNative ?? vi.fn(async () => undefined),
    runVibeCompaction:
      overrides.runVibeCompaction ??
      vi.fn(async (entry: Session) => ({
        ...entry,
        compactionBrief: "summary",
      })),
    pickTextHarness: vi.fn(() => "codex" as const),
    runTextPrompt: async () => "summary",
    forgetSession: async () => undefined,
    accountDeps: {
      supportsProviderAccounts: () => true,
      selectedProviderAccountId: () => "account-default",
      isVibeSession: () => false,
      operatorEnabledInThread: () => false,
      orchestrationStatus: () => undefined,
    },
  };
  return {
    deps,
    events,
    committed,
    generations,
    flushes,
    sessions: () => sessions,
  };
}

describe("decideCompactionRoute", () => {
  it("routes remote sessions to the host action", () => {
    expect(
      decideCompactionRoute({
        session: session({ busy: true }),
        remote: true,
        canNativeCompact: true,
      }),
    ).toEqual({ kind: "remote" });
  });

  it("rejects missing, busy, or removed-worktree sessions", () => {
    expect(
      decideCompactionRoute({
        session: undefined,
        remote: false,
        canNativeCompact: true,
      }),
    ).toEqual({ kind: "unavailable" });
    expect(
      decideCompactionRoute({
        session: session({ busy: true }),
        remote: false,
        canNativeCompact: true,
      }),
    ).toEqual({ kind: "unavailable" });
    expect(
      decideCompactionRoute({
        session: session({ worktreeRemoved: true }),
        remote: false,
        canNativeCompact: true,
      }),
    ).toEqual({ kind: "unavailable" });
  });

  it("picks native compaction only when the adapter supports it", () => {
    expect(
      decideCompactionRoute({
        session: session(),
        remote: false,
        canNativeCompact: true,
      }),
    ).toEqual({ kind: "native" });
    expect(
      decideCompactionRoute({
        session: session(),
        remote: false,
        canNativeCompact: false,
      }),
    ).toEqual({ kind: "vibegrid" });
  });
});

describe("buildNativeCompactionRequest", () => {
  const deps = {
    supportsProviderAccounts: (harness: string) => harness === "claude",
    selectedProviderAccountId: () => "selected-account",
    isVibeSession: (id: string) => id === "mono",
    operatorEnabledInThread: (blocks: readonly { text?: string }[]) =>
      blocks.some((block) => block.text?.includes("/operator")),
    orchestrationStatus: (id: string) => (id === "lead" ? "active" : undefined),
  };

  it("carries the explicit or selected provider account for supporting providers", () => {
    const onEvent = () => {};
    const explicit = buildNativeCompactionRequest(
      {
        session: session({ providerAccountId: "acct-1" }),
        sessionId: "s1",
        workCwd: "/worktree",
        onEvent,
      },
      deps,
    );
    expect(explicit).toMatchObject({
      harness: "claude",
      sessionId: "s1",
      cwd: "/worktree",
      providerAccountId: "acct-1",
      ephemeral: false,
      controlsAgents: false,
      onEvent,
    });
    const fallback = buildNativeCompactionRequest(
      {
        session: session(),
        sessionId: "s1",
        workCwd: "/repo",
        onEvent,
      },
      deps,
    );
    expect(fallback.providerAccountId).toBe("selected-account");
  });

  it("omits accounts for providers without account support", () => {
    const request = buildNativeCompactionRequest(
      {
        session: session({ harness: "minimax" }),
        sessionId: "s1",
        workCwd: "/repo",
        onEvent: () => {},
      },
      deps,
    );
    expect(request.providerAccountId).toBeUndefined();
  });

  it("maps mono, operator threads, and active orchestration to controlsAgents", () => {
    const mono = buildNativeCompactionRequest(
      {
        session: session(),
        sessionId: "mono",
        workCwd: "/repo",
        onEvent: () => {},
      },
      deps,
    );
    expect(mono.codexStore).toBe("mono");
    expect(mono.controlsAgents).toBe(true);
    const operator = buildNativeCompactionRequest(
      {
        session: session({
          blocks: [
            { id: "b1", role: "user", text: "/operator run tests" },
          ],
        }),
        sessionId: "s1",
        workCwd: "/repo",
        onEvent: () => {},
      },
      deps,
    );
    expect(operator.controlsAgents).toBe(true);
    const lead = buildNativeCompactionRequest(
      {
        session: session(),
        sessionId: "lead",
        workCwd: "/repo",
        onEvent: () => {},
      },
      deps,
    );
    expect(lead.controlsAgents).toBe(true);
  });
});

describe("runCompaction", () => {
  it("runs native compaction, reports status, and finishes the busy state", async () => {
    const rig = compactionFixture();
    const onDone = vi.fn();
    const result = await runCompaction("native", "s1", rig.deps, onDone);
    expect(result).toBe(true);
    expect(rig.deps.compactNative).toHaveBeenCalledOnce();
    expect(rig.deps.compactNative).toHaveBeenCalledWith(
      expect.objectContaining({
        harness: "claude",
        sessionId: "s1",
        cwd: "/repo",
        providerAccountId: "account-default",
      }),
    );
    expect(rig.events).toEqual([
      expect.objectContaining({
        type: "status",
        key: "context-compaction",
        text: "Compacted context",
      }),
    ]);
    expect(rig.flushes).toHaveLength(1);
    expect(rig.sessions()[0].busy).toBe(false);
    expect(onDone).toHaveBeenCalledOnce();
    // First commit marks busy with the compaction status; the last clears it.
    expect(rig.committed[0][0].busy).toBe(true);
    expect(rig.committed.at(-1)![0].busy).toBe(false);
  });

  it("fails closed on native errors: clears status, emits session.error, keeps context", async () => {
    const rig = compactionFixture({
      compactNative: vi.fn(async () => {
        throw new Error("Compaction refused");
      }),
    });
    const onDone = vi.fn();
    const result = await runCompaction("native", "s1", rig.deps, onDone);
    expect(result).toBe(false);
    expect(rig.events).toEqual([
      expect.objectContaining({
        type: "status",
        key: "context-compaction",
        text: "",
      }),
      { type: "session.error", message: "Compaction refused" },
    ]);
    expect(rig.sessions()[0].providerSessionId).toBeUndefined();
    expect(rig.sessions()[0].busy).toBe(false);
    expect(onDone).not.toHaveBeenCalled();
    expect(rig.flushes).toHaveLength(1);
  });

  it("uses the harness fallback message for non-Error failures", async () => {
    const rig = compactionFixture({
      compactNative: vi.fn(async () => {
        throw "boom";
      }),
    });
    await runCompaction("native", "s1", rig.deps);
    expect(rig.events.at(-1)).toEqual({
      type: "session.error",
      message: "claude could not compact this context",
    });
  });

  it("runs VibeGrid-owned compaction, applies the summary to the latest session, and seeds the brief", async () => {
    const rig = compactionFixture({
      sessions: [
        session({ providerSessionId: "provider-thread", compactionBrief: undefined }),
      ],
    });
    const result = await runCompaction("vibegrid", "s1", rig.deps);
    expect(result).toBe(true);
    expect(rig.deps.pickTextHarness).toHaveBeenCalledWith("claude");
    expect(rig.deps.runVibeCompaction).toHaveBeenCalledWith(
      expect.objectContaining({ id: "s1" }),
      "/repo",
      "codex",
      expect.objectContaining({
        runPrompt: expect.any(Function),
        forgetSession: expect.any(Function),
      }),
    );
    const final = rig.sessions()[0];
    expect(final.providerSessionId).toBeUndefined();
    expect(final.compactionBrief).toBe("summary");
    expect(final.blocks.at(-1)).toMatchObject({
      role: "system",
      statusKey: "vibegrid-compaction",
      text: "summary",
    });
    expect(final.busy).toBe(false);
    expect(rig.events).toEqual([
      expect.objectContaining({
        type: "status",
        key: "context-compaction",
        text: "Compacted context",
      }),
    ]);
  });

  it("fails closed on VibeGrid compaction errors", async () => {
    const rig = compactionFixture({
      runVibeCompaction: vi.fn(async () => {
        throw new Error("text runner unavailable");
      }),
    });
    const onDone = vi.fn();
    const result = await runCompaction("vibegrid", "s1", rig.deps, onDone);
    expect(result).toBe(false);
    expect(rig.events.at(-1)).toEqual({
      type: "session.error",
      message: "text runner unavailable",
    });
    expect(rig.sessions()[0].busy).toBe(false);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("ignores stale runs when a newer turn generation claimed the session", async () => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const rig = compactionFixture({
      compactNative: vi.fn(async () => {
        await gate;
      }),
    });
    const run = runCompaction("native", "s1", rig.deps);
    expect(rig.generations.get("s1")).toBe(1);
    rig.generations.set("s1", 2);
    finish();
    await run;
    expect(rig.sessions()[0].busy).toBe(true);
    expect(rig.events).toEqual([]);
    expect(rig.flushes).toEqual([]);
  });
});

describe("automatic compaction decisions", () => {
  const at = (ratio: number, overrides: Partial<Session> = {}) =>
    session({
      context: { used: ratio * 100_000, window: 100_000 },
      ...overrides,
    });

  it("triggers at the threshold and stays silent below it", () => {
    expect(
      autoCompactionKey({
        enabled: true,
        sessions: [at(0.85)],
        attempted: new Set(),
        remote: () => false,
      }),
    ).toBe("s1");
    expect(
      autoCompactionKey({
        enabled: true,
        sessions: [at(0.84)],
        attempted: new Set(),
        remote: () => false,
      }),
    ).toBe("");
    expect(
      autoCompactionKey({
        enabled: false,
        sessions: [at(0.99)],
        attempted: new Set(),
        remote: () => false,
      }),
    ).toBe("");
  });

  it("skips busy, queued, questioned, removed-worktree, remote, and already-attempted sessions", () => {
    const blocked: Partial<Session>[] = [
      { busy: true },
      { pendingQuestion: { requestId: 1 } as Session["pendingQuestion"] },
      { queuedMessages: [{ id: "q1", blockId: "b1", text: "next" }] as Session["queuedMessages"] },
      { worktreeRemoved: true },
    ];
    for (const override of blocked) {
      expect(
        autoCompactionKey({
          enabled: true,
          sessions: [at(0.95, override)],
          attempted: new Set(),
          remote: () => false,
        }),
      ).toBe("");
    }
    expect(
      autoCompactionKey({
        enabled: true,
        sessions: [at(0.95)],
        attempted: new Set(),
        remote: () => true,
      }),
    ).toBe("");
    expect(
      autoCompactionKey({
        enabled: true,
        sessions: [at(0.95)],
        attempted: new Set(["s1"]),
        remote: () => false,
      }),
    ).toBe("");
  });

  it("resets the single-shot claim once usage falls below the hysteresis band", () => {
    const attempted = new Set(["s1"]);
    // Still above the reset band (0.75): claim stays in place.
    expect(
      autoCompactionKey({
        enabled: true,
        sessions: [at(0.8)],
        attempted,
        remote: () => false,
      }),
    ).toBe("");
    expect(attempted.has("s1")).toBe(true);
    // Below 0.75: the claim clears so a later crossing can trigger again.
    expect(
      autoCompactionKey({
        enabled: true,
        sessions: [at(0.7)],
        attempted,
        remote: () => false,
      }),
    ).toBe("");
    expect(attempted.has("s1")).toBe(false);
  });

  it("claims only sessions that still qualify against the latest state", () => {
    const attempted = new Set<string>();
    const sessions = [at(0.95), at(0.95, { id: "s2", busy: true })];
    const claimed = claimAutoCompaction({
      ids: ["s1", "s2", "missing"],
      readSessions: () => sessions,
      attempted,
      remote: () => false,
    });
    expect(claimed).toEqual(["s1"]);
    expect(attempted.has("s1")).toBe(true);
    expect(attempted.has("s2")).toBe(false);
  });
});
