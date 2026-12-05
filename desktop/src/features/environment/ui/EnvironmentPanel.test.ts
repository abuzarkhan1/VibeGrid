// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestTranscriptJump } from "../../sessions/model/transcriptJump";
import type {
  LocalServerCandidate,
  LocalServerStopResult,
} from "../../../platform/tauri/localServers";
import {
  beginThreadRecap,
  completeThreadRecap,
  failThreadRecap,
} from "../../sessions/model/threadRecapStore";
import {
  OPEN_DOCK_TAB_EVENT,
  environmentSections,
  setEnvironmentSectionVisible,
} from "../model/environmentPanel";
import { upsertProjectAction } from "../model/projectActions";
import {
  clearCachedRateLimits,
  setCachedRateLimits,
} from "../../providers/model/rateLimitsCache";
import {
  EnvironmentPanel,
  type EnvironmentPanelContext,
} from "./EnvironmentPanel";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../../sessions/model/transcriptJump", () => ({
  requestTranscriptJump: vi.fn(),
}));
const externalEditorsState = vi.hoisted(() => ({
  editors: null as { id: string; name: string }[] | null,
}));
const platformState = vi.hoisted(() => ({ isWin: false }));
vi.mock("../../../platform/tauri/platform", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../platform/tauri/platform")>();
  return {
    ...actual,
    get IS_WIN() {
      return platformState.isWin;
    },
  };
});
vi.mock("../../../platform/tauri/externalEditors", () => ({
  useExternalEditors: () => externalEditorsState.editors,
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

const invokeMock = vi.mocked(invoke);
const requestTranscriptJumpMock = vi.mocked(requestTranscriptJump);
const storedNotes = new Map<string, string>();

type PinRow = {
  sessionId: string;
  messageId: string;
  label: string;
  done: boolean;
  createdAt: number;
};
const storedPins = new Map<string, PinRow[]>();
const storedArtifacts = new Map<string, Record<string, unknown>>();

function pinsFor(sessionId: string): PinRow[] {
  return storedPins.get(sessionId) ?? [];
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  // Notes and Project instructions are opt-in by default (VibeGrid parity), so
  // enable every section here and let the visibility tests narrow from there.
  localStorage.setItem(
    "vibegrid.environmentSectionVisibility",
    JSON.stringify(
      Object.fromEntries(environmentSections.map((section) => [section.id, true])),
    ),
  );
  storedNotes.clear();
  storedPins.clear();
  storedArtifacts.clear();
  externalEditorsState.editors = null;
  platformState.isWin = false;
  clearCachedRateLimits();
  invokeMock.mockReset();
  requestTranscriptJumpMock.mockReset();
  invokeMock.mockImplementation(
    async (command: string, args?: Record<string, unknown>) => {
      const sessionId = String(args?.sessionId ?? "");
      if (command === "session_notes_get") {
        return storedNotes.has(sessionId)
          ? { sessionId, body: storedNotes.get(sessionId)!, updatedAt: 1 }
          : null;
      }
      if (command === "session_notes_set") {
        const body = String(args?.body ?? "");
        storedNotes.set(sessionId, body);
        return { sessionId, body, updatedAt: 2 };
      }
      if (command === "pinned_messages_list") {
        return pinsFor(sessionId);
      }
      if (command === "pinned_messages_remove") {
        const messageId = String(args?.messageId ?? "");
        storedPins.set(
          sessionId,
          pinsFor(sessionId).filter((row) => row.messageId !== messageId),
        );
        return null;
      }
      if (command === "pinned_messages_set_done") {
        const messageId = String(args?.messageId ?? "");
        const rows = pinsFor(sessionId).map((row) =>
          row.messageId === messageId ? { ...row, done: Boolean(args?.done) } : row,
        );
        storedPins.set(sessionId, rows);
        return rows.find((row) => row.messageId === messageId) ?? null;
      }
      if (command === "pinned_messages_set_label") {
        const messageId = String(args?.messageId ?? "");
        const rows = pinsFor(sessionId).map((row) =>
          row.messageId === messageId
            ? { ...row, label: String(args?.label ?? "") }
            : row,
        );
        storedPins.set(sessionId, rows);
        return rows.find((row) => row.messageId === messageId) ?? null;
      }
      if (command === "git_github_repo") return "acme/vibegrid";
      if (command === "git_diff_stats") {
        return { files: 0, additions: 0, deletions: 0 };
      }
      if (command === "local_servers_list") return [];
      if (command === "artifacts_get") {
        return storedArtifacts.get(String(args?.id ?? "")) ?? null;
      }
      return null;
    },
  );
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  container.remove();
  vi.unstubAllGlobals();
});

const SESSION = {
  id: "session-1",
  title: "Fix the palette",
  branch: "feat/ts-language-intelligence",
};

type PanelProps = {
  onRunAction?: Parameters<typeof EnvironmentPanel>[0]["onRunAction"];
  onOpenDiff?: Parameters<typeof EnvironmentPanel>[0]["onOpenDiff"];
  onCommitChanges?: Parameters<typeof EnvironmentPanel>[0]["onCommitChanges"];
  onBranchChange?: Parameters<typeof EnvironmentPanel>[0]["onBranchChange"];
  worktree?: boolean;
};

function render(context: EnvironmentPanelContext, props: PanelProps = {}) {
  act(() => {
    root.render(createElement(EnvironmentPanel, { context, ...props }));
  });
}

function environmentPanel(): Element | null {
  return document.querySelector('section[aria-label="Environment"]');
}

function sectionFor(name: string): Element | null {
  return document.querySelector(`section[aria-label="${name}"]`);
}

function sectionToggle(name: string): HTMLButtonElement {
  return sectionFor(name)!.querySelector<HTMLButtonElement>(
    "button[aria-expanded]",
  )!;
}

function expandSection(name: string) {
  const toggle = sectionToggle(name);
  if (toggle.getAttribute("aria-expanded") === "false") {
    act(() => toggle.click());
  }
}

function chooseSections(): HTMLButtonElement {
  return document.querySelector<HTMLButtonElement>(
    '[aria-label="Choose sections"]',
  )!;
}

function sectionCheckboxes(): HTMLButtonElement[] {
  return Array.from(
    document.querySelectorAll<HTMLButtonElement>('[role="checkbox"]'),
  );
}

function notesTextarea(): HTMLTextAreaElement | null {
  return document.querySelector<HTMLTextAreaElement>(
    '[aria-label="Session notes"]',
  );
}

function pinnedSection(): Element | null {
  return document.querySelector('section[aria-label="Pinned"]');
}

function recapSection(): Element | null {
  return document.querySelector('section[aria-label="Recap"]');
}

function doneCheckbox(label: string): HTMLButtonElement {
  return pinnedSection()!.querySelector<HTMLButtonElement>(
    `[aria-label="Mark done: ${label}"], [aria-label="Mark not done: ${label}"]`,
  )!;
}

function setInputValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function type(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function flushPromises() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("environment panel", () => {
  function withDiffStats(
    stats: { files: number; additions: number; deletions: number },
  ) {
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(
      async (command: string, args?: Record<string, unknown>) => {
        if (command === "git_diff_stats") return stats;
        return base(command, args);
      },
    );
  }

  const localServerCandidate: LocalServerCandidate = {
    pid: 501,
    command: "node",
    args: "/opt/homebrew/bin/vite --port 5173",
    lineageCommand: "",
    cwd: "/Users/me/app",
    ports: [5173],
    addresses: ["http://localhost:5173"],
  };

  function withLocalServers(stop: LocalServerStopResult) {
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(
      async (command: string, args?: Record<string, unknown>) => {
        if (command === "local_servers_list") return [localServerCandidate];
        if (command === "local_servers_stop") return stop;
        return base(command, args);
      },
    );
  }

  it("can stop a discovered local server on Windows", async () => {
    platformState.isWin = true;
    withLocalServers({ terminated: true, alive: false });
    render({ cwd: "/Users/me/app", session: SESSION });
    await flushPromises();
    expandSection("Local Servers");

    expect(sectionFor("Local Servers")!.textContent).toContain("Vite :5173");
    act(() =>
      document
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Stop server on port 5173"]',
        )!
        .click(),
    );
    await flushPromises();

    expect(invokeMock).toHaveBeenCalledWith("local_servers_stop", {
      pid: localServerCandidate.pid,
      port: 5173,
    });
  });

  it("does not report an already-stopped server as stopped by the user", async () => {
    withLocalServers({ terminated: false, alive: false });
    render({ cwd: "/Users/me/app", session: SESSION });
    await flushPromises();
    expandSection("Local Servers");
    act(() =>
      document
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Stop server on port 5173"]',
        )!
        .click(),
    );
    await flushPromises();

    expect(document.querySelector('[aria-label="Stopped servers"]')).toBeNull();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "The server was already stopped.",
    );
  });

  it("lays out the VibeGrid card rows with live git data", async () => {
    withDiffStats({ files: 2, additions: 12, deletions: 3 });
    render({ cwd: "/Users/me/diff-project", session: SESSION });
    await flushPromises();
    const panel = environmentPanel()!;
    expect(panel.textContent).toContain("Environment");
    expect(panel.textContent).toContain("Changes");
    expect(panel.textContent).toContain("+12");
    expect(panel.textContent).toContain("-3");
    expect(panel.textContent).toContain("Local");
    expect(panel.textContent).toContain("Commit and Push");
    expect(
      panel.querySelector('button[aria-label="Open changes"]'),
    ).not.toBeNull();
    expect(
      document.querySelector(
        '[aria-label="Branch feat/ts-language-intelligence"]',
      ),
    ).not.toBeNull();
  });

  it("keeps the worktree out of the branch row", async () => {
    render({ cwd: "/Users/me/vibegrid", session: SESSION }, { worktree: true });
    await flushPromises();
    const row = document.querySelector(
      '[aria-label="Branch feat/ts-language-intelligence"]',
    )!;
    expect(row.textContent).not.toContain("Worktree");
  });

  it("keeps the Actions section folded until opened", async () => {
    render({ cwd: "/Users/me/vibegrid", session: SESSION });
    await flushPromises();
    expect(sectionToggle("Actions").getAttribute("aria-expanded")).toBe(
      "false",
    );
    expect(sectionFor("Actions")!.textContent).not.toContain("Add action");
    expandSection("Actions");
    expect(sectionToggle("Actions").getAttribute("aria-expanded")).toBe("true");
  });

  it("opens the diff and the commit flow from the top rows", async () => {
    const onOpenDiff = vi.fn();
    const onCommitChanges = vi.fn();
    render(
      { cwd: "/Users/me/diff-project-2", session: SESSION },
      { onOpenDiff, onCommitChanges },
    );
    await flushPromises();
    act(() =>
      document
        .querySelector<HTMLButtonElement>('button[aria-label="Open changes"]')!
        .click(),
    );
    expect(onOpenDiff).toHaveBeenCalledWith(undefined, {
      sessionId: "session-1",
      cwd: "/Users/me/diff-project-2",
    });
    act(() =>
      document
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Commit and Push"]',
        )!
        .click(),
    );
    expect(onCommitChanges).toHaveBeenCalledWith({
      sessionId: "session-1",
      cwd: "/Users/me/diff-project-2",
    });
  });

  it("says so when no session is selected", () => {
    render({ cwd: "/Users/me/vibegrid", session: null });
    expect(document.body.textContent).toContain("No session selected");
    expect(document.body.textContent).not.toContain("Commit and Push");
  });

  it("hides and restores sections from the header", async () => {
    render({ cwd: "/Users/me/vibegrid", session: SESSION });
    await flushPromises();
    const toggle = chooseSections();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    act(() => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const boxes = sectionCheckboxes();
    expect(boxes).toHaveLength(environmentSections.length);
    for (const box of boxes) {
      expect(box.getAttribute("aria-checked")).toBe("true");
    }
    act(() => {
      for (const box of boxes) box.click();
    });
    expect(document.body.textContent).toContain("No sections enabled");
    expect(sectionFor("Actions")).toBeNull();
    act(() => {
      for (const box of sectionCheckboxes()) box.click();
    });
    expect(sectionFor("Actions")).not.toBeNull();
  });

  it("keeps hidden sections hidden across mounts", () => {
    act(() => {
      for (const section of environmentSections) {
        setEnvironmentSectionVisible(section.id, false);
      }
    });
    render({ cwd: "/Users/me/vibegrid", session: SESSION });
    expect(document.body.textContent).toContain("No sections enabled");
    expect(sectionFor("Actions")).toBeNull();
  });

  it("loads a saved note for the active session", async () => {
    storedNotes.set("session-1", "Remember the quiet keyboard");
    render({ cwd: "/Users/me/vibegrid", session: SESSION });
    await flushPromises();
    expect(notesTextarea()?.value).toBe("Remember the quiet keyboard");
  });

  it("saves a typed note after a short pause", async () => {
    vi.useFakeTimers();
    render({ cwd: "/Users/me/vibegrid", session: SESSION });
    await flushPromises();
    type(notesTextarea()!, "Follow up on the palette");
    await flushPromises();
    expect(invokeMock).not.toHaveBeenCalledWith(
      "session_notes_set",
      expect.anything(),
    );
    await act(async () => {
      vi.advanceTimersByTime(600);
    });
    expect(invokeMock).toHaveBeenCalledWith("session_notes_set", {
      sessionId: "session-1",
      body: "Follow up on the palette",
    });
  });

  it("switches to the other session's note", async () => {
    storedNotes.set("session-1", "First thread");
    storedNotes.set("session-2", "Second thread");
    render({ cwd: "/Users/me/vibegrid", session: SESSION });
    await flushPromises();
    expect(notesTextarea()?.value).toBe("First thread");
    render({
      cwd: "/Users/me/vibegrid",
      session: { ...SESSION, id: "session-2", title: "Ship the palette" },
    });
    await flushPromises();
    expect(notesTextarea()?.value).toBe("Second thread");
  });

  it("asks for a session before taking notes", () => {
    render({ cwd: "/Users/me/vibegrid", session: null });
    expect(notesTextarea()).toBeNull();
    const notes = sectionFor("Notepad");
    expect(notes?.textContent).toContain("No session selected");
  });
});

