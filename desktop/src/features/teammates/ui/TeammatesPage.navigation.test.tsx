// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newSession, type Session } from "../../sessions/model/session";
import {
  resetTeammatesStoreForTests,
  updateTeammatesState,
} from "../model/teammatesStore";
import {
  registerTeammateTurnBridge,
  type TeammateTurnBridge,
} from "../model/teammateTurnBridge";
import { openTeammateSplitPane, saveTeammateIntroSeen } from "../model/teammateUiBus";
import { saveCrewAppearance } from "../model/crewAppearance";
import {
  buildDuplicateTeammateDraft,
  copyTeammateApprovalRules,
} from "../model/teammatesLifecycle";
import type { TeammateProfile, TeammateTask } from "../model/types";
import { CREW_HQ_ID, CREW_WARROOM_ID } from "./CrewHqView";
import { TeammatesPage } from "./TeammatesPage";

vi.mock("../../sessions/ui/SessionPane", () => ({
  SessionPane: () => null,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => []),
  isTauri: () => false,
  convertFileSrc: (p: string) => p,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: vi.fn(async () => () => {}),
  }),
}));

function makeProfile(overrides: Partial<TeammateProfile>): TeammateProfile {
  return {
    id: "tm-lead",
    kind: "main",
    name: "Lead",
    role: "Coordinator",
    mascot: { shape: "circle", color: "#1a80fa" },
    scope: { projects: ["/repo"], paths: [] },
    chatModelSelection: { harness: "claude", model: "claude-sonnet-4-6" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: true,
    sessionId: "sess-lead",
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

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let unregisterBridge: (() => void) | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  resetTeammatesStoreForTests();
  saveTeammateIntroSeen();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  unregisterBridge?.();
  unregisterBridge = null;
  if (root) {
    act(() => {
      root!.unmount();
    });
  }
  root = null;
  host?.remove();
  host = null;
  resetTeammatesStoreForTests();
  vi.unstubAllGlobals();
});

function baseProps(sessions: Session[], activeTeammateId: string) {
  return {
    activeTeammateId,
    activeTaskId: null,
    onTaskChange: vi.fn(),
    sessions,
    sessionPaneProps: {} as never,
    onOpenInWorkspace: vi.fn(),
    onStop: vi.fn(),
    onQuestionReply: vi.fn(),
    onModelChange: vi.fn(),
    onModelSettingsChange: vi.fn(),
    onSubmit: vi.fn(() => true),
    onDeleteQueuedMessage: vi.fn(),
    onEditQueuedMessage: vi.fn(),
    onResumeQueue: vi.fn(),
    onOpenFile: vi.fn(),
    onApproval: vi.fn(),
  };
}

describe("TeammatesPage navigation & split-view integration", () => {
  it("switches Chat -> Mission Control -> War Room -> Chat without React hook-order crashes", () => {
    const lead = makeProfile({ id: "tm-lead", kind: "main", name: "Lead", sessionId: "sess-lead" });
    const qa = makeProfile({ id: "tm-qa", kind: "specialist", name: "QA", sessionId: "sess-qa" });
    updateTeammatesState((s) => ({
      ...s,
      loaded: true,
      profiles: [lead, qa],
    }));
    const sessions: Session[] = [
      { ...newSession("claude", "/repo"), id: "sess-lead" },
      { ...newSession("claude", "/repo"), id: "sess-qa" },
    ];

    act(() => {
      root!.render(createElement(TeammatesPage, baseProps(sessions, "tm-lead")));
    });
    expect(host!.querySelector('[data-teammates-page="tm-lead"]')).not.toBeNull();

    act(() => {
      root!.render(createElement(TeammatesPage, baseProps(sessions, CREW_HQ_ID)));
    });
    expect(host!.querySelector('[data-teammates-page="tm-lead"]')).toBeNull();

    act(() => {
      root!.render(createElement(TeammatesPage, baseProps(sessions, CREW_WARROOM_ID)));
    });
    expect(host!.querySelector("[data-crew-warroom]")).not.toBeNull();

    act(() => {
      root!.render(createElement(TeammatesPage, baseProps(sessions, "tm-qa")));
    });
    expect(host!.querySelector('[data-teammates-page="tm-qa"]')).not.toBeNull();
  });

  it("ensures split teammate session and resets duplicate split pane when switching primary teammate", () => {
    const lead = makeProfile({ id: "tm-lead", kind: "main", name: "Lead", sessionId: "sess-lead" });
    const qa = makeProfile({ id: "tm-qa", kind: "specialist", name: "QA", sessionId: "sess-qa" });
    updateTeammatesState((s) => ({
      ...s,
      loaded: true,
      profiles: [lead, qa],
    }));

    const ensureSession = vi.fn(async (p: TeammateProfile) => ({
      ...newSession("claude", "/repo"),
      id: p.sessionId,
    }));
    const fakeBridge: TeammateTurnBridge = {
      submit: vi.fn(),
      stop: vi.fn(),
      approve: vi.fn(),
      answerQuestion: vi.fn(),
      ensureSession,
      ensureWorkerSession: vi.fn(async () => ({ ...newSession("claude", "/repo"), id: "w" })),
    };
    unregisterBridge = registerTeammateTurnBridge(fakeBridge);

    const sessionsOnlyLead: Session[] = [{ ...newSession("claude", "/repo"), id: "sess-lead" }];
    act(() => {
      root!.render(createElement(TeammatesPage, baseProps(sessionsOnlyLead, "tm-lead")));
    });

    act(() => {
      openTeammateSplitPane("tm-qa");
    });
    expect(host!.querySelector('[data-crew-split-pane="tm-qa"]')).not.toBeNull();
    expect(ensureSession).toHaveBeenCalledWith(expect.objectContaining({ id: "tm-qa" }));

    const bothSessions: Session[] = [
      ...sessionsOnlyLead,
      { ...newSession("claude", "/repo"), id: "sess-qa" },
    ];
    act(() => {
      root!.render(createElement(TeammatesPage, baseProps(bothSessions, "tm-qa")));
    });
    expect(host!.querySelector('[data-crew-split-pane="tm-qa"]')).toBeNull();
  });

  it("renders a custom chat backdrop when a safe backdropImageUrl is saved", () => {
    const lead = makeProfile({ id: "tm-lead", kind: "main", name: "Lead", sessionId: "sess-lead" });
    updateTeammatesState((s) => ({
      ...s,
      loaded: true,
      profiles: [lead],
    }));
    const sessions: Session[] = [{ ...newSession("claude", "/repo"), id: "sess-lead" }];
    act(() => {
      root!.render(createElement(TeammatesPage, baseProps(sessions, "tm-lead")));
    });
    expect(host!.querySelector('[data-crew-custom-backdrop="true"]')).toBeNull();

    act(() => {
      saveCrewAppearance({ backdropImageUrl: "data:image/png;base64,iVBORw0KGgo=" });
    });
    expect(host!.querySelector('[data-crew-custom-backdrop="true"]')).not.toBeNull();

    act(() => {
      saveCrewAppearance({ backdropImageUrl: null });
    });
    expect(host!.querySelector('[data-crew-custom-backdrop="true"]')).toBeNull();
  });

  it("renders TaskPane with the split teammate profile when opening a task owned by the split teammate", () => {
    const lead = makeProfile({
      id: "tm-lead",
      kind: "main",
      name: "Lead",
      sessionId: "sess-lead",
    });
    const qa = makeProfile({
      id: "tm-qa",
      kind: "specialist",
      name: "QA Specialist",
      mascot: { shape: "star", color: "#2fb36b" },
      sessionId: "sess-qa",
    });
    const qaTask: TeammateTask = {
      taskId: "task-qa-1",
      teammateId: "tm-qa",
      targetProjectCwd: "/repo",
      workerSessionId: "worker-qa-1",
      title: "Verify checkout regression",
      state: "waiting",
      stoppedByUser: false,
      revision: 1,
      createdAt: 1,
      updatedAt: 2,
    };
    updateTeammatesState((s) => ({
      ...s,
      loaded: true,
      profiles: [lead, qa],
      tasks: [qaTask],
    }));

    const sessions: Session[] = [
      { ...newSession("claude", "/repo"), id: "sess-lead" },
      { ...newSession("claude", "/repo"), id: "sess-qa" },
      {
        ...newSession("claude", "/repo"),
        id: "worker-qa-1",
        blocks: [
          {
            id: "blk-approval-qa",
            role: "approval",
            text: "pnpm test",
            tool: { kind: "execute", title: "pnpm test", detail: "pnpm test" },
            approval: { requestId: 77 },
          },
        ],
      },
    ];

    const props = baseProps(sessions, "tm-lead");
    act(() => {
      root!.render(createElement(TeammatesPage, props));
    });

    act(() => {
      openTeammateSplitPane("tm-qa");
    });

    act(() => {
      root!.render(
        createElement(TeammatesPage, {
          ...props,
          activeTaskId: "task-qa-1",
        }),
      );
    });

    expect(props.onTaskChange).not.toHaveBeenCalledWith(null);
    const taskPane = host!.querySelector('[data-task-pane="task-qa-1"]');
    expect(taskPane).not.toBeNull();
    expect(taskPane?.textContent).toContain("QA Specialist wants to run:");
    expect(taskPane?.textContent).not.toContain("Lead wants to run:");
  });

  it("syncs appearance updates across windows on storage events", () => {
    const lead = makeProfile({ id: "tm-lead", kind: "main", name: "Lead", sessionId: "sess-lead" });
    updateTeammatesState((s) => ({
      ...s,
      loaded: true,
      profiles: [lead],
    }));
    const sessions: Session[] = [{ ...newSession("claude", "/repo"), id: "sess-lead" }];
    act(() => {
      root!.render(createElement(TeammatesPage, baseProps(sessions, "tm-lead")));
    });
    expect(host!.querySelector('[data-crew-custom-backdrop="true"]')).toBeNull();

    localStorage.setItem(
      "vibegrid:crew-appearance",
      JSON.stringify({
        bubbleStyle: "flat",
        backdrop: "ambient-mesh",
        customPaletteId: null,
        backdropImageUrl: "data:image/png;base64,iVBORw0KGgo=",
      }),
    );
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: "vibegrid:crew-appearance" }),
      );
    });
    expect(host!.querySelector('[data-crew-custom-backdrop="true"]')).not.toBeNull();
    expect(
      host!.querySelector('[data-teammates-page="tm-lead"]')?.getAttribute("data-bubble-style"),
    ).toBe("flat");
  });

  it("includes and copies approval rules when duplicating a teammate", async () => {
    const source = makeProfile({
      id: "tm-qa",
      kind: "specialist",
      name: "QA",
      rules: [
        { command: "pnpm test", createdAt: 10 },
        { command: "cargo check", createdAt: 20 },
      ],
    });
    const draft = buildDuplicateTeammateDraft(source, ["QA"]);
    expect(draft.rules).toEqual([
      { command: "pnpm test", createdAt: 10 },
      { command: "cargo check", createdAt: 20 },
    ]);
    expect(draft.rules).not.toBe(source.rules);

    const registerPendingCommand = vi.fn(async () => null);
    const addRuleForRequest = vi.fn(async () => null);
    const copied = await copyTeammateApprovalRules({
      targetTeammateId: "tm-qa-copy",
      targetSessionId: "sess-qa-copy",
      harness: "claude",
      rules: draft.rules,
      registerPendingCommand,
      addRuleForRequest,
    });
    expect(copied).toBe(2);
    expect(registerPendingCommand).toHaveBeenNthCalledWith(
      1,
      "sess-qa-copy",
      -1,
      "pnpm test",
      "claude",
    );
    expect(addRuleForRequest).toHaveBeenNthCalledWith(1, "tm-qa-copy", -1, "sess-qa-copy");
    expect(registerPendingCommand).toHaveBeenNthCalledWith(
      2,
      "sess-qa-copy",
      -2,
      "cargo check",
      "claude",
    );
    expect(addRuleForRequest).toHaveBeenNthCalledWith(2, "tm-qa-copy", -2, "sess-qa-copy");
  });
});
