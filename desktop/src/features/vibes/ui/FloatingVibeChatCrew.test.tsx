// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newSession, type Session } from "../../sessions/model/session";
import type { FloatingVibeView } from "../model/floatingVibe";
import type { TeammateProfile } from "../../teammates/model/types";
import {
  DEFAULT_TEAMMATE_SETTINGS,
  resetTeammatesStoreForTests,
  updateTeammatesState,
} from "../../teammates/model/teammatesStore";
import { clearComposerDraft } from "../../sessions/model/draftCache";

const native = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn(), hide: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: native.invoke,
  isTauri: () => false,
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ hide: native.hide }),
}));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ listen: native.listen }),
}));
vi.mock("../../sessions/hooks/useFileDrop", () => ({ useFileDrop: () => false }));
vi.mock("../../teammates/ui/QuestionCard", () => ({
  QuestionCard: ({
    prompt,
    onReply,
  }: {
    prompt: { requestId: number };
    onReply: (id: number, reply: never) => void;
  }) =>
    createElement(
      "button",
      {
        "data-crew-question-card": "",
        onClick: () => onReply(prompt.requestId, { answers: [] } as never),
      },
      "Crew question",
    ),
}));
vi.mock("../../sessions/ui/AgentTranscript", () => ({
  AgentTranscript: () => createElement("div", { "data-agent-transcript": "" }),
}));
vi.mock("../hooks/useVibeTranscript", () => ({
  useVibeTranscript: (session: { blocks: unknown[] }) => ({
    ...session,
    hasEarlier: false,
    viewingOlderPage: false,
  }),
}));

import { FloatingVibeChat } from "./FloatingVibeChat";
import { combinedFloatingRoster } from "../../../app/hooks/useFloatingVibe";
import { floatingCrewRoster } from "../model/floatingVibe";