describe("pinned messages", () => {
  const PIN_SESSION = {
    ...SESSION,
    id: "pin-session-1",
    title: "Pin the reply",
  };

  it("lists the session's pins and jumps to one", async () => {
    storedPins.set("pin-session-1", [
      {
        sessionId: "pin-session-1",
        messageId: "reply-1",
        label: "The lint step failed.",
        done: false,
        createdAt: 1,
      },
      {
        sessionId: "pin-session-1",
        messageId: "reply-2",
        label: "Ship it.",
        done: true,
        createdAt: 2,
      },
    ]);
    render({ cwd: "/Users/me/vibegrid", session: PIN_SESSION });
    await flushPromises();
    const section = pinnedSection()!;
    expect(section.textContent).toContain("The lint step failed.");
    expect(section.textContent).toContain("Ship it.");
    expect(doneCheckbox("Ship it.").getAttribute("aria-checked")).toBe("true");
    expect(
      doneCheckbox("The lint step failed.").getAttribute("aria-checked"),
    ).toBe("false");
    act(() => {
      section
        .querySelector<HTMLButtonElement>(
          '[aria-label="Show pinned message: The lint step failed."]',
        )!
        .click();
    });
    expect(requestTranscriptJumpMock).toHaveBeenCalledWith(
      "pin-session-1",
      "reply-1",
    );
  });

  it("marks a pinned reply done", async () => {
    storedPins.set("pin-session-2", [
      {
        sessionId: "pin-session-2",
        messageId: "reply-1",
        label: "The lint step failed.",
        done: false,
        createdAt: 1,
      },
    ]);
    render({
      cwd: "/Users/me/vibegrid",
      session: { ...SESSION, id: "pin-session-2" },
    });
    await flushPromises();
    act(() => doneCheckbox("The lint step failed.").click());
    await flushPromises();
    expect(invokeMock).toHaveBeenCalledWith("pinned_messages_set_done", {
      sessionId: "pin-session-2",
      messageId: "reply-1",
      done: true,
    });
    expect(
      doneCheckbox("The lint step failed.").getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("renames a pin inline", async () => {
    storedPins.set("pin-session-3", [
      {
        sessionId: "pin-session-3",
        messageId: "reply-1",
        label: "The lint step failed.",
        done: false,
        createdAt: 1,
      },
    ]);
    render({
      cwd: "/Users/me/vibegrid",
      session: { ...SESSION, id: "pin-session-3" },
    });
    await flushPromises();
    act(() =>
      pinnedSection()!
        .querySelector<HTMLButtonElement>(
          '[aria-label="Rename pinned message: The lint step failed."]',
        )!
        .click(),
    );
    const input = document.querySelector<HTMLInputElement>(
      '[aria-label="Pinned message label"]',
    )!;
    setInputValue(input, "Lint fix");
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    await flushPromises();
    expect(invokeMock).toHaveBeenCalledWith("pinned_messages_set_label", {
      sessionId: "pin-session-3",
      messageId: "reply-1",
      label: "Lint fix",
    });
    expect(pinnedSection()!.textContent).toContain("Lint fix");
    expect(
      document.querySelector('[aria-label="Pinned message label"]'),
    ).toBeNull();
  });

  it("unpins a reply", async () => {
    storedPins.set("pin-session-4", [
      {
        sessionId: "pin-session-4",
        messageId: "reply-1",
        label: "The lint step failed.",
        done: false,
        createdAt: 1,
      },
    ]);
    render({
      cwd: "/Users/me/vibegrid",
      session: { ...SESSION, id: "pin-session-4" },
    });
    await flushPromises();
    act(() =>
      pinnedSection()!
        .querySelector<HTMLButtonElement>(
          '[aria-label="Unpin message: The lint step failed."]',
        )!
        .click(),
    );
    await flushPromises();
    expect(invokeMock).toHaveBeenCalledWith("pinned_messages_remove", {
      sessionId: "pin-session-4",
      messageId: "reply-1",
    });
    // The last pin is gone, so the section disappears — same as the reference card.
    expect(pinnedSection()).toBeNull();
  });

  it("hides the pinned section while nothing is pinned", async () => {
    render({
      cwd: "/Users/me/vibegrid",
      session: { ...SESSION, id: "pin-session-5" },
    });
    await flushPromises();
    expect(pinnedSection()).toBeNull();
  });

  it("hides the pinned section without a session", () => {
    render({ cwd: "/Users/me/vibegrid", session: null });
    expect(pinnedSection()).toBeNull();
  });
});

describe("thread recap", () => {
  it("shows the stored recap for the session", async () => {
    completeThreadRecap("recap-session-1", {
      text: "Palette modes are wired; only the keyboard hints are left.",
      coveredBlockId: "block-4",
      sourceSignature: "sig-1",
      updatedAt: 10,
    });
    render({
      cwd: "/Users/me/vibegrid",
      session: { ...SESSION, id: "recap-session-1" },
    });
    await flushPromises();
    expect(recapSection()!.textContent).toContain(
      "Palette modes are wired; only the keyboard hints are left.",
    );
  });

  it("shows that a recap is being written", async () => {
    beginThreadRecap("recap-session-2", "sig-2");
    render({
      cwd: "/Users/me/vibegrid",
      session: { ...SESSION, id: "recap-session-2" },
    });
    await flushPromises();
    expect(recapSection()!.textContent).toContain("Writing recap");
  });

  it("says when a recap could not be written", async () => {
    failThreadRecap("recap-session-3", "sig-3");
    render({
      cwd: "/Users/me/vibegrid",
      session: { ...SESSION, id: "recap-session-3" },
    });
    await flushPromises();
    expect(recapSection()!.textContent).toContain("Couldn't write a recap");
  });

  it("hides the recap section while there is no recap yet", async () => {
    render({
      cwd: "/Users/me/vibegrid",
      session: { ...SESSION, id: "recap-session-4" },
    });
    await flushPromises();
    expect(recapSection()).toBeNull();
  });

  it("hides the recap section without a session", () => {
    render({ cwd: "/Users/me/vibegrid", session: null });
    expect(recapSection()).toBeNull();
  });
});

describe("saved project actions", () => {
  type RunFn = NonNullable<
    Parameters<typeof EnvironmentPanel>[0]["onRunAction"]
  >;

  function renderWithRun(
    context: EnvironmentPanelContext,
    onRunAction?: RunFn,
  ) {
    act(() => {
      root.render(
        createElement(EnvironmentPanel, { context, onRunAction }),
      );
    });
  }

  function actionsSection(): Element | null {
    return document.querySelector('section[aria-label="Actions"]');
  }

  function dialog(): Element | null {
    return document.querySelector('[role="dialog"]');
  }

  it("starts empty with an add row and saves through the dialog", () => {
    renderWithRun({ cwd: "/Users/me/vibegrid", session: SESSION }, () => {});
    expandSection("Actions");
    expect(actionsSection()!.textContent).toContain("No saved actions yet");
    act(() => {
      actionsSection()!
        .querySelector<HTMLButtonElement>('button[aria-label="Add action"]')!
        .click();
    });
    const panel = dialog()!;
    setInputValue(panel.querySelector<HTMLInputElement>('input[placeholder="Dev server"]')!, "Dev server");
    type(panel.querySelector<HTMLTextAreaElement>('textarea[placeholder="npm run dev"]')!, "npm run dev");
    act(() => {
      Array.from(panel.querySelectorAll<HTMLButtonElement>("button")).find(
        (button) => button.textContent === "Save",
      )!.click();
    });
    expect(dialog()).toBeNull();
    expect(actionsSection()!.textContent).toContain("Dev server");
  });

  it("runs an action through the provided callback", () => {
    const runs: string[] = [];
    const onRunAction: RunFn = (_cwd, action) => runs.push(action.command);
    upsertProjectAction("/Users/me/vibegrid", {
      id: "a1",
      name: "Dev server",
      command: "npm run dev",
      icon: "play",
    });
    renderWithRun(
      { cwd: "/Users/me/vibegrid", session: SESSION },
      onRunAction,
    );
    expandSection("Actions");
    act(() => {
      actionsSection()!
        .querySelector<HTMLButtonElement>('button[aria-label="Run Dev server"]')!
        .click();
    });
    expect(runs).toEqual(["npm run dev"]);
  });

  it("disables run affordances when the host cannot run actions", () => {
    upsertProjectAction("/Users/me/vibegrid", {
      id: "a1",
      name: "Dev server",
      command: "npm run dev",
      icon: "play",
    });
    render({ cwd: "/Users/me/vibegrid", session: SESSION });
    expandSection("Actions");
    const runButton = actionsSection()!.querySelector<HTMLButtonElement>(
      'button[aria-label="Run Dev server"]',
    )!;
    expect(runButton.disabled).toBe(true);
  });
});

describe("external editor", () => {
  function editorSection(): Element | null {
    return document.querySelector('section[aria-label="Editor"]');
  }

  it("lists installed editors and opens the project in one", async () => {
    externalEditorsState.editors = [
      { id: "vscode", name: "VS Code" },
      { id: "zed", name: "Zed" },
    ];
    render({ cwd: "/Users/me/vibegrid", session: SESSION });
    await flushPromises();
    const section = editorSection()!;
    expect(section.textContent).toContain("Open in VS Code");
    expect(section.textContent).toContain("Open in Zed");
    act(() => {
      section
        .querySelector<HTMLButtonElement>('button[aria-label="Open in Zed"]')!
        .click();
    });
    await flushPromises();
    expect(invokeMock).toHaveBeenCalledWith("open_in_external_editor", {
      editorId: "zed",
      target: "/Users/me/vibegrid",
    });
  });

  it("renders nothing while discovery is still running", async () => {
    render({ cwd: "/Users/me/vibegrid", session: SESSION });
    await flushPromises();
    expect(editorSection()).toBeNull();
  });

  it("hides the editor section when nothing is installed", async () => {
    externalEditorsState.editors = [];
    render({ cwd: "/Users/me/vibegrid", session: SESSION });
    await flushPromises();
    expect(editorSection()).toBeNull();
  });
});

describe("GitHub repository", () => {
  function repositorySection(): Element | null {
    return document.querySelector('section[aria-label="Repository"]');
  }

  it("shows the repository and opens it on GitHub", async () => {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    render({ cwd: "/Users/me/repo-project", session: SESSION });
    await flushPromises();
    const section = repositorySection()!;
    expect(section.textContent).toContain("acme/vibegrid");
    act(() => {
      section
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Open acme/vibegrid on GitHub"]',
        )!
        .click();
    });
    expect(vi.mocked(openUrl)).toHaveBeenCalledWith(
      "https://github.com/acme/vibegrid",
    );
  });

  it("hides the repository section when the project has no GitHub remote", async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === "git_github_repo") throw new Error("no remote");
      return null;
    });
    render({ cwd: "/Users/me/no-remote", session: SESSION });
    await flushPromises();
    expect(repositorySection()).toBeNull();
  });
});

