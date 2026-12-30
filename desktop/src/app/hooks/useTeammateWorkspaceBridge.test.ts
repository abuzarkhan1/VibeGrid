// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {listen} from "@tauri-apps/api/event";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { newSession, type Session } from "../../features/sessions/model/session";
import { getTeammateTurnBridge } from "../../features/teammates/model/teammateTurnBridge";
import {
  closeTeammateUi,
  openTeammateUi,
  TEAMMATE_STOP_ALL_EVENT,
} from "../../features/teammates/model/teammateUiBus";
import {
  resetTeammatesStoreForTests,
  updateTeammatesState,
} from "../../features/teammates/model/teammatesStore";
import { saveBackupModels } from "../../features/teammates/model/backupModels";
import { saveTeammateBusyPrefs } from "../../features/teammates/model/busyMessageMode";
import type {
  TeammateProfile,
  TeammateTask,
} from "../../features/teammates/model/types";
import {
  buildCrewDashboardKey,
  createSweepLeaderElection,
  extractCrewDashboardsFromText,
  resolveTeachRecipeCommand,
  runDashboardRefreshSweep,
  useTeammateWorkspaceBridge,
  type TeammateWorkspaceBridgeInput,
} from "./useTeammateWorkspaceBridge";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  isTauri: vi.fn(() => false),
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
    mascot: { shape: "circle", color: "#1a80fa" },
    scope: { projects: ["/repo"], paths: [] },
    chatModelSelection: { harness: "claude", model: "" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: true,
    sessionId: "sess-tm-1",
    status: "idle",
    revision: 0,
    createdAt: 1,
    updatedAt: 1,
    instructions: "",
    memory: "",
    rules: [],
    ...overrides,
  };
}

function task(overrides: Partial<TeammateTask> = {}): TeammateTask {
  return {
    taskId: "task-1",
    teammateId: "tm-1",
    targetProjectCwd: "/repo",
    title: "Ship feature",
    state: "working",
    stoppedByUser: false,
    revision: 0,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

let root: Root | null = null;
let container: HTMLElement | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  resetTeammatesStoreForTests();
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue(null);
  vi.mocked(isTauri).mockReturnValue(false);
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  container?.remove();
  container = null;
  resetTeammatesStoreForTests();
  vi.unstubAllGlobals();
});

function mountBridge(extra: Partial<TeammateWorkspaceBridgeInput> = {}) {
  const sessionsRef = { current: [] as Session[] };
  const projectCwdRef = { current: "/repo" };
  const setSessions = vi.fn(
    (next: Session[] | ((prev: Session[]) => Session[])) => {
      sessionsRef.current =
        typeof next === "function" ? next(sessionsRef.current) : next;
    },
  );
  const callbacks = {
    ensureOpenSession: vi.fn(async (_id: string) => null as Session | null),
    onSubmit: vi.fn(() => true),
    onStop: vi.fn(),
    onApproval: vi.fn(),
    onQuestionReply: vi.fn(),
    openTeammatesView: vi.fn(),
    closeTeammatesView: vi.fn(),
  };
  const input: TeammateWorkspaceBridgeInput = {
    sessionsRef,
    setSessions,
    projectCwdRef,
    ...callbacks,
    ...extra,
  };

  function Harness() {
    useTeammateWorkspaceBridge(input);
    return null;
  }

  act(() => {
    root!.render(createElement(Harness));
  });
  return { input, sessionsRef, callbacks };
}