function crewProfile(overrides: Partial<TeammateProfile> = {}): TeammateProfile {
  return {
    id: "tm-crew-1",
    kind: "specialist",
    name: "Backend",
    role: "API",
    mascot: { shape: "circle", color: "#22aa66" },
    scope: { projects: ["/repo"], paths: [] },
    chatModelSelection: { harness: "codex", model: "codex:test" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: false,
    sessionId: "s-crew",
    status: "working",
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    instructions: "",
    memory: "",
    rules: [],
    ...overrides,
  };
}

function crewSession(overrides: Partial<Session> = {}): Session {
  return {
    ...newSession("codex", "/repo", "codex:test"),
    id: "s-crew",
    busy: true,
    blocks: [
      { id: "u1", role: "user", text: "Ship it", sentAt: Date.now() },
    ],
    ...overrides,
  };
}

function viewWith(session: Session): FloatingVibeView {
  return {
    monos: [
      {
        id: "tm-crew-1",
        name: "Backend",
        color: "#22aa66",
        sessionId: "s-crew",
        status: "working",
        kind: "specialist",
        mascot: { shape: "circle", color: "#22aa66" },
      },
    ],
    monoId: "tm-crew-1",
    session,
    error: null,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  resetTeammatesStoreForTests();
  updateTeammatesState((state) => ({
    ...state,
    settings: { ...DEFAULT_TEAMMATE_SETTINGS },
    profiles: [crewProfile()],
  }));
  clearComposerDraft("floating:s-crew");
  native.invoke.mockReset().mockImplementation(async (command: string) => {
    if (command === "vibe_chat_state") return viewWith(crewSession());
    return undefined;
  });
  native.listen.mockReset().mockImplementation(async () => () => {});
  native.hide.mockReset().mockResolvedValue(undefined);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  resetTeammatesStoreForTests();
  vi.unstubAllGlobals();
});

describe("FloatingVibeChat Crew upgrade", () => {
  it("renders 3D velvet mascots with live moods from the SQLite store, plus Typing", async () => {
    await act(async () => root.render(createElement(FloatingVibeChat, { onShown: () => {} })));

    const headerMascot = container.querySelector("header .tm-mate")!;
    expect(headerMascot.getAttribute("data-shape")).toBe("circle");
    expect(headerMascot.getAttribute("data-mood")).toBe("working");
    expect(container.querySelector("[data-floating-mono-rail] .tm-mate")).not.toBeNull();
    expect(container.querySelector("[aria-label='Teammate is working']")).not.toBeNull();
    expect(container.querySelector('[aria-label="New Teammate"]')).not.toBeNull();

    await act(async () => {
      updateTeammatesState((state) => ({
        ...state,
        profiles: [crewProfile({ status: "idle" })],
        delegations: [
          {
            delegationId: "d-start",
            requestId: "r-start",
            rootId: "d-start",
            depth: 1,
            chain: ["lead"],
            fromTeammateId: "lead",
            fromSessionId: "s-lead",
            toTeammateId: "tm-crew-1",
            toSessionId: "s-crew",
            messageId: "m-start",
            brief: "Run migration",
            sourceMessages: [],
            humanRooted: true,
            state: "awaiting-start",
            taskIds: [],
            startedAt: 1,
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      }));
    });
    expect(headerMascot.getAttribute("data-mood")).toBe("waiting");

    await act(async () => {
      updateTeammatesState((state) => ({ ...state, profiles: [crewProfile({ status: "paused" })] }));
    });
    expect(headerMascot.getAttribute("data-mood")).toBe("paused");
  });

  it("renders Crew ApprovalCard and QuestionCard and routes decisions through vibe_chat_action", async () => {
    const pending = crewSession({
      busy: false,
      pendingQuestion: {
        requestId: 77,
        questions: [{ id: "q1", prompt: "Pick env", header: "Env", options: [], multiSelect: false }],
      } as unknown as Session["pendingQuestion"],
      blocks: [
        { id: "u1", role: "user", text: "Deploy", sentAt: 100 },
        {
          id: "ap1",
          role: "approval",
          text: "Approve deploy",
          approval: { requestId: 42, decided: undefined },
          tool: { title: "Bash", kind: "execute", detail: "./deploy.sh" },
        },
      ],
    });
    native.invoke.mockImplementation(async (command: string) => {
      if (command === "vibe_chat_state") return viewWith(pending);
      return undefined;
    });

    await act(async () => root.render(createElement(FloatingVibeChat, { onShown: () => {} })));

    const approvalRegion = container.querySelector('[aria-label="Approval request"]')!;
    expect(approvalRegion).not.toBeNull();
    expect(approvalRegion.textContent).toContain("Backend wants to");
    expect(container.querySelector("[data-crew-question-card]")).not.toBeNull();

    const approveButton = Array.from(
      approvalRegion.querySelectorAll<HTMLButtonElement>("button"),
    ).find((button) => button.textContent === "Approve")!;
    await act(async () => approveButton.click());
    expect(native.invoke).toHaveBeenCalledWith("vibe_chat_action", {
      monoId: "tm-crew-1",
      action: { kind: "approval", requestId: 42, decision: "allow" },
    });

    const questionButton = container.querySelector<HTMLButtonElement>("[data-crew-question-card]")!;
    await act(async () => questionButton.click());
    expect(native.invoke).toHaveBeenCalledWith("vibe_chat_action", {
      monoId: "tm-crew-1",
      action: { kind: "question", requestId: 77, reply: { answers: [] } },
    });
  });

  it("builds combined rosters gated by floatingTrayEnabled and derives Crew statuses", () => {
    const profiles = [crewProfile({ id: "tm-ok", status: "idle" }), crewProfile({ id: "bad_id", name: "Skip" })];
    const crewOnly = floatingCrewRoster(true, profiles);
    expect(crewOnly.map((entry) => entry.id)).toEqual(["tm-ok"]);
    expect(crewOnly[0]).toMatchObject({ mascot: { shape: "circle" }, kind: "specialist", color: "#22aa66" });

    const enabledState = {
      profiles,
      tasks: [],
      delegations: [],
      settings: { ...DEFAULT_TEAMMATE_SETTINGS, floatingTrayEnabled: true },
    };
    expect(combinedFloatingRoster(false, [], enabledState)).toHaveLength(1);
    const disabledState = {
      ...enabledState,
      settings: { ...DEFAULT_TEAMMATE_SETTINGS, floatingTrayEnabled: false },
    };
    expect(combinedFloatingRoster(false, [], disabledState)).toHaveLength(0);
  });
});