describe("sidechats", () => {
  const SIDE_SESSION = {
    ...SESSION,
    id: "side-session-1",
    blocks: [
      {
        id: "u1",
        role: "user" as const,
        text: "Why is the palette slow?",
        btwThreads: [
          {
            id: "btw-1",
            sourceEndBlockId: "a1",
            createdAt: 1,
            updatedAt: 2,
            status: "ready" as const,
            messages: [
              {
                id: "q1",
                role: "user" as const,
                text: "What does the profiler say?",
                createdAt: 1,
              },
            ],
          },
        ],
      },
      { id: "a1", role: "assistant" as const, text: "Answer" },
    ],
  };

  function sidechatsSection(): Element | null {
    return document.querySelector('section[aria-label="Side chats"]');
  }

  it("lists a side conversation and jumps to its turn", () => {
    render({ cwd: "/Users/me/vibegrid", session: SIDE_SESSION });
    const section = sidechatsSection()!;
    expect(section.textContent).toContain("What does the profiler say?");
    act(() => {
      section
        .querySelector<HTMLButtonElement>(
          '[aria-label="Show sidechat: What does the profiler say?"]',
        )!
        .click();
    });
    expect(requestTranscriptJumpMock).toHaveBeenCalledWith(
      "side-session-1",
      "a1",
    );
  });

  it("hides the side chats section when there are none", () => {
    render({ cwd: "/Users/me/vibegrid", session: SESSION });
    expect(sidechatsSection()).toBeNull();
  });
});