describe("useTeammateWorkspaceBridge", () => {
  it("registers a live turn bridge, deduplicates added sessions, and unregisters on unmount", async () => {
    const { sessionsRef } = mountBridge();
    const bridge = getTeammateTurnBridge();
    expect(bridge).not.toBeNull();

    const p = profile();
    const created = await bridge!.ensureSession(p);
    expect(created.id).toBe("sess-tm-1");
    expect(created.harness).toBe("claude");
    expect(sessionsRef.current).toHaveLength(1);

    await bridge!.ensureSession(p);
    expect(sessionsRef.current).toHaveLength(1);

    await act(async () => {
      root!.unmount();
    });
    root = null;
    expect(getTeammateTurnBridge()).toBeNull();
  });

  it("ensures worker sessions via existing session, load, or create", async () => {
    const { callbacks, sessionsRef } = mountBridge();
    const bridge = getTeammateTurnBridge()!;
    const p = profile();

    const created = await bridge.ensureWorkerSession(task(), p);
    expect(created.title).toBe("Ship feature");
    expect(created.cwd).toBe("/repo");
    expect(sessionsRef.current.some((s) => s.id === created.id)).toBe(true);
    expect(vi.mocked(invoke)).toHaveBeenCalledWith(
      "teammates_upsert_task",
      expect.objectContaining({
        task: expect.objectContaining({
          taskId: "task-1",
          workerSessionId: created.id,
        }),
      }),
    );

    const existingWorker: Session = {
      ...newSession("claude", "/repo"),
      id: "w-loaded",
    };
    vi.mocked(invoke).mockClear();
    const loaded = await bridge.ensureWorkerSession(
      task({ workerSessionId: "w-loaded" }),
      p,
    );
    expect(loaded.id).toBe("w-loaded");
    expect(callbacks.ensureOpenSession).toHaveBeenCalledWith("w-loaded");
    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith(
      "teammates_upsert_task",
      expect.anything(),
    );
  });

  it("preserves a pause when a worker session is saved from an older task snapshot", async () => {
    mountBridge();
    const paused = task({ state: "idle", stoppedByUser: true, progress: { pausedAt: 42 } });
    updateTeammatesState((s) => ({ ...s, tasks: [paused] }));
    const session = await getTeammateTurnBridge()!.ensureWorkerSession(task(), profile());
    expect(invoke).toHaveBeenCalledWith("teammates_upsert_task", {
      task: expect.objectContaining({
        workerSessionId: session.id,
        state: "idle",
        stoppedByUser: true,
        progress: { pausedAt: 42 },
      }),
    });
  });

  it("provisions worker sessions in isolated worktree cwd with taskModelSelection and no auto-submit", async () => {
    const { callbacks, sessionsRef } = mountBridge();
    const bridge = getTeammateTurnBridge()!;
    const p = profile({
      chatModelSelection: { harness: "claude", model: "claude:chat" },
      taskModelSelection: { harness: "codex", model: "codex:task-pro" },
    });
    const t1 = await bridge.ensureWorkerSession(
      task({ taskId: "w-a", worktreeCwd: "/repo-wt/w-a", workerSessionId: "ws-a" }),
      p,
    );
    const t2 = await bridge.ensureWorkerSession(
      task({ taskId: "w-b", worktreeCwd: "/repo-wt/w-b", workerSessionId: "ws-b" }),
      p,
    );
    expect(t1.id).toBe("ws-a");
    expect(t1.cwd).toBe("/repo-wt/w-a");
    expect(t2.id).toBe("ws-b");
    expect(t2.cwd).toBe("/repo-wt/w-b");
    expect(t1.harness).toBe("codex");
    expect(t1.model).toBe("codex:task-pro");
    expect(sessionsRef.current.map((s) => s.id)).toEqual(expect.arrayContaining(["ws-a", "ws-b"]));
    expect(callbacks.onSubmit).not.toHaveBeenCalled();
  });

  it("runs workers in the teammate chat's permission mode, auto when it has none", async () => {
    const { sessionsRef } = mountBridge({ ensureOpenSession: vi.fn(async () => null) });
    const bridge = getTeammateTurnBridge()!;
    const fresh = await bridge.ensureWorkerSession(task({ taskId: "w-auto" }), profile());
    expect(fresh.runtimeMode).toBe("auto");
    sessionsRef.current = [
      { ...newSession("claude", "/repo"), id: "sess-tm-1", runtimeMode: "supervised" },
    ];
    const careful = await bridge.ensureWorkerSession(task({ taskId: "w-ask" }), profile());
    expect(careful.runtimeMode).toBe("supervised");
  });

  it("removes the quick acknowledgement when the turn is refused", async () => {
    updateTeammatesState((s) => ({ ...s, profiles: [profile()] }));
    saveTeammateBusyPrefs("tm-1", { mode: "queue", quickAck: true });
    const { sessionsRef } = mountBridge({ onSubmit: vi.fn(async () => false) });
    sessionsRef.current = [{ ...newSession("claude", "/repo"), id: "sess-tm-1" }];
    const accepted = await getTeammateTurnBridge()!.submit("sess-tm-1", "x".repeat(100), []);
    expect(accepted).toBe(false);
    expect(sessionsRef.current[0]!.blocks).toEqual([]);
  });

  it("forwards open, close, and stop-all UI bus events", () => {
    const { callbacks } = mountBridge();
    act(() => {
      openTeammateUi("tm-1", "task-9");
    });
    expect(callbacks.openTeammatesView).toHaveBeenCalledWith("tm-1", "task-9");
    act(() => {
      closeTeammateUi();
    });
    expect(callbacks.closeTeammatesView).toHaveBeenCalledTimes(1);

    updateTeammatesState((s) => ({
      ...s,
      profiles: [profile()],
      tasks: [task({ workerSessionId: "worker-live" })],
    }));
    act(() => {
      window.dispatchEvent(new Event(TEAMMATE_STOP_ALL_EVENT));
    });
    expect(callbacks.onStop).toHaveBeenCalledWith("sess-tm-1");
    expect(callbacks.onStop).toHaveBeenCalledWith("worker-live");
  });

  it("forwards turn, approval, and question callbacks", () => {
    const { callbacks } = mountBridge();
    const bridge = getTeammateTurnBridge()!;
    bridge.submit("sess-tm-1", "Hello", []);
    expect(callbacks.onSubmit).toHaveBeenCalledWith(
      "sess-tm-1",
      "Hello",
      [],
      undefined,
    );
    bridge.stop("sess-tm-1");
    expect(callbacks.onStop).toHaveBeenCalledWith("sess-tm-1");
    bridge.approve("sess-tm-1", 42, "allow");
    expect(callbacks.onApproval).toHaveBeenCalledWith("sess-tm-1", 42, "allow");
  });

  it("immutably switches to a backup model with a chat notice on rate-limit error", async () => {
    const p = profile({ id: "tm-failover", sessionId: "sess-failover" });
    updateTeammatesState((s) => ({ ...s, profiles: [p] }));
    saveBackupModels("tm-failover", [
      { harness: "codex", model: "gpt-5.4-mini", label: "Backup Mini" },
    ]);

    const initialSession: Session = {
      ...newSession("claude", "/repo"),
      id: "sess-failover",
      harness: "claude",
      model: "claude-opus-4-6",
    };

    let submitCount = 0;
    const onSubmit = vi.fn((_sid, _text, _att, opts) => {
      submitCount += 1;
      if (submitCount === 1) {
        opts?.onSettled?.({ error: "HTTP 429 rate limit exceeded" });
      } else {
        opts?.onSettled?.({});
      }
      return true;
    });

    const { sessionsRef } = mountBridge({ onSubmit });
    sessionsRef.current = [initialSession];
    const bridge = getTeammateTurnBridge()!;

    await bridge.submit("sess-failover", "Check failing test", []);

    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(initialSession.model).toBe("claude-opus-4-6");
    const updated = sessionsRef.current.find((s) => s.id === "sess-failover");
    expect(updated?.harness).toBe("codex");
    expect(updated?.model).toBe("gpt-5.4-mini");
    expect(
      updated?.blocks.some((b) =>
        b.text.includes("Primary model rate-limited — switched to backup model codex:gpt-5.4-mini."),
      ),
    ).toBe(true);
  });

  it.each([
    ["failed", 5],
    ["cancelled", 1],
  ] as const)("settles once when a backup chain is %s", async (status, expected) => {
    const p = profile({ id: "tm-chain", sessionId: "sess-chain" });
    updateTeammatesState((s) => ({ ...s, profiles: [p] }));
    saveBackupModels(p.id, ["one", "two", "three", "four"].map(model => ({harness: "codex", model})));
    const onSettled = vi.fn();
    const onSubmit = vi.fn((_sid, _text, _attachments, opts) => {
      opts?.onSettled?.({status, error: "HTTP 429 rate limit exceeded"});
      return true;
    });
    const { sessionsRef } = mountBridge({ onSubmit });
    sessionsRef.current = [{...newSession("claude", "/repo"), id: p.sessionId, model: "primary"}];
    await getTeammateTurnBridge()!.submit(p.sessionId, "Check", [], {onSettled});
    expect(onSubmit).toHaveBeenCalledTimes(expected);
    expect(sessionsRef.current[0]?.model).toBe(status === "failed" ? "four" : "primary");
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("classifies non-429 outage errors accurately on backup model failover", async () => {
    const p = profile({ id: "tm-outage", sessionId: "sess-outage" });
    updateTeammatesState((s) => ({ ...s, profiles: [p] }));
    saveBackupModels("tm-outage", [
      { harness: "codex", model: "gpt-5.4-mini", label: "Backup Mini" },
    ]);

    const initialSession: Session = {
      ...newSession("claude", "/repo"),
      id: "sess-outage",
      harness: "claude",
      model: "claude-opus-4-6",
    };

    let calls = 0;
    const onSubmit = vi.fn((_sid, _text, _att, opts) => {
      calls += 1;
      if (calls === 1) opts?.onSettled?.({ error: "HTTP 503 service unavailable" });
      else opts?.onSettled?.({});
      return true;
    });

    const { sessionsRef } = mountBridge({ onSubmit });
    sessionsRef.current = [initialSession];
    await getTeammateTurnBridge()!.submit("sess-outage", "Deploy preview", []);

    expect(onSubmit).toHaveBeenCalledTimes(2);
    const updated = sessionsRef.current.find((s) => s.id === "sess-outage");
    expect(
      updated?.blocks.some((b) =>
        b.text.includes("Primary model unavailable — switched to backup model codex:gpt-5.4-mini."),
      ),
    ).toBe(true);
  });

  it("appends a quick acknowledgement block before settle and cleans it up on settle", async () => {
    const p = profile({ id: "tm-ack", sessionId: "sess-ack" });
    updateTeammatesState((s) => ({ ...s, profiles: [p] }));
    saveTeammateBusyPrefs("tm-ack", { mode: "queue", quickAck: true });

    let capturedOnSettled: ((outcome: { error?: string }) => void) | undefined;
    const onSubmit = vi.fn((_sid, _text, _att, opts) => {
      capturedOnSettled = opts?.onSettled;
      return true;
    });

    const sess: Session = { ...newSession("claude", "/repo"), id: "sess-ack", busy: false };
    const { sessionsRef } = mountBridge({ onSubmit });
    sessionsRef.current = [sess];

    const longPrompt =
      "Please audit all edge cases across the checkout pipeline, verify idempotency keys, and write regression tests.";
    await getTeammateTurnBridge()!.submit("sess-ack", longPrompt, []);

    const beforeSettle = sessionsRef.current.find((s) => s.id === "sess-ack");
    expect(beforeSettle?.blocks.some((b) => b.id.startsWith("quick-ack-"))).toBe(true);
    expect(beforeSettle?.blocks.some((b) => b.text.includes("On it — reviewing this now"))).toBe(true);

    const now = Date.now();
    sessionsRef.current = sessionsRef.current.map((s) =>
      s.id === "sess-ack"
        ? {
            ...s,
            blocks: [
              ...s.blocks,
              {
                id: "assistant-real-1",
                role: "assistant",
                text: "Audit complete — all idempotency keys verified.",
                startedAt: now,
                sentAt: now,
              },
            ],
          }
        : s,
    );

    capturedOnSettled?.({});

    const afterSettle = sessionsRef.current.find((s) => s.id === "sess-ack");
    expect(afterSettle?.blocks.some((b) => b.id.startsWith("quick-ack-"))).toBe(false);
    expect(afterSettle?.blocks.some((b) => b.id === "assistant-real-1")).toBe(true);
  });

  it("uses navigator.locks atomically when available and falls back to localStorage lease otherwise", async () => {
    const heldLocks = new Map<string, () => void>();
    const requestMock = vi.fn(
      (
        name: string,
        opts: { ifAvailable?: boolean },
        cb: (lock: { name: string } | null) => void | Promise<void>,
      ) => {
        if (opts.ifAvailable && heldLocks.has(name)) {
          return Promise.resolve(cb(null));
        }
        heldLocks.set(name, () => {});
        const result = cb({ name });
        return Promise.resolve(result).finally(() => {
          heldLocks.delete(name);
        });
      },
    );
    const originalLocks = (navigator as unknown as { locks?: unknown }).locks;
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: { request: requestMock },
    });

    try {
      const leaderA = createSweepLeaderElection({ lockName: "vibegrid-crew-sweep-leader" });
      const leaderB = createSweepLeaderElection({ lockName: "vibegrid-crew-sweep-leader" });
      const ranA = vi.fn();
      const ranB = vi.fn();

      leaderA.runIfLeader(ranA);
      await Promise.resolve();
      expect(requestMock).toHaveBeenCalledWith(
        "vibegrid-crew-sweep-leader",
        { ifAvailable: true },
        expect.any(Function),
      );
      expect(ranA).toHaveBeenCalledTimes(1);

      leaderA.runIfLeader(ranA);
      expect(ranA).toHaveBeenCalledTimes(2);
      expect(requestMock).toHaveBeenCalledTimes(1);

      leaderB.runIfLeader(ranB);
      await Promise.resolve();
      expect(ranB).not.toHaveBeenCalled();

      leaderA.release();
      await Promise.resolve();
      await Promise.resolve();

      leaderB.runIfLeader(ranB);
      await Promise.resolve();
      expect(ranB).toHaveBeenCalledTimes(1);

      leaderA.dispose();
      leaderB.dispose();
    } finally {
      if (originalLocks === undefined) {
        delete (navigator as unknown as { locks?: unknown }).locks;
      } else {
        Object.defineProperty(navigator, "locks", {
          configurable: true,
          value: originalLocks,
        });
      }
    }

    const savedDescriptor = Object.getOwnPropertyDescriptor(navigator, "locks");
    delete (navigator as unknown as { locks?: unknown }).locks;
    try {
      const fallbackA = createSweepLeaderElection({
        storageKey: "vibegrid:test-leader",
        leaderId: "win-a",
      });
      const fallbackB = createSweepLeaderElection({
        storageKey: "vibegrid:test-leader",
        leaderId: "win-b",
      });
      const hitA = vi.fn();
      const hitB = vi.fn();
      fallbackA.runIfLeader(hitA);
      fallbackB.runIfLeader(hitB);
      expect(hitA).toHaveBeenCalledTimes(1);
      expect(hitB).not.toHaveBeenCalled();

      fallbackA.release();
      fallbackB.runIfLeader(hitB);
      expect(hitB).toHaveBeenCalledTimes(1);
      fallbackA.dispose();
      fallbackB.dispose();
    } finally {
      if (savedDescriptor) {
        Object.defineProperty(navigator, "locks", savedDescriptor);
      }
    }
  });

  it("records per-turn delta inputTokens and cachedTokens in trace spans", async () => {
    const p = profile({ id: "tm-trace", sessionId: "sess-trace" });
    updateTeammatesState((s) => ({ ...s, profiles: [p] }));

    let settledCb: ((outcome: { error?: string }) => void) | undefined;
    const onSubmit = vi.fn((_sid, _text, _att, opts) => {
      settledCb = opts?.onSettled;
      return true;
    });

    const { sessionsRef } = mountBridge({ onSubmit });
    sessionsRef.current = [
      {
        ...newSession("claude", "/repo"),
        id: "sess-trace",
        context: { used: 1_200, window: 200_000 },
      },
    ];

    vi.mocked(isTauri).mockReturnValue(true);
    await getTeammateTurnBridge()!.submit("sess-trace", "Check perf delta", []);

    const at = Date.now();
    sessionsRef.current = sessionsRef.current.map((s) =>
      s.id === "sess-trace"
        ? {
            ...s,
            context: {
              used: 1_650,
              window: 200_000,
              cache: {
                at,
                inputTokens: 150,
                cacheReadTokens: 900,
                cacheWriteTokens: 50,
              },
            },
            blocks: [
              ...s.blocks,
              {
                id: "assistant-trace-1",
                role: "assistant",
                text: "Perf delta looks healthy.",
                startedAt: at,
                sentAt: at,
              },
            ],
          }
        : s,
    );

    settledCb?.({});

    expect(vi.mocked(invoke)).toHaveBeenCalledWith(
      "teammates_trace_record",
      expect.objectContaining({
        span: expect.objectContaining({
          teammateId: "tm-trace",
          kind: "model",
          inputTokens: 450,
          cachedTokens: 900,
        }),
      }),
    );

    vi.mocked(invoke).mockClear();
    sessionsRef.current = [
      {
        ...newSession("claude", "/repo"),
        id: "sess-trace",
      },
    ];
    await getTeammateTurnBridge()!.submit("sess-trace", "1234567890123456", []);
    settledCb?.({});

    expect(vi.mocked(invoke)).toHaveBeenCalledWith(
      "teammates_trace_record",
      expect.objectContaining({
        span: expect.objectContaining({
          inputTokens: 4,
          cachedTokens: 0,
        }),
      }),
    );
  });

  it("extracts fenced crew-dashboard HTML blocks and auto-saves them on settle when in Tauri", async () => {
    const markdown = [
      "Here are two dashboards:",
      "```crew-dashboard",
      "<!-- title: Sprint Velocity -->",
      "<section><h1>42 pts</h1></section>",
      "```",
      "```html",
      "<div>regular code block ignored</div>",
      "```",
      "```crew-dashboard",
      "<div>Default title widget</div>",
      "```",
    ].join("\n");

    expect(extractCrewDashboardsFromText(markdown, "Frontend Dashboard")).toEqual([
      { title: "Sprint Velocity", html: "<section><h1>42 pts</h1></section>" },
      { title: "Frontend Dashboard", html: "<div>Default title widget</div>" },
    ]);

    const p = profile({ id: "tm-dash", name: "Analytics", sessionId: "sess-dash" });
    updateTeammatesState((s) => ({ ...s, profiles: [p] }));

    let settledCb: ((outcome: { error?: string }) => void) | undefined;
    const onSubmit = vi.fn((_sid, _text, _att, opts) => {
      settledCb = opts?.onSettled;
      return true;
    });

    const { sessionsRef } = mountBridge({ onSubmit });
    sessionsRef.current = [{ ...newSession("claude", "/repo"), id: "sess-dash" }];

    vi.mocked(isTauri).mockReturnValue(true);
    await getTeammateTurnBridge()!.submit("sess-dash", "Build a metrics dashboard", []);

    const replyAt = Date.now();
    sessionsRef.current = sessionsRef.current.map((s) =>
      s.id === "sess-dash"
        ? {
            ...s,
            blocks: [
              ...s.blocks,
              {
                id: "assistant-dash-1",
                role: "assistant",
                text: "```crew-dashboard\n<!-- title: Live Metrics -->\n<div>KPI: 99.9%</div>\n```",
                startedAt: replyAt,
                sentAt: replyAt,
              },
            ],
          }
        : s,
    );

    settledCb?.({});

    expect(vi.mocked(invoke)).toHaveBeenCalledWith("teammates_dashboards_save", {
      dashboard: expect.objectContaining({
        title: "Live Metrics",
        html: "<div>KPI: 99.9%</div>",
        ownerTeammateId: "tm-dash",
      }),
    });
  });

  it("expands /recipe <title> into saved structured steps and lists recipes on /recipes", async () => {
    const recipes = [
      {
        recipeId: "rec-login",
        teammateId: "tm-recipe",
        title: "Login Staging",
        stepsJson: JSON.stringify([
          { action: "navigate", target: "https://staging.example.com" },
          { action: "click", target: "Sign in" },
        ]),
      },
    ];

    expect(resolveTeachRecipeCommand("Hello world", recipes, "QA")).toBeNull();
    expect(resolveTeachRecipeCommand("/recipe Login Staging", recipes, "QA")).toEqual({
      kind: "expanded",
      recipe: recipes[0],
      prompt:
        'Run saved browser workflow "Login Staging":\n1. navigate: https://staging.example.com\n2. click: Sign in',
    });

    const p = profile({ id: "tm-recipe", name: "QA", sessionId: "sess-recipe" });
    updateTeammatesState((s) => ({ ...s, profiles: [p] }));

    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "teammates_browser_teach_list") return recipes;
      return null;
    });

    const { callbacks, sessionsRef } = mountBridge();
    sessionsRef.current = [{ ...newSession("claude", "/repo"), id: "sess-recipe" }];
    const bridge = getTeammateTurnBridge()!;

    await bridge.submit("sess-recipe", "/recipe Login Staging", []);

    expect(vi.mocked(invoke)).toHaveBeenCalledWith("teammates_browser_teach_list", {
      teammateId: "tm-recipe",
    });
    expect(callbacks.onSubmit).toHaveBeenCalledWith(
      "sess-recipe",
      'Run saved browser workflow "Login Staging":\n1. navigate: https://staging.example.com\n2. click: Sign in',
      [],
      expect.any(Object),
    );

    callbacks.onSubmit.mockClear();
    await bridge.submit("sess-recipe", "/recipes", []);
    expect(callbacks.onSubmit).not.toHaveBeenCalled();
    const sess = sessionsRef.current.find((s) => s.id === "sess-recipe");
    expect(sess?.blocks.some((b) => b.text.includes("Login Staging (2 steps)"))).toBe(true);
  });

  it("records exact per-turn turnMetrics for trace spans and spend ledger across 3 turns without cumulative inflation", async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    const p = profile({ id: "tm-metrics", sessionId: "sess-metrics" });
    updateTeammatesState((s) => ({ ...s, profiles: [p] }));

    let settledCb: ((outcome: { error?: string }) => void) | undefined;
    const onSubmit = vi.fn((_sid, _text, _att, opts) => {
      settledCb = opts?.onSettled;
      return true;
    });

    const { sessionsRef } = mountBridge({ onSubmit });
    sessionsRef.current = [
      {
        ...newSession("claude", "/repo"),
        id: "sess-metrics",
        model: "claude-sonnet-4-6",
        context: { used: 0, window: 200_000 },
      },
    ];

    const turns = [
      {
        userId: "u-1",
        assistantId: "a-1",
        prompt: "Turn 1",
        reply: "Reply 1",
        cumulativeUsed: 1_000,
        metrics: {
          inputTokens: 1_000,
          outputTokens: 200,
          cacheReadTokens: 300,
          reportedCostUsd: 0.011,
        },
      },
      {
        userId: "u-2",
        assistantId: "a-2",
        prompt: "Turn 2",
        reply: "Reply 2",
        cumulativeUsed: 2_500,
        metrics: {
          inputTokens: 1_500,
          outputTokens: 350,
          cacheReadTokens: 800,
          reportedCostUsd: 0.019,
        },
      },
      {
        userId: "u-3",
        assistantId: "a-3",
        prompt: "Turn 3",
        reply: "Reply 3",
        cumulativeUsed: 3_400,
        metrics: {
          inputTokens: 900,
          outputTokens: 150,
          cacheReadTokens: 500,
          reportedCostUsd: 0.008,
        },
      },
    ];

    for (const turn of turns) {
      await getTeammateTurnBridge()!.submit("sess-metrics", turn.prompt, []);
      const at = Date.now();
      sessionsRef.current = sessionsRef.current.map((s) =>
        s.id === "sess-metrics"
          ? {
              ...s,
              context: { used: turn.cumulativeUsed, window: 200_000 },
              blocks: [
                ...s.blocks,
                {
                  id: turn.userId,
                  role: "user",
                  text: turn.prompt,
                  startedAt: at,
                  sentAt: at,
                  turnMetrics: turn.metrics,
                },
                {
                  id: turn.assistantId,
                  role: "assistant",
                  text: turn.reply,
                  startedAt: at,
                  sentAt: at,
                },
              ],
            }
          : s,
      );
      settledCb?.({});
    }

    const traceCalls = vi
      .mocked(invoke)
      .mock.calls.filter(([cmd]) => cmd === "teammates_trace_record")
      .map(([, args]) => (args as { span: Record<string, unknown> }).span);
    expect(traceCalls).toHaveLength(3);
    expect(traceCalls.map((s) => s.inputTokens)).toEqual([1_000, 1_500, 900]);
    expect(traceCalls.map((s) => s.outputTokens)).toEqual([200, 350, 150]);
    expect(traceCalls.map((s) => s.cachedTokens)).toEqual([300, 800, 500]);
    expect(traceCalls.map((s) => s.costUsd)).toEqual([0.011, 0.019, 0.008]);
    expect(traceCalls.every((s) => s.estimated === false)).toBe(true);

    const usageCalls = vi
      .mocked(invoke)
      .mock.calls.filter(([cmd]) => cmd === "teammates_record_usage")
      .map(([, args]) => (args as { input: Record<string, unknown> }).input);
    expect(usageCalls).toHaveLength(3);
    expect(usageCalls.map((u) => u.inputTokens)).toEqual([1_000, 1_500, 900]);
    expect(usageCalls.map((u) => u.outputTokens)).toEqual([200, 350, 150]);
    expect(usageCalls.map((u) => u.cacheReadTokens)).toEqual([300, 800, 500]);
    expect(usageCalls.map((u) => u.costUsd)).toEqual([0.011, 0.019, 0.008]);
  });

  it("persists real waiting spans (approval/question/choice) and handoff spans (delegation created -> settled)", async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    const lead = profile({ id: "tm-lead", name: "Lead", sessionId: "sess-lead" });
    const qa = profile({ id: "tm-qa", name: "QA", sessionId: "sess-qa" });
    updateTeammatesState((s) => ({
      ...s,
      profiles: [lead, qa],
      delegations: [
        {
          delegationId: "del-1",
          requestId: "req-1",
          rootId: "root-del-1",
          depth: 0,
          chain: ["tm-lead", "tm-qa"],
          fromTeammateId: "tm-lead",
          fromSessionId: "sess-lead",
          toTeammateId: "tm-qa",
          toSessionId: "sess-qa",
          messageId: "msg-1",
          brief: "Run smoke suite",
          sourceMessages: [],
          humanRooted: true,
          state: "working",
          taskIds: [],
          createdAt: 10_000,
          startedAt: 10_050,
          updatedAt: 10_050,
        },
      ],
      cards: [
        {
          cardId: "card-choice-1",
          sessionId: "sess-lead",
          teammateId: "tm-lead",
          kind: "ship-pr",
          label: "Push branch?",
          payload: {},
          createdAt: 11_000,
          updatedAt: 11_000,
        },
      ],
    }));

    const baseSession: Session = {
      ...newSession("claude", "/repo"),
      id: "sess-lead",
      blocks: [
        {
          id: "blk-app-1",
          role: "approval",
          text: "Run rm -rf build",
          startedAt: 12_000,
          approval: { requestId: 77 },
        },
      ],
      pendingQuestion: {
        requestId: 88,
        title: "Choose environment",
        questions: [],
      },
    };

    const sessionsRef = { current: [baseSession] };
    const projectCwdRef = { current: "/repo" };
    const setSessions = vi.fn();
    const callbacks = {
      ensureOpenSession: vi.fn(async () => null),
      onSubmit: vi.fn(() => true),
      onStop: vi.fn(),
      onApproval: vi.fn(),
      onQuestionReply: vi.fn(),
      openTeammatesView: vi.fn(),
      closeTeammatesView: vi.fn(),
    };

    function Harness({ sessions }: { readonly sessions: Session[] }) {
      useTeammateWorkspaceBridge({
        sessionsRef,
        setSessions,
        projectCwdRef,
        sessions,
        ...callbacks,
      });
      return null;
    }

    act(() => {
      root!.render(createElement(Harness, { sessions: [baseSession] }));
    });

    const openTraceSpans = () =>
      vi
        .mocked(invoke)
        .mock.calls.filter(([cmd]) => cmd === "teammates_trace_record")
        .map(([, args]) => (args as { span: Record<string, unknown> }).span);

    const afterOpen = openTraceSpans();
    expect(
      afterOpen.some(
        (s) => s.spanId === "sp-wait-approval-sess-lead-77" && s.kind === "waiting" && s.startedAt === 12_000 && s.endedAt === null,
      ),
    ).toBe(true);
    expect(
      afterOpen.some(
        (s) => s.spanId === "sp-wait-question-sess-lead-88" && s.kind === "waiting" && s.endedAt === null,
      ),
    ).toBe(true);
    expect(
      afterOpen.some(
        (s) => s.spanId === "sp-wait-choice-card-choice-1" && s.kind === "waiting" && s.startedAt === 11_000 && s.endedAt === null,
      ),
    ).toBe(true);
    expect(
      afterOpen.some(
        (s) => s.spanId === "sp-handoff-del-1" && s.kind === "handoff" && s.startedAt === 10_000 && s.endedAt === null,
      ),
    ).toBe(true);

    vi.mocked(invoke).mockClear();

    const closedSession: Session = {
      ...baseSession,
      blocks: [
        {
          id: "blk-app-1",
          role: "approval",
          text: "Run rm -rf build",
          startedAt: 12_000,
          approval: { requestId: 77, decided: "allow" },
        },
      ],
      pendingQuestion: undefined,
    };
    sessionsRef.current = [closedSession];

    act(() => {
      updateTeammatesState((s) => ({
        ...s,
        delegations: [
          {
            ...s.delegations[0]!,
            state: "completed",
            settledAt: 15_500,
            updatedAt: 15_500,
          },
        ],
        cards: [
          {
            ...s.cards[0]!,
            optionId: "push",
            resolvedAt: 14_200,
            updatedAt: 14_200,
          },
        ],
      }));
      root!.render(createElement(Harness, { sessions: [closedSession] }));
    });

    const afterClose = openTraceSpans();
    expect(
      afterClose.some(
        (s) =>
          s.spanId === "sp-wait-approval-sess-lead-77" &&
          s.kind === "waiting" &&
          s.startedAt === 12_000 &&
          typeof s.endedAt === "number",
      ),
    ).toBe(true);
    expect(
      afterClose.some(
        (s) =>
          s.spanId === "sp-wait-question-sess-lead-88" &&
          s.kind === "waiting" &&
          typeof s.endedAt === "number",
      ),
    ).toBe(true);
    expect(
      afterClose.some(
        (s) =>
          s.spanId === "sp-wait-choice-card-choice-1" &&
          s.kind === "waiting" &&
          s.startedAt === 11_000 &&
          s.endedAt === 14_200,
      ),
    ).toBe(true);
    expect(
      afterClose.some(
        (s) =>
          s.spanId === "sp-handoff-del-1" &&
          s.kind === "handoff" &&
          s.startedAt === 10_000 &&
          s.endedAt === 15_500,
      ),
    ).toBe(true);
  });

  it("routes Telegram crew_bridge_inbound_message to teammate session with attribution and never auto-approves", async () => {
    const handlers = new Map<string, (ev: { payload: unknown }) => void>();
    vi.mocked(listen).mockImplementation(async (eventName, cb) => {
      handlers.set(eventName, cb as (ev: { payload: unknown }) => void);
      return () => {
        handlers.delete(eventName);
      };
    });
    vi.mocked(isTauri).mockReturnValue(true);

    const p = profile({ id: "tm-tg", name: "Ops", sessionId: "sess-tg" });
    updateTeammatesState((s) => ({ ...s, profiles: [p] }));

    const { callbacks, sessionsRef } = mountBridge();
    sessionsRef.current = [{ ...newSession("claude", "/repo"), id: "sess-tg" }];

    await act(async () => {
      await Promise.resolve();
    });

    const handler = handlers.get("crew_bridge_inbound_message");
    expect(handler).toBeDefined();

    await act(async () => {
      handler?.({
        payload: {
          bridgeId: "bridge-telegram",
          platform: "telegram",
          chatId: "424242",
          teammateId: "tm-tg",
          text: "Received via Telegram from 424242: deploy status?",
        },
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(callbacks.onSubmit).toHaveBeenCalledWith(
      "sess-tg",
      "Received via Telegram from 424242: deploy status?",
      undefined,
      expect.any(Object),
    );
    expect(callbacks.onApproval).not.toHaveBeenCalled();
  });

  it("extracts dashboards with/without title comment, handles multiple blocks, ignores malformed blocks, and saves stable dashboardKey + sourcePrompt", async () => {
    const markdown = [
      "```crew-dashboard",
      "<!-- title: Release Readiness -->",
      "<section><h2>98%</h2></section>",
      "```",
      "```crew-dashboard",
      "<!-- title: Only Comment No Html -->",
      "```",
      "```crew-dashboard",
      "plain text without any html tags should be ignored",
      "```",
      "```crew-dashboard",
      "<div>Second widget without title comment</div>",
      "```",
      "```crew-dashboard",
      "<div>Unclosed block should be ignored",
    ].join("\n");

    expect(extractCrewDashboardsFromText(markdown, "QA Dashboard")).toEqual([
      { title: "Release Readiness", html: "<section><h2>98%</h2></section>" },
      { title: "QA Dashboard", html: "<div>Second widget without title comment</div>" },
    ]);
    expect(buildCrewDashboardKey("tm-qa", "  Release   Readiness! ")).toBe(
      "tm-qa:release-readiness",
    );

    vi.mocked(isTauri).mockReturnValue(true);
    const p = profile({ id: "tm-qa", name: "QA", sessionId: "sess-qa-dash" });
    updateTeammatesState((s) => ({ ...s, profiles: [p] }));

    let settledCb: ((outcome: { error?: string }) => void) | undefined;
    const onSubmit = vi.fn((_sid, _text, _att, opts) => {
      settledCb = opts?.onSettled;
      return true;
    });

    const { sessionsRef } = mountBridge({ onSubmit });
    sessionsRef.current = [{ ...newSession("claude", "/repo"), id: "sess-qa-dash" }];

    await getTeammateTurnBridge()!.submit(
      "sess-qa-dash",
      "Generate Release Readiness KPI card",
      [],
    );
    const at = Date.now();
    sessionsRef.current = sessionsRef.current.map((s) =>
      s.id === "sess-qa-dash"
        ? {
            ...s,
            blocks: [
              ...s.blocks,
              {
                id: "a-dash-rep-1",
                role: "assistant",
                text: "```crew-dashboard\n<!-- title: Release Readiness -->\n<div>v1</div>\n```",
                startedAt: at,
                sentAt: at,
              },
            ],
          }
        : s,
    );
    settledCb?.({});

    await getTeammateTurnBridge()!.submit(
      "sess-qa-dash",
      "Refresh Release Readiness KPI card",
      [],
    );
    const at2 = Date.now() + 10;
    sessionsRef.current = sessionsRef.current.map((s) =>
      s.id === "sess-qa-dash"
        ? {
            ...s,
            blocks: [
              ...s.blocks,
              {
                id: "a-dash-rep-2",
                role: "assistant",
                text: "```crew-dashboard\n<!-- title: release readiness! -->\n<div>v2</div>\n```",
                startedAt: at2,
                sentAt: at2,
              },
            ],
          }
        : s,
    );
    settledCb?.({});

    const saves = vi
      .mocked(invoke)
      .mock.calls.filter(([cmd]) => cmd === "teammates_dashboards_save")
      .map(([, args]) => (args as { dashboard: Record<string, unknown> }).dashboard);
    expect(saves).toHaveLength(2);
    expect(saves[0]?.dashboardKey).toBe("tm-qa:release-readiness");
    expect(saves[0]?.sourcePrompt).toBe("Generate Release Readiness KPI card");
    expect(saves[1]?.dashboardKey).toBe("tm-qa:release-readiness");
    expect(saves[1]?.html).toBe("<div>v2</div>");
  });

  it("auto-refreshes due dashboards via bridge scheduler and skips busy or over-budget owners", async () => {
    const nowMs = 10_000_000;
    const idleOwner = profile({ id: "tm-idle", name: "Ops", sessionId: "sess-idle", status: "idle" });
    const busyOwner = profile({ id: "tm-busy", name: "QA", sessionId: "sess-busy", status: "working" });
    const cappedOwner = profile({ id: "tm-cap", name: "Lead", sessionId: "sess-cap", status: "idle" });

    const sessions: Session[] = [
      { ...newSession("claude", "/repo"), id: "sess-idle", busy: false },
      { ...newSession("claude", "/repo"), id: "sess-busy", busy: true },
      { ...newSession("claude", "/repo"), id: "sess-cap", busy: false },
    ];

    const dashboards = [
      {
        dashboardId: "d-due",
        dashboardKey: "tm-idle:uptime",
        title: "Uptime",
        html: "<div>99%</div>",
        ownerTeammateId: "tm-idle",
        sourcePrompt: "Check uptime metrics",
        refreshIntervalMin: 5,
        updatedAt: nowMs - 6 * 60_000,
      },
      {
        dashboardId: "d-not-due",
        dashboardKey: "tm-idle:fresh",
        title: "Fresh",
        html: "<div>ok</div>",
        ownerTeammateId: "tm-idle",
        sourcePrompt: "Check fresh",
        refreshIntervalMin: 30,
        updatedAt: nowMs - 5 * 60_000,
      },
      {
        dashboardId: "d-off",
        dashboardKey: "tm-idle:off",
        title: "Manual Only",
        html: "<div>manual</div>",
        ownerTeammateId: "tm-idle",
        sourcePrompt: "Manual",
        refreshIntervalMin: 0,
        updatedAt: nowMs - 99 * 60_000,
      },
      {
        dashboardId: "d-busy",
        dashboardKey: "tm-busy:tests",
        title: "Tests",
        html: "<div>pass</div>",
        ownerTeammateId: "tm-busy",
        sourcePrompt: "Check tests",
        refreshIntervalMin: 5,
        updatedAt: nowMs - 10 * 60_000,
      },
      {
        dashboardId: "d-cap",
        dashboardKey: "tm-cap:spend",
        title: "Spend",
        html: "<div>$1</div>",
        ownerTeammateId: "tm-cap",
        sourcePrompt: "Check spend",
        refreshIntervalMin: 5,
        updatedAt: nowMs - 10 * 60_000,
      },
    ];

    const submitted: Array<{ sessionId: string; prompt: string }> = [];
    const inFlight = new Set<string>();
    const count = await runDashboardRefreshSweep({
      dashboards,
      profiles: [idleOwner, busyOwner, cappedOwner],
      sessions,
      nowMs,
      inFlightKeys: inFlight,
      checkBudget: async (teammateId) => ({ blocked: teammateId === "tm-cap" }),
      ensureSession: async (prof) => sessions.find((s) => s.id === prof.sessionId)!,
      submit: (sessionId, prompt) => {
        submitted.push({ sessionId, prompt });
        return true;
      },
    });

    expect(count).toBe(1);
    expect(submitted).toHaveLength(1);
    expect(submitted[0]?.sessionId).toBe("sess-idle");
    expect(submitted[0]?.prompt).toContain("Check uptime metrics");
    expect(submitted[0]?.prompt).toContain("<!-- title: Uptime -->");
  });
});
