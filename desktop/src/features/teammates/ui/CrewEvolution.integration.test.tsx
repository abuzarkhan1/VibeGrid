// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newSession, type Session } from "../../sessions/model/session";
import type { TeammateProfile, TeammateTask } from "../model/types";
import {
  DEFAULT_TEAMMATE_SETTINGS,
  resetTeammatesStoreForTests,
  updateTeammatesState,
} from "../model/teammatesStore";
import { registerTeammateTurnBridge } from "../model/teammateTurnBridge";

const native = vi.hoisted(() => ({
  invoke: vi.fn(async () => []),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: native.invoke,
  isTauri: () => false,
  convertFileSrc: (path: string) => `asset://local${path}`,
}));

vi.mock("../../sessions/hooks/useFileDrop", () => ({
  useFileDrop: () => false,
}));

vi.mock("../../sessions/ui/SessionPane", () => ({
  SessionPane: () => createElement("div", { "data-mock-session-pane": "" }),
}));

vi.mock("../../sessions/ui/AgentMarkdown", () => ({
  AgentMarkdown: ({ text, streaming }: { text: string; streaming?: boolean }) =>
    createElement("div", { "data-streaming": streaming ? "true" : "false" }, text),
}));

vi.mock("../../vibes/ui/VibeComposer", () => ({
  VibeComposer: ({
    onSubmit,
  }: {
    onSubmit: (text: string) => boolean | void;
  }) =>
    createElement(
      "button",
      {
        type: "button",
        "data-mock-warroom-submit": "",
        onClick: () => onSubmit("@QA please audit checkout"),
      },
      "Send to War Room",
    ),
}));

import { TeammateSheet } from "./TeammateSheet";
import { CrewWarRoom } from "./CrewWarRoom";
import { PlaybookRunnerModal } from "./PlaybookRunnerModal";
import { TaskPane } from "./TaskPane";