describe("subagents", () => {
  const SUBAGENT_SESSION = {
    ...SESSION,
    id: "subagent-session-1",
    blocks: [
      {
        id: "agent-1",
        role: "tool" as const,
        text: "Explore the palette",
        tool: { kind: "agent", title: "Explore the palette", status: "completed" },
      },
      {
        id: "agent-2",
        role: "tool" as const,
        text: "Review the diff",
        tool: { kind: "agent", title: "Review the diff", status: "running" },
      },
    ],
  };

  function subagentsSection(): Element | null {
    return document.querySelector('section[aria-label="Subagents"]');
  }

  it("lists agent runs with their state and jumps to one", () => {
    render({ cwd: "/Users/me/vibegrid", session: SUBAGENT_SESSION });
    const section = subagentsSection()!;
    expect(section.textContent).toContain("Explore the palette");
    expect(section.textContent).toContain("Review the diff");
    expect(section.textContent).toContain("Done");
    expect(section.textContent).toContain("Running");
    act(() => {
      section
        .querySelector<HTMLButtonElement>(
          '[aria-label="Show subagent: Explore the palette"]',
        )!
        .click();
    });
    expect(requestTranscriptJumpMock).toHaveBeenCalledWith(
      "subagent-session-1",
      "agent-1",
    );
  });

  it("hides the subagents section when no agent ran", () => {
    render({ cwd: "/Users/me/vibegrid", session: SESSION });
    expect(subagentsSection()).toBeNull();
  });
});

