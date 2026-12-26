// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  createSweepLeaderElection,
  extractCrewDashboardsFromText,
  resolveTeachRecipeCommand,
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
});