function makeProfile(overrides: Partial<TeammateProfile> = {}): TeammateProfile {
  return {
    id: "tm-qa",
    kind: "specialist",
    name: "QA",
    role: "Quality & Regression",
    mascot: { shape: "circle", color: "#3b82f6" },
    scope: { projects: ["/repo"], paths: ["tests/**"] },
    chatModelSelection: { harness: "codex", model: "codex:test" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: true,
    sessionId: "s-qa",
    status: "idle",
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    instructions: "Catch regressions early.",
    memory: "",
    rules: [],
    ...overrides,
  };
}

function makeTask(overrides: Partial<TeammateTask> = {}): TeammateTask {
  return {
    taskId: "task-proof-1",
    teammateId: "tm-qa",
    title: "Verify visual layout",
    targetProjectCwd: "/repo",
    branch: "crew/qa-visual",
    state: "completed",
    stoppedByUser: false,
    revision: 1,
    createdAt: 1,
    updatedAt: 2,
    progress: {
      visualProof: [
        {
          id: "vp-1",
          kind: "after",
          path: "/tmp/proof-after.png",
          label: "checkout-after.png",
          capturedAt: 2,
        },
      ],
    },
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;
let unregisterBridge: (() => void) | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  localStorage.clear();
  native.invoke.mockReset();
  native.invoke.mockResolvedValue([]);
  resetTeammatesStoreForTests();
  updateTeammatesState((state) => ({
    ...state,
    loaded: true,
    settings: { ...DEFAULT_TEAMMATE_SETTINGS },
    profiles: [
      makeProfile({ id: "tm-lead", kind: "main", name: "Lead", role: "Coordinator", sessionId: "s-lead" }),
      makeProfile(),
    ],
    tasks: [],
    watches: [],
  }));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  unregisterBridge?.();
  unregisterBridge = null;
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
});

describe("Crew 10/10 Evolution UI integration", () => {
  it("switches TeammateSheet cleanly across Profile, Guardrails & Budget, and Watches & Rules tabs", async () => {
    await act(async () => {
      root.render(
        createElement(TeammateSheet, {
          profileId: "tm-qa",
          recents: [{ path: "/repo", openedAt: 1 }],
          cwd: "/repo",
          onClose: () => {},
        }),
      );
    });

    const tabs = Array.from(document.body.querySelectorAll('[role="tab"]')) as HTMLButtonElement[];
    expect(tabs.map((t) => t.textContent?.trim())).toEqual([
      "Profile",
      "Guardrails & Budget",
      "Watches & Rules (0)",
    ]);

    // Profile tab shows identity input, hides budget input
    expect(document.body.querySelector("#tm-sheet-name")).not.toBeNull();
    expect(document.body.textContent).not.toContain("Daily spend cap (USD)");

    // Switch to Guardrails & Budget
    await act(async () => {
      tabs[1]!.click();
    });
    expect(document.body.textContent).toContain("Daily spend cap (USD)");
    expect(document.body.textContent).toContain("Allow file edits");
    expect(document.body.textContent).toContain("Enforce folder scope");
    expect(document.body.querySelector("#tm-sheet-name")).toBeNull();

    // Switch to Watches & Rules
    await act(async () => {
      tabs[2]!.click();
    });
    expect(document.body.textContent).toContain("Watches (0)");
    expect(document.body.textContent).toContain("Approval rules (0)");
  });

  it("streams live teammate replies in CrewWarRoom before onSettled commits the final bubble", async () => {
    const qaSession: Session = {
      ...newSession("codex", "/repo", "codex:test"),
      id: "s-qa",
      busy: true,
      blocks: [],
    };
    let resolveSettled: ((text: string) => void) | null = null;
    unregisterBridge = registerTeammateTurnBridge({
      ensureSession: vi.fn(async () => qaSession),
      ensureWorkerSession: vi.fn(async () => qaSession),
      submit: vi.fn((_sid, _prompt, _files, opts) => {
        resolveSettled = (text: string) => opts?.onSettled?.({ text });
        return true;
      }),
      stop: vi.fn(),
      approve: vi.fn(),
      answerQuestion: vi.fn(),
    });

    await act(async () => {
      root.render(
        createElement(CrewWarRoom, {
          sessions: [qaSession],
          onOpenTeammate: () => {},
          onOpenPlaybooks: () => {},
        }),
      );
    });

    // Trigger submit mentioning @QA
    const sendBtn = container.querySelector("[data-mock-warroom-submit]") as HTMLButtonElement;
    await act(async () => {
      sendBtn.click();
    });

    // While no streaming text yet, fallback chip shows "QA is replying…"
    expect(container.textContent).toContain("QA is replying…");

    // Now simulate live streaming block arriving on QA's session
    const streamingSession: Session = {
      ...qaSession,
      blocks: [
        {
          id: "b-live",
          role: "assistant",
          text: "Checking checkout edge cases live...",
          streaming: true,
          startedAt: Date.now(),
        },
      ],
    };

    await act(async () => {
      root.render(
        createElement(CrewWarRoom, {
          sessions: [streamingSession],
          onOpenTeammate: () => {},
          onOpenPlaybooks: () => {},
        }),
      );
    });

    const liveBubble = container.querySelector('[data-warroom-streaming="tm-qa"]');
    expect(liveBubble).not.toBeNull();
    expect(liveBubble?.textContent).toContain("Checking checkout edge cases live...");

    // Settle the turn and verify live bubble clears and permanent reply renders
    await act(async () => {
      resolveSettled?.("Checkout audit complete: 0 blockers.");
    });
    expect(container.querySelector('[data-warroom-streaming="tm-qa"]')).toBeNull();
    expect(container.textContent).toContain("Checkout audit complete: 0 blockers.");
  });

  it("supports creating a multi-stage custom playbook and deleting it in PlaybookRunnerModal", async () => {
    await act(async () => {
      root.render(
        createElement(PlaybookRunnerModal, {
          defaultCwd: "/repo",
          onClose: () => {},
        }),
      );
    });

    const findButton = (text: string) =>
      Array.from(document.body.querySelectorAll("button")).find((b) =>
        b.textContent?.includes(text),
      ) as HTMLButtonElement | undefined;

    await act(async () => {
      findButton("New custom")?.click();
    });

    // Add a second stage
    await act(async () => {
      findButton("Add stage")?.click();
    });

    const stage2Input = document.body.querySelector(
      'input[aria-label="Stage 2 label"]',
    ) as HTMLInputElement | null;
    expect(stage2Input).not.toBeNull();

    // Fill recipe name using React-compatible native setter
    const nameInput = document.body.querySelector("#pb-name") as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(nameInput, "Release Hardening");
      nameInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => {
      findButton("Save recipe")?.click();
    });

    expect(document.body.textContent).toContain("Release Hardening");
    expect(document.body.textContent).toContain("2 stages");

    // Delete the custom playbook
    const deleteBtn = document.body.querySelector(
      'button[aria-label="Delete playbook Release Hardening"]',
    ) as HTMLButtonElement | null;
    expect(deleteBtn).not.toBeNull();

    await act(async () => {
      deleteBtn?.click();
    });

    expect(document.body.textContent).not.toContain("Release Hardening");
  });

  it("renders visual proof thumbnails in TaskPane and opens zoom modal on click", async () => {
    const profile = makeProfile();
    const task = makeTask();

    await act(async () => {
      root.render(
        createElement(TaskPane, {
          task,
          profile,
          session: undefined,
          sessionPaneProps: {} as never,
          onClose: () => {},
          onOpenInWorkspace: () => {},
        }),
      );
    });

    const strip = container.querySelector('[aria-label="Task visual proof"]');
    expect(strip).not.toBeNull();
    const thumbBtn = strip?.querySelector("button") as HTMLButtonElement | null;
    expect(thumbBtn).not.toBeNull();

    await act(async () => {
      thumbBtn?.click();
    });

    expect(document.body.textContent).toContain("Visual proof · checkout-after.png");
  });
});