describe("background tasks", () => {
  const TASKS = [
    {
      id: "dev",
      description: "Run the dev server",
      command: "npm run dev",
      startedAt: 1_000,
      status: "running" as const,
    },
    {
      id: "watch",
      description: "Watch tests",
      startedAt: 2_000,
      status: "running" as const,
    },
    {
      id: "build",
      description: "Build the bundle",
      startedAt: 3_000,
      status: "failed" as const,
      completedAt: 9_000,
      exitCode: 1,
    },
  ];

  function backgroundSection(): Element | null {
    return document.querySelector('section[aria-label="Background tasks"]');
  }

  it("summarizes running and failed work on one row and opens the dock", () => {
    const seen: unknown[] = [];
    const listener = (event: Event) => seen.push((event as CustomEvent).detail);
    window.addEventListener(OPEN_DOCK_TAB_EVENT, listener);
    try {
      render({
        cwd: "/Users/me/vibegrid",
        session: { ...SESSION, backgroundTaskInfos: TASKS },
      });
      const section = backgroundSection()!;
      expect(section.textContent).toContain("2 running");
      expect(section.textContent).toContain("1 failed");
      expect(section.querySelector(".text-state-danger")?.textContent).toBe(
        "1 failed",
      );
      // One row however many tasks run.
      expect(section.querySelectorAll("button")).toHaveLength(1);
      act(() => {
        section
          .querySelector<HTMLButtonElement>(
            '[aria-label="Open background tasks: 2 running, 1 failed"]',
          )!
          .click();
      });
      expect(seen).toEqual([{ tab: "background" }]);
    } finally {
      window.removeEventListener(OPEN_DOCK_TAB_EVENT, listener);
    }
  });

  it("reads done once nothing runs anymore", () => {
    render({
      cwd: "/Users/me/vibegrid",
      session: {
        ...SESSION,
        backgroundTaskInfos: TASKS.map((task) =>
          task.status === "running"
            ? { ...task, status: "finished" as const, completedAt: 9_000 }
            : task,
        ),
      },
    });
    const section = backgroundSection()!;
    expect(section.textContent).toContain("3 done");
    expect(section.textContent).toContain("1 failed");
    expect(section.textContent).not.toContain("running");
  });

  it("hides the section without background work", () => {
    render({ cwd: "/Users/me/vibegrid", session: SESSION });
    expect(backgroundSection()).toBeNull();
    render({
      cwd: "/Users/me/vibegrid",
      session: { ...SESSION, backgroundTaskInfos: [] },
    });
    expect(backgroundSection()).toBeNull();
  });

  it("normalizes legacy description strings into a running summary", () => {
    render({
      cwd: "/Users/me/vibegrid",
      session: {
        ...SESSION,
        backgroundTaskInfos: ["npm run dev", "watch tests"] as never,
      },
    });
    expect(backgroundSection()!.textContent).toContain("2 running");
  });
});

