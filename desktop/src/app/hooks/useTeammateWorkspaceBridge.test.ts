// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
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
import type {
  TeammateProfile,
  TeammateTask,
} from "../../features/teammates/model/types";
import {
  useTeammateWorkspaceBridge,
  type TeammateWorkspaceBridgeInput,
} from "./useTeammateWorkspaceBridge";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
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
  vi.mocked(invoke).mockClear();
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
});