describe("usage", () => {
  const USAGE_SESSION = {
    ...SESSION,
    id: "usage-session-1",
    harness: "opencode" as const,
  };

  function usageSection(): Element | null {
    return document.querySelector('section[aria-label="Usage"]');
  }

  function seedUsage() {
    setCachedRateLimits("opencode", "default", {
      provider: "opencode",
      session: { usedPercent: 42, windowMinutes: 300, resetsAt: null },
      weekly: { usedPercent: 7, windowMinutes: 10_080, resetsAt: null },
      monthly: null,
      resetCredits: null,
      updatedAt: 1,
      error: null,
      status: "ok",
    });
  }

  it("shows the provider's account windows", async () => {
    seedUsage();
    render({ cwd: "/Users/me/vibegrid", session: USAGE_SESSION });
    await flushPromises();
    const text = usageSection()!.textContent!;
    expect(text).toContain("5h");
    expect(text).toContain("42%");
    expect(text).toContain("wk");
    expect(text).toContain("7%");
  });

  it("refreshes the account usage on demand", async () => {
    seedUsage();
    render({ cwd: "/Users/me/vibegrid", session: USAGE_SESSION });
    await flushPromises();
    act(() => {
      usageSection()!
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Refresh usage"]',
        )!
        .click();
    });
    await flushPromises();
    expect(invokeMock).toHaveBeenCalledWith("fetch_opencode_go_usage");
  });

  it("hides the usage section when the provider has no account usage", async () => {
    render({
      cwd: "/Users/me/vibegrid",
      session: { ...SESSION, harness: "cursor" as const },
    });
    await flushPromises();
    expect(usageSection()).toBeNull();
  });
});

describe("artifact outputs", () => {
  const OUTPUT_SESSION = {
    ...SESSION,
    id: "output-session-1",
    blocks: [
      {
        id: "turn-1",
        role: "assistant" as const,
        text: "Drafted the notes",
        artifactCards: [
          {
            id: "art-1",
            kind: "document" as const,
            title: "Release notes",
            summary: "Draft",
          },
        ],
      },
    ],
  };

  function outputsSection(): Element | null {
    return document.querySelector('section[aria-label="Outputs"]');
  }

  it("lists artifact cards and opens one in a reader", async () => {
    storedArtifacts.set("art-1", {
      id: "art-1",
      kind: "document",
      title: "Release notes",
      body: "Shipped the palette.",
      createdAt: 1,
      updatedAt: 2,
    });
    render({ cwd: "/Users/me/vibegrid", session: OUTPUT_SESSION });
    await flushPromises();
    const section = outputsSection()!;
    expect(section.textContent).toContain("Release notes");
    expect(section.textContent).toContain("Document");
    act(() => {
      section
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Open output: Release notes"]',
        )!
        .click();
    });
    await flushPromises();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(invokeMock).toHaveBeenCalledWith("artifacts_get", { id: "art-1" });
    expect(dialog.textContent).toContain("Shipped the palette.");
    act(() => {
      dialog
        .querySelector<HTMLButtonElement>('button[aria-label="Close output"]')!
        .click();
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("hides the outputs section when the session has no outputs", async () => {
    render({ cwd: "/Users/me/vibegrid", session: SESSION });
    await flushPromises();
    expect(outputsSection()).toBeNull();
  });
});

describe("pull request", () => {
  const PR_SESSION = {
    ...SESSION,
    id: "pr-session-1",
    linkedWorkItem: {
      kind: "pr" as const,
      repo: "acme/vibegrid",
      number: 42,
      url: "https://github.com/acme/vibegrid/pull/42",
    },
  };

  function prSection(): Element | null {
    return document.querySelector('section[aria-label="Pull request"]');
  }

  beforeEach(() => {
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(
      async (command: string, args?: Record<string, unknown>) => {
        if (command === "git_github_pr_checks") {
          return {
            headOid: "abc123",
            state: "open",
            checks: [
              {
                name: "build",
                workflow: "CI",
                state: "pass",
                url: "https://github.com/acme/vibegrid/actions/runs/1/job/2",
                startedAt: null,
                completedAt: null,
              },
            ],
          };
        }
        return base(command, args);
      },
    );
  });

  it("shows the linked pull request's checks", async () => {
    render({ cwd: "/Users/me/vibegrid", session: PR_SESSION });
    await flushPromises();
    const text = prSection()!.textContent!;
    expect(text).toContain("#42");
    expect(text).toContain("1 passed");
    expect(invokeMock).toHaveBeenCalledWith("git_github_pr_checks", {
      cwd: "/Users/me/vibegrid",
      repo: "acme/vibegrid",
      number: 42,
    });
  });

  it("opens the pull request on GitHub", async () => {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    render({ cwd: "/Users/me/vibegrid", session: PR_SESSION });
    await flushPromises();
    act(() => {
      prSection()!
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Open pull request #42"]',
        )!
        .click();
    });
    expect(vi.mocked(openUrl)).toHaveBeenCalledWith(
      "https://github.com/acme/vibegrid/pull/42",
    );
  });

  it("hides the pull request section when no pull request is linked", () => {
    render({ cwd: "/Users/me/vibegrid", session: SESSION });
    expect(prSection()).toBeNull();
  });
});

describe("project instructions", () => {
  const INSTRUCTION_CWD = "/Users/me/instructions-project";

  function instructionsTextarea(): HTMLTextAreaElement | null {
    return document.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Project instructions"]',
    );
  }

  it("loads saved instructions for the project", async () => {
    const { saveProjectInstructions } = await import(
      "../../projects/model/projectInstructions"
    );
    saveProjectInstructions(INSTRUCTION_CWD, "Prefer small commits.");
    render({ cwd: INSTRUCTION_CWD, session: SESSION });
    await flushPromises();
    expect(instructionsTextarea()?.value).toBe("Prefer small commits.");
  });

  it("saves edits for the project immediately", async () => {
    const { loadProjectInstructions } = await import(
      "../../projects/model/projectInstructions"
    );
    render({ cwd: INSTRUCTION_CWD, session: SESSION });
    await flushPromises();
    type(instructionsTextarea()!, "Run the lint gate first.");
    expect(loadProjectInstructions(INSTRUCTION_CWD)).toBe(
      "Run the lint gate first.",
    );
    expect(document.body.textContent).toContain("24/4000");
  });
});

describe("local servers", () => {
  const CANDIDATE = {
    pid: 4242,
    ppid: 1,
    command: "node",
    args: "/opt/homebrew/bin/vite --port 5173",
    lineageCommand: "",
    cwd: "/Users/me/vibegrid",
    ports: [5173],
    addresses: ["http://localhost:5173"],
  };

  let listResponse: unknown = [CANDIDATE];
  let stopResponse: unknown = { terminated: true, alive: false };

  function serversSection(): Element | null {
    return document.querySelector('section[aria-label="Local Servers"]');
  }

  function stopButton(): HTMLButtonElement | null {
    return serversSection()!.querySelector<HTMLButtonElement>(
      'button[aria-label="Stop server on port 5173"]',
    );
  }

  function stoppedList(): Element | null {
    return serversSection()!.querySelector('[aria-label="Stopped servers"]');
  }

  beforeEach(() => {
    listResponse = [CANDIDATE];
    stopResponse = { terminated: true, alive: false };
    const base = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(
      async (command: string, args?: Record<string, unknown>) => {
        if (command === "local_servers_list") return listResponse;
        if (command === "local_servers_stop") return stopResponse;
        return base(command, args);
      },
    );
  });

  it("keeps the server rows behind a collapsed header with the live count", async () => {
    render({ cwd: "/Users/me/vibegrid", session: SESSION });
    await flushPromises();
    const toggle = sectionToggle("Local Servers");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain("Local Servers");
    expect(toggle.textContent).toContain("1");
    expect(stopButton()).toBeNull();
    expandSection("Local Servers");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(stopButton()).not.toBeNull();
  });

  it("shows a zero count on the header when no server is running", async () => {
    listResponse = [];
    render({ cwd: "/Users/me/vibegrid", session: SESSION });
    await flushPromises();
    expect(sectionToggle("Local Servers").textContent).toContain("0");
  });

  it("moves a stopped server into the stopped list", async () => {
    render({ cwd: "/Users/me/vibegrid", session: SESSION });
    await flushPromises();
    expandSection("Local Servers");
    expect(serversSection()!.textContent).toContain("Vite :5173");
    act(() => stopButton()!.click());
    await flushPromises();
    expect(invokeMock).toHaveBeenCalledWith("local_servers_stop", {
      pid: 4242,
      port: 5173,
    });
    expect(stoppedList()!.textContent).toContain("Vite :5173");
    expect(stopButton()).toBeNull();
  });

  it("clears the stopped list on refresh", async () => {
    render({ cwd: "/Users/me/vibegrid", session: SESSION });
    await flushPromises();
    expandSection("Local Servers");
    act(() => stopButton()!.click());
    await flushPromises();
    expect(stoppedList()).not.toBeNull();
    listResponse = [];
    act(() => {
      serversSection()!
        .querySelector<HTMLButtonElement>('button[aria-label="Refresh servers"]')!
        .click();
    });
    await flushPromises();
    expect(stoppedList()).toBeNull();
    expect(serversSection()!.textContent).toContain("No local dev servers");
  });

  it("keeps the row running when the process survives the stop signal", async () => {
    stopResponse = { terminated: false, alive: true };
    render({ cwd: "/Users/me/vibegrid", session: SESSION });
    await flushPromises();
    expandSection("Local Servers");
    act(() => stopButton()!.click());
    await flushPromises();
    expect(stoppedList()).toBeNull();
    expect(stopButton()).not.toBeNull();
    expect(serversSection()!.textContent).toContain("still shutting down");
  });
});
