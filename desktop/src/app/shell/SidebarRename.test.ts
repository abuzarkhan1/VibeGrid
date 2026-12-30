// @vitest-environment happy-dom
import { act, createElement, StrictMode, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatSessionTitle } from "../../features/sessions/model/session";
import { formatReminderTime } from "../../features/sessions/model/sessionReminders";
import { Sidebar } from "./Sidebar";
import {
  loadSessionFolders,
  saveSessionFolders,
} from "../../features/sessions/model/sessionFolders";
import { useProjectDiffStats } from "../../features/source-control/hooks/useProjectDiffStats";
import { copyText } from "../../platform/tauri/clipboard";
import {
  createVibe,
  saveVibeSessionId,
} from "../../features/vibes/model/vibe";

vi.mock("../../features/source-control/hooks/useProjectDiffStats", () => ({
  useProjectDiffStats: vi.fn(() => null),
}));
vi.mock("../../features/source-control/hooks/useGitFileStatuses", () => ({
  useGitFileStatuses: () => ({ files: new Map(), dirs: new Map() }),
}));
vi.mock("./SidebarUpdate", () => ({ SidebarUpdateFooter: () => null, UpdateRailProgress: () => null }));
vi.mock("../../features/files/ui/FileTree", () => ({
  FileTree: ({ cwd, rootLabel }: { cwd: string; rootLabel?: string }) =>
    createElement("div", { "data-explorer-cwd": cwd }, rootLabel),
}));
vi.mock("../../platform/tauri/clipboard", () => ({
  copyText: vi.fn().mockResolvedValue(undefined),
}));

let container: HTMLDivElement;
let root: Root;
let props: ComponentProps<typeof Sidebar>;

function render() {
  root.render(createElement(Sidebar, props));
}

function card(): HTMLElement {
  return container.querySelector('[data-session-card="session-1"]')!;
}

function renameInput(): HTMLInputElement {
  return container.querySelector("input:not([placeholder])")!;
}

function projectSearchInput(): HTMLInputElement | null {
  return document.querySelector('input[placeholder="Search projects..."]');
}

function pressKey(target: HTMLElement, key: string) {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
  });
  act(() => target.dispatchEvent(event));
  return event;
}

function typeTitle(input: HTMLInputElement, title: string) {
  // EXTERNAL(React): React overrides the HTMLInputElement value setter on controlled inputs, so
  // tests must invoke the native HTMLInputElement.prototype setter for React to recognize a
  // value change.
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setter.call(input, title);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function startRename() {
  act(() => {
    card().dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
    );
  });
  const rename = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
  ).find((item) => item.textContent?.startsWith("Rename"))!;
  expect(rename.disabled).toBe(false);
  act(() => rename.click());
  return renameInput();
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(copyText).mockReset().mockResolvedValue(undefined);
  vi.mocked(useProjectDiffStats).mockReturnValue(null);
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
    clear: () => stored.clear(),
  });
  props = {
    cwd: "/workspace/project",
    open: true,
    sessions: [
      {
        id: "session-1",
        cwd: "/workspace/project",
        harness: "codex",
        model: "",
        runtimeMode: "supervised",
        title: formatSessionTitle("codex", "Original conversation"),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ],
    busySessionIds: new Set(["session-1"]),
    approvalSessionIds: new Set(),
    activeSessionId: "session-1",
    status: "idle",
    pending: false,
    tab: "files",
    recents: [{ path: "/workspace/project", openedAt: Date.now() }],
    projectRailOpen: true,
    compactProjectRail: false,
    onSelectProject: vi.fn(),
    onOpenProject: vi.fn(),
    filesSearchOpen: false,
    onSelectSession: vi.fn(),
    onRenameSession: vi.fn((id: string, title: string) => {
      props = {
        ...props,
        sessions: props.sessions.map((session) =>
          session.id === id
            ? { ...session, title: formatSessionTitle(session.harness, title) }
            : session,
        ),
      };
      render();
    }),
    onOpenFile: vi.fn(),
    onTabChange: vi.fn(),
    onFilesSearchOpenChange: vi.fn(),
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("leaves the resident agent and its description out of the session list", () => {
  saveVibeSessionId(createVibe(["/workspace/project"]).id, "resident");
  props.sessions = [
    ...props.sessions,
    {
      ...props.sessions[0],
      id: "resident",
      title: "Resident agent description",
    },
  ];
  act(() => render());
  expect(card()).not.toBeNull();
  expect(container.querySelector('[data-session-card="resident"]')).toBeNull();
  expect(container.querySelector("[data-mono]")).toBeNull();
  expect(container.textContent).not.toContain("Resident agent description");
});

it("omits hidden Mono launches from history, open sessions and folders", () => {
  const hidden = {
    ...props.sessions[0],
    id: "hidden-launch",
    title: "Mono background work",
    sidebarHidden: true,
  };
  props.sessions = [...props.sessions, hidden];
  props.openSessions = [hidden];
  saveSessionFolders("/workspace/project", [
    { id: "folder", name: "Work", sessionIds: [hidden.id], collapsed: false },
  ]);
  act(() => render());
  expect(card()).not.toBeNull();
  expect(container.querySelector('[data-session-card="hidden-launch"]')).toBeNull();
  expect(container.textContent).not.toContain(hidden.title);
  props.sessions = props.sessions.filter((session) => session.id !== hidden.id);
  act(() => render());
  expect(container.querySelector('[data-session-card="hidden-launch"]')).toBeNull();
});

describe("project rail visibility", () => {
  it("keeps the mounted rail and its scroll state when collapsed", async () => {
    props = {
      ...props,
      recents: [{ path: "/workspace/project", openedAt: Date.now() }],
      projectRailOpen: true,
      compactProjectRail: false,
      onSelectProject: vi.fn(),
      onOpenProject: vi.fn(),
    };
    await act(async () => render());
    const rail = container.querySelector<HTMLElement>('nav[aria-label="Projects"]');
    expect(rail).not.toBeNull();
    rail!.scrollTop = 37;

    props = { ...props, projectRailOpen: false };
    await act(async () => render());
    expect(rail?.classList.contains("hidden")).toBe(true);

    props = { ...props, projectRailOpen: true };
    await act(async () => render());
    expect(container.querySelector('nav[aria-label="Projects"]')).toBe(rail);
    expect(rail?.scrollTop).toBe(37);
  });
});

describe("project rail chat lines", () => {
  it("keeps the agent mark and preserves urgent states beside archive actions", () => {
    props.onArchiveSession = vi.fn();
    act(() => render());
    const mark = card().querySelector("img");
    expect(mark).not.toBeNull();
    expect(card().querySelector('.rail-row-trailing [aria-label="Working"]')).not.toBeNull();

    props.approvalSessionIds = new Set(["session-1"]);
    act(() => render());
    expect(card().querySelector("img")).toBe(mark);
    expect(card().querySelector('.rail-row-alert [aria-label="Needs approval"]')).not.toBeNull();
    expect(card().querySelector('[aria-label="Working"]')).toBeNull();

    props.approvalSessionIds = new Set();
    props.busySessionIds = new Set();
    props.sessions = [{ ...props.sessions[0], turnState: "failed" }];
    act(() => render());
    expect(card().querySelector('.rail-row-alert [aria-label="Failed"]')).not.toBeNull();
    expect(card().querySelector(".rail-row-actions button")).not.toBeNull();
  });

  it("returns to a timestamp without losing the unread indicator", () => {
    props.busySessionIds = new Set();
    props.unseenFinishedIds = new Set(["session-1"]);
    act(() => render());
    expect(card().querySelector('[aria-label="Done"]')).not.toBeNull();
    props.sessions = [{ ...props.sessions[0], updatedAt: Date.now() - 120_000 }];
    act(() => render());
    expect(card().querySelector('[aria-label="Unread"]')).not.toBeNull();
    expect(card().querySelector(".rail-row-trailing")?.textContent).toBeTruthy();
  });

  it("tells an empty active project it has no sessions yet", () => {
    props.sessions = [];
    act(() => render());
    expect(container.textContent).toContain("No sessions yet");
    expect(
      container.querySelector<HTMLButtonElement>('button[title="No chats"]')!
        .disabled,
    ).toBe(true);
  });

  it("shows the failed line when history could not load", () => {
    props.loadedProjects = new Set(["/workspace/project"]);
    props.historyErrors = new Set(["/workspace/project"]);
    act(() => render());
    expect(container.textContent).toContain("Couldn’t load sessions");
  });
});

describe("worktree explorer visibility", () => {
  it("does not mount the file tree until Files opens", () => {
    localStorage.setItem(
      "vibegrid.sidebarTabOrder",
      JSON.stringify(["files", "changes"]),
    );
    props = { ...props, tab: "changes", gitCwd: "/worktrees/first" };
    act(() => render());
    props = { ...props, gitCwd: "/worktrees/second" };
    act(() => render());
    expect(container.querySelector("[data-explorer-cwd]")).toBeNull();
  });

  it("retains the hidden tree and catches up when Files opens", () => {
    localStorage.setItem(
      "vibegrid.sidebarTabOrder",
      JSON.stringify(["files", "changes"]),
    );
    props = {
      ...props,
      tab: "files",
      gitCwd: "/worktrees/first",
      explorerRootLabel: "first-branch",
    };
    act(() => render());
    const first = container.querySelector<HTMLElement>("[data-explorer-cwd]")!;
    first.scrollTop = 73;
    props = {
      ...props,
      tab: "changes",
      gitCwd: "/worktrees/second",
      explorerRootLabel: "second-branch",
    };
    act(() => render());
    expect(container.querySelector("[data-explorer-cwd]")).toBe(first);
    expect(first.scrollTop).toBe(73);
    expect(first.dataset.explorerCwd).toBe("/worktrees/first");

    props = { ...props, tab: "files" };
    act(() => render());
    const second = container.querySelector<HTMLElement>("[data-explorer-cwd]")!;
    expect(second.dataset.explorerCwd).toBe("/worktrees/second");
    expect(second.textContent).toBe("second-branch");
    expect(second).not.toBe(first);
  });

  it("updates the visible explorer on a worktree switch", () => {
    localStorage.setItem(
      "vibegrid.sidebarTabOrder",
      JSON.stringify(["files", "changes"]),
    );
    props = { ...props, tab: "files", gitCwd: "/worktrees/first" };
    act(() => render());
    props = { ...props, gitCwd: "/worktrees/second" };
    act(() => render());
    expect(
      container.querySelector<HTMLElement>("[data-explorer-cwd]")!.dataset
        .explorerCwd,
    ).toBe("/worktrees/second");
  });
});

describe.each([false, true])("Mono rail selection (compact: %s)", (compact) => {
  it.each([
    ["PRs", "inboxActive", "onOpenInbox"],
    ["Automations", "automationsActive", "onOpenAutomations"],
    ...(compact
      ? ([
          ["Notes", "notesActive", "onOpenNotes"],
          ["Search", "searchActive", "onSearch"],
        ] as const)
      : []),
  ] as const)("selects only %s while it covers a Mono", async (label, active, open) => {
    const mono = createVibe();
    props = {
      ...props,
      projectRailOpen: !compact,
      compactProjectRail: compact,
      onSelectProject: vi.fn(),
      onOpenProject: vi.fn(),
      monoViewActive: true,
      monos: {
        activeId: mono.id,
        states: new Map(),
        onOpen: vi.fn(),
        onCreate: vi.fn(),
        onDelete: vi.fn(),
      },
      [open]: () => {
        props = { ...props, [active]: true };
        render();
      },
    };
    await act(async () => render());
    const monoSelected = () => compact
      ? container.querySelector('[aria-label^="Switch project"]')!
          .getAttribute("aria-label")!.includes("current mono")
      : !!container.querySelector('[data-mono-rail] [aria-current="true"]');
    expect(monoSelected()).toBe(true);

    await act(async () =>
      container.querySelector<HTMLButtonElement>(`button[aria-label^="${label}"]`)!.click(),
    );
    expect(container.querySelector(`button[aria-label^="${label}"]`)!.classList)
      .toContain("bg-selection");
    expect(monoSelected()).toBe(false);
    expect(container.querySelector('[data-mono-rail] [data-selected="true"]')).toBeNull();
    expect(props.monos?.activeId).toBe(mono.id);

    props = { ...props, [active]: false };
    await act(async () => render());
    expect(monoSelected()).toBe(true);
  });
});

describe("sidebar session multiselection", () => {
  it.each(["ctrlKey", "metaKey"] as const)(
    "resets the %s anchor after acting on another session's context menu",
    (modifier) => {
      props.sessions = [1, 2, 3, 4].map((n) => ({
        ...props.sessions[0],
        id: `session-${n}`,
        updatedAt: 100 - n,
      }));
      props.onPinSession = vi.fn();
      act(() => render());
      act(() =>
        container
          .querySelector('[data-session-card="session-3"]')!
          .dispatchEvent(
            new MouseEvent("click", {
              bubbles: true,
              [modifier]: true,
            }),
          ),
      );
      act(() =>
        container
          .querySelector('[data-session-card="session-2"]')!
          .dispatchEvent(
            new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
            }),
          ),
      );
      const pin = Array.from(
        document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
      ).find((item) => item.textContent === "Pin")!;
      act(() => pin.click());
      expect(props.onPinSession).toHaveBeenCalledWith("session-2", true);
      expect(
        container.querySelectorAll('[data-session-selected="true"]'),
      ).toHaveLength(0);

      act(() =>
        container
          .querySelector('[data-session-card="session-4"]')!
          .dispatchEvent(
            new MouseEvent("click", {
              bubbles: true,
              shiftKey: true,
            }),
          ),
      );
      expect(
        Array.from(
          container.querySelectorAll('[data-session-selected="true"]'),
          (el) => el.getAttribute("data-session-card"),
        ),
      ).toEqual(["session-1", "session-2", "session-3", "session-4"]);
      expect(props.onSelectSession).not.toHaveBeenCalled();
    },
  );

  it("exports a finished session from the context menu and blocks a busy one", () => {
    props.onExportSession = vi.fn();
    props.busySessionIds = new Set();
    act(() => render());

    const openMenu = () => {
      act(() =>
        card().dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
        ),
      );
      return Array.from(
        document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
      ).find((item) => item.textContent === "Export thread…")!;
    };

    const exportItem = openMenu();
    expect(exportItem.disabled).toBe(false);
    act(() => exportItem.click());
    expect(props.onExportSession).toHaveBeenCalledWith("session-1");

    props.busySessionIds = new Set(["session-1"]);
    act(() => render());
    expect(openMenu().disabled).toBe(true);
  });

  it("starts a range at the active session when pagination hides the anchor", () => {
    props.sessions = Array.from({ length: 80 }, (_, index) => ({
      ...props.sessions[0],
      id: `session-${index + 1}`,
      updatedAt: 100 - index,
    }));
    props.activeSessionId = "session-80";
    act(() => render());
    act(() =>
      container
        .querySelector<HTMLElement>('[data-session-card="session-40"]')!
        .click(),
    );

    props.activeSessionId = "session-1";
    act(() => render());
    expect(
      container.querySelector('[data-session-card="session-40"]'),
    ).toBeNull();
    expect(container.querySelectorAll("[data-session-card]")).toHaveLength(32);

    act(() =>
      container.querySelector('[data-session-card="session-3"]')!.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          shiftKey: true,
        }),
      ),
    );
    expect(
      Array.from(
        container.querySelectorAll('[data-session-selected="true"]'),
        (el) => el.getAttribute("data-session-card"),
      ),
    ).toEqual(["session-1", "session-2", "session-3"]);
    expect(props.onSelectSession).toHaveBeenCalledTimes(1);
    expect(props.onSelectSession).toHaveBeenCalledWith("session-40");
  });

  it.each(["ctrlKey", "metaKey"] as const)(
    "starts the next range at the active session after %s clears the last selection",
    (modifier) => {
      props.sessions = [1, 2, 3, 4].map((n) => ({
        ...props.sessions[0],
        id: `session-${n}`,
        updatedAt: 100 - n,
      }));
      act(() => render());
      const thirdCard = container.querySelector<HTMLElement>(
        '[data-session-card="session-3"]',
      )!;
      for (let click = 0; click < 2; click++) {
        act(() =>
          thirdCard.dispatchEvent(
            new MouseEvent("click", {
              bubbles: true,
              [modifier]: true,
            }),
          ),
        );
        expect(
          container.querySelectorAll('[data-session-selected="true"]'),
        ).toHaveLength(click === 0 ? 1 : 0);
      }
      act(() =>
        container
          .querySelector('[data-session-card="session-4"]')!
          .dispatchEvent(
            new MouseEvent("click", {
              bubbles: true,
              shiftKey: true,
            }),
          ),
      );
      expect(
        Array.from(
          container.querySelectorAll('[data-session-selected="true"]'),
          (el) => el.getAttribute("data-session-card"),
        ),
      ).toEqual(["session-1", "session-2", "session-3", "session-4"]);
      expect(props.onSelectSession).not.toHaveBeenCalled();
    },
  );

  it("clears the previous session focus when Ctrl-clicking another session", () => {
    props.sessions = [1, 2].map((n) => ({
      ...props.sessions[0],
      id: `session-${n}`,
      updatedAt: 100 - n,
    }));
    props.onDeleteSession = vi.fn();
    act(() => render());
    const firstTitle = card().querySelector<HTMLElement>(
      "[data-session-select]",
    )!;
    const secondTitle = container.querySelector<HTMLElement>(
      '[data-session-select="session-2"]',
    )!;
    act(() => firstTitle.focus());
    act(() => {
      secondTitle.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          ctrlKey: true,
        }),
      );
      secondTitle.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          ctrlKey: true,
        }),
      );
    });
    expect(card().getAttribute("data-session-selected")).toBeNull();
    expect(
      secondTitle
        .closest("[data-session-card]")!
        .getAttribute("data-session-selected"),
    ).toBe("true");
    expect(props.onSelectSession).not.toHaveBeenCalled();
    pressKey(document.activeElement as HTMLElement, "Delete");
    expect(props.onDeleteSession).not.toHaveBeenCalled();
    pressKey(document.activeElement as HTMLElement, "F2");
    expect(renameInput()).toBeNull();
    expect(document.activeElement).not.toBe(firstTitle);
    expect(document.activeElement).not.toBe(secondTitle);
  });

  it("keeps Shift-click selection free of title focus while preserving keyboard focus", () => {
    act(() => render());
    const title = card().querySelector<HTMLElement>("[data-session-select]")!;
    act(() => title.focus());
    expect(document.activeElement).toBe(title);
    const mouseDown = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
      shiftKey: true,
      button: 0,
    });
    act(() => title.dispatchEvent(mouseDown));
    expect(mouseDown.defaultPrevented).toBe(true);
    expect(document.activeElement).not.toBe(title);
    act(() =>
      title.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          shiftKey: true,
        }),
      ),
    );
    expect(card().getAttribute("data-session-selected")).toBe("true");
    expect(props.onSelectSession).not.toHaveBeenCalled();
    act(() => title.focus());
    expect(document.activeElement).toBe(title);
    pressKey(title, "Enter");
    expect(props.onSelectSession).toHaveBeenCalledWith("session-1");
  });

  it("selects the visible range from a plain click with Shift-click", () => {
    props.sessions = [1, 2, 3, 4].map((n) => ({
      ...props.sessions[0],
      id: `session-${n}`,
      updatedAt: 100 - n,
    }));
    act(() => render());
    act(() => card().click());
    act(() =>
      container
        .querySelector('[data-session-card="session-3"]')!
        .dispatchEvent(
          new MouseEvent("click", { bubbles: true, shiftKey: true }),
        ),
    );
    expect(
      Array.from(
        container.querySelectorAll('[data-session-selected="true"]'),
        (el) => el.getAttribute("data-session-card"),
      ),
    ).toEqual(["session-1", "session-2", "session-3"]);
    expect(props.onSelectSession).toHaveBeenCalledTimes(1);
  });

  it("creates a folder containing the Ctrl-clicked sessions without opening them", () => {
    props.sessions = [1, 2, 3].map((n) => ({
      ...props.sessions[0],
      id: `session-${n}`,
      updatedAt: 100 - n,
    }));
    act(() => render());
    for (const id of ["session-1", "session-3"]) {
      act(() =>
        container
          .querySelector(`[data-session-card="${id}"]`)!
          .dispatchEvent(
            new MouseEvent("click", { bubbles: true, ctrlKey: true }),
          ),
      );
    }
    expect(props.onSelectSession).not.toHaveBeenCalled();
    expect(
      container.querySelectorAll('[data-session-selected="true"]'),
    ).toHaveLength(2);
    act(() =>
      card().dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      ),
    );
    const newFolder = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ).find((item) => item.textContent === "New folder")!;
    act(() => newFolder.click());
    expect(loadSessionFolders(props.cwd)[0].sessionIds).toEqual([
      "session-1",
      "session-3",
    ]);
  });
});

describe("sidebar session IDs", () => {
  function openCopyIdMenu(sessionId: string) {
    act(() => {
      container
        .querySelector(`[data-session-card="${sessionId}"]`)!
        .dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
        );
    });
    const trigger = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ).find((item) => item.textContent === "Copy session ID")!;
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    act(() => trigger.click());
    return document.querySelector<HTMLElement>(
      '[role="menu"][aria-label="Copy session ID"]',
    )!;
  }

  it("copies either ID from the right-clicked session", async () => {
    props.sessions = [
      { ...props.sessions[0], providerSessionId: "harness-session-1" },
      {
        ...props.sessions[0],
        id: "session-2",
        providerSessionId: "harness-session-2",
        updatedAt: props.sessions[0].updatedAt - 1,
      },
    ];
    act(() => render());
    const harnessMenu = openCopyIdMenu("session-2");
    const copyHarnessId = Array.from(
      harnessMenu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ).find((item) => item.textContent === "Harness session ID")!;
    expect(copyHarnessId.disabled).toBe(false);
    await act(async () => copyHarnessId.click());
    expect(copyText).toHaveBeenNthCalledWith(1, "harness-session-2");

    const vibegridMenu = openCopyIdMenu("session-2");
    const copyVibeGridId = Array.from(
      vibegridMenu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ).find((item) => item.textContent === "VibeGrid session ID")!;
    expect(copyVibeGridId.disabled).toBe(false);
    await act(async () => copyVibeGridId.click());
    expect(copyText).toHaveBeenNthCalledWith(2, "session-2");
  });

  it("keeps the VibeGrid ID available before the harness supplies an ID", async () => {
    act(() => render());
    const copyMenu = openCopyIdMenu("session-1");
    const copyHarnessId = Array.from(
      copyMenu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ).find((item) => item.textContent === "Harness session ID")!;
    const copyVibeGridId = Array.from(
      copyMenu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ).find((item) => item.textContent === "VibeGrid session ID")!;
    expect(copyHarnessId.disabled).toBe(true);
    expect(copyVibeGridId.disabled).toBe(false);
    await act(async () => copyVibeGridId.click());
    expect(copyText).toHaveBeenCalledExactlyOnceWith("session-1");
  });
});

describe("sidebar session rename", () => {
  it.each(["idle", "working", "needs approval"])(
    "renames from the menu and restores navigation (status=%s)",
    (status) => {
      if (status === "idle") props.busySessionIds = new Set();
      if (status === "needs approval") {
        props.approvalSessionIds = new Set(["session-1"]);
      }
      act(() => render());
      const input = startRename();

      expect(input.disabled).toBe(false);
      expect(document.activeElement === input).toBe(true);
      expect(input.selectionStart).toBe(0);
      expect(input.selectionEnd).toBe(input.value.length);
      typeTitle(input, "  Renamed conversation  ");
      expect(pressKey(input, "Enter").defaultPrevented).toBe(true);

      expect(props.onRenameSession).toHaveBeenCalledExactlyOnceWith(
        "session-1",
        "Renamed conversation",
      );
      expect(renameInput()).toBeNull();
      expect(card().textContent).toContain("Renamed conversation");
      act(() => card().click());
      expect(props.onSelectSession).toHaveBeenCalledWith("session-1");
    },
  );

  it("allows F2 to rename a working conversation", () => {
    act(() => render());
    pressKey(card().querySelector("[data-session-select]")!, "F2");
    const input = renameInput();
    expect(input.disabled).toBe(false);
    expect(document.activeElement === input).toBe(true);
    typeTitle(input, "Keyboard rename");
    pressKey(input, "Enter");
    expect(props.onRenameSession).toHaveBeenCalledExactlyOnceWith(
      "session-1",
      "Keyboard rename",
    );
  });

  it("prefetches after a deliberate hover and immediately on press", () => {
    vi.useFakeTimers();
    props.onPrefetchSession = vi.fn();
    act(() => render());

    act(() => {
      card().dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
      vi.advanceTimersByTime(119);
    });
    expect(props.onPrefetchSession).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(1));
    expect(props.onPrefetchSession).toHaveBeenCalledExactlyOnceWith(
      "session-1",
    );

    act(() => {
      card().dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
      card().dispatchEvent(new MouseEvent("pointerout", { bubbles: true }));
      vi.advanceTimersByTime(120);
    });
    expect(props.onPrefetchSession).toHaveBeenCalledTimes(1);

    act(() => {
      card().dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, button: 0 }),
      );
    });
    expect(props.onPrefetchSession).toHaveBeenCalledTimes(2);
  });

  it("cancels with Escape while the agent is working", () => {
    act(() => render());
    const input = startRename();
    expect(document.activeElement === input).toBe(true);
    typeTitle(input, "Discard this name");
    expect(pressKey(input, "Escape").defaultPrevented).toBe(true);
    expect(props.onRenameSession).not.toHaveBeenCalled();
    expect(renameInput()).toBeNull();
    expect(card().textContent).toContain("Original conversation");
  });

  it("commits once on blur while the agent is working", () => {
    act(() => render());
    const input = startRename();
    expect(document.activeElement === input).toBe(true);
    typeTitle(input, "  Saved on blur  ");
    act(() => input.blur());
    expect(props.onRenameSession).toHaveBeenCalledExactlyOnceWith(
      "session-1",
      "Saved on blur",
    );
    expect(renameInput()).toBeNull();
  });

  it("cancels an empty name without trapping the conversation in the editor", () => {
    act(() => render());
    const input = startRename();
    expect(document.activeElement === input).toBe(true);
    typeTitle(input, "   ");
    pressKey(input, "Enter");
    expect(props.onRenameSession).not.toHaveBeenCalled();
    expect(renameInput()).toBeNull();
    expect(card().textContent).toContain("Original conversation");
  });

  it("keeps an in-progress rename editable when a turn starts", () => {
    props.busySessionIds = new Set();
    act(() => render());
    const input = startRename();
    typeTitle(input, "My draft title");

    props = { ...props, busySessionIds: new Set(["session-1"]) };
    act(() => render());
    expect(renameInput()).toBe(input);
    expect(input.disabled).toBe(false);
    expect(document.activeElement === input).toBe(true);
    expect(input.value).toBe("My draft title");
    pressKey(input, "Enter");
    expect(props.onRenameSession).toHaveBeenCalledExactlyOnceWith(
      "session-1",
      "My draft title",
    );
  });
});

describe("sidebar project picker", () => {
  it("focuses the project search input when opened", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    props.onSelectProject = vi.fn();
    props.projectRailOpen = false;
    props.compactProjectRail = true;
    await act(async () => render());

    const trigger = container.querySelector<HTMLButtonElement>(
      '[aria-label^="Switch project"]',
    )!;
    act(() => trigger.click());

    const input = projectSearchInput();
    expect(input).not.toBeNull();
    expect(document.activeElement).toBe(input);

    act(() => input!.blur());
    expect(document.activeElement).not.toBe(input);
    expect(frames).toHaveLength(1);
    act(() => frames.forEach((frame) => frame(0)));
    expect(document.activeElement).toBe(input);
  });
});

describe("sidebar reorder affordances", () => {
  it("keeps the default cursor on reorderable tabs and folders", () => {
    localStorage.setItem(
      "vibegrid.sidebarTabOrder",
      JSON.stringify(["files", "changes"]),
    );
    props.sessions = [
      props.sessions[0],
      {
        ...props.sessions[0],
        id: "session-2",
        title: formatSessionTitle("codex", "Second conversation"),
      },
    ];
    localStorage.setItem(
      "vibegrid.sessionFolders",
      JSON.stringify({
        "/workspace/project": [
          {
            id: "folder-1",
            name: "Folder one",
            sessionIds: ["session-1"],
            collapsed: false,
          },
          {
            id: "folder-2",
            name: "Folder two",
            sessionIds: ["session-2"],
            collapsed: false,
          },
        ],
      }),
    );

    act(() => render());

    const tabs = container.querySelectorAll<HTMLElement>('[role="tab"]');
    expect(tabs).toHaveLength(2);
    expect(
      Array.from(tabs).map((tab) => tab.textContent?.trim()),
    ).toEqual(["Explorer", "Changes"]);
    for (const tab of tabs) {
      expect(tab.className).not.toContain("cursor-grab");
      expect(tab.parentElement?.className).not.toContain("cursor-grab");
    }
    for (const name of ["Folder one", "Folder two"]) {
      expect(
        container.querySelector<HTMLButtonElement>(`button[title="${name}"]`)!
          .className,
      ).not.toContain("cursor-grab");
    }
  });
});

describe("sidebar new session rows", () => {
  it("grows in only for a session that arrives after the list has rendered", () => {
    const animate = vi
      .spyOn(HTMLElement.prototype, "animate")
      .mockImplementation(() => ({ cancel: vi.fn() }) as unknown as Animation);
    const animated = (property: string) =>
      animate.mock.calls.flatMap(([keyframes], index) =>
        property in (keyframes as Keyframe[])[0]
          ? [animate.mock.contexts[index] as HTMLElement]
          : [],
      );
    const render = () =>
      root.render(createElement(StrictMode, null, createElement(Sidebar, props)));
    act(() => render());
    expect(animate).not.toHaveBeenCalled();

    props = {
      ...props,
      sessions: [
        {
          ...props.sessions[0],
          id: "session-2",
          createdAt: Date.now(),
          updatedAt: props.sessions[0].updatedAt + 1,
        },
        ...props.sessions,
      ],
    };
    act(() => render());
    expect(animated("opacity")).toHaveLength(1);
    expect(
      animated("opacity")[0].closest("li")?.querySelector(
        '[data-session-card="session-2"]',
      ),
    ).not.toBeNull();
    expect(animated("transform")).toHaveLength(1);
    expect(
      animated("transform")[0].querySelector('[data-session-card="session-1"]'),
    ).not.toBeNull();
    const calls = animate.mock.calls.length;

    props = {
      ...props,
      sessions: [
        { ...props.sessions[0], id: "session-old", createdAt: 1 },
        ...props.sessions,
      ],
    };
    act(() => render());
    expect(animate).toHaveBeenCalledTimes(calls);

    props = { ...props, sessions: [...props.sessions].reverse() };
    act(() => render());
    expect(animate).toHaveBeenCalledTimes(calls);
  });
});

describe("sidebar pinned sessions", () => {
  it("renders them as a collapsible folder-style group without a divider", () => {
    props.sessions = [
      { ...props.sessions[0], pinned: true },
      {
        ...props.sessions[0],
        id: "session-2",
        title: formatSessionTitle("codex", "Unpinned conversation"),
        updatedAt: props.sessions[0].updatedAt - 1,
      },
    ];
    act(() => render());

    const group = container.querySelector<HTMLElement>(
      "[data-pinned-sessions]",
    )!;
    const toggle = group.querySelector<HTMLButtonElement>(
      'button[title="Pinned"]',
    )!;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(
      group.querySelector('[data-session-card="session-1"]'),
    ).not.toBeNull();
    expect(container.querySelector("li[aria-hidden]")).toBeNull();

    act(() => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(group.querySelector('[data-session-card="session-1"]')).toBeNull();
    expect(
      JSON.parse(
        localStorage.getItem("vibegrid.pinnedSessionsCollapsed") ?? "{}",
      ),
    ).toEqual({ "/workspace/project": true });
  });
});

describe("sidebar orchestration card", () => {
  it.each([false, true])(
    "keeps agents inside a distinct lead card (pinned=%s)",
    (pinned) => {
      props.onArchiveSession = vi.fn();
      props.linkedSessionUpdateIds = new Set(["session-1"]);
      const lead = {
        ...props.sessions[0],
        model: "codex:gpt-5.6-sol",
        pinned,
        linkedWorkItem: {
          kind: "pr" as const,
          repo: "acme/app",
          number: 42,
          url: "https://github.com/acme/app/pull/42",
        },
        orchestration: {
          status: "active" as const,
          live: true,
          tasks: [
            {
              sessionId: "worker-a",
              title: "Build settings",
              harness: "codex" as const,
              model: "codex:worker-a",
              status: "running" as const,
            },
            {
              sessionId: "worker-b",
              title: "Review changes",
              harness: "claude" as const,
              model: "claude:worker-b",
              status: "running" as const,
              needsInput: true,
            },
            {
              sessionId: "worker-c",
              title: "Check types",
              harness: "codex" as const,
              model: "codex:worker-c",
              status: "completed" as const,
            },
          ],
        },
      };
      props.sessions = [
        lead,
        { ...props.sessions[0], id: "unrelated" },
        {
          ...props.sessions[0],
          id: "worker-a",
          orchestrationLeadId: lead.id,
        },
      ];
      act(() => render());
      expect(container.querySelectorAll("[data-session-card]")).toHaveLength(2);
      expect(card().dataset.orchestrationCard).toBe("true");
      expect(card().className).toContain("bg-selection");
      expect(card().textContent).not.toContain("Orchestrator");
      const modeBadge = card().querySelector<HTMLElement>(
        '[data-session-mode="orchestrator"]',
      )!;
      expect(modeBadge).not.toBeNull();
      expect(modeBadge.getAttribute("aria-label")).toBe(
        "Orchestrator, 3 agents",
      );
      expect(modeBadge.classList.contains("size-4")).toBe(true);
      expect(modeBadge.querySelector("svg")?.classList.contains("size-3")).toBe(
        true,
      );
      expect(card().querySelector("[data-orchestration-icon]")).toBeNull();
      expect(container.textContent).toContain("Build settings");
      expect(container.textContent).toContain("Needs input");
      expect(
        card().querySelector('[aria-label="Linked work item updated"]'),
      ).not.toBeNull();
      const archive = card().querySelector<HTMLButtonElement>(
        '[aria-label^="Archive "]',
      )!;
      const pullRequest = card().querySelector('[aria-label="Open PR #42"]');
      expect(card().querySelectorAll('[aria-label^="Archive "]')).toHaveLength(
        1,
      );
      expect(
        card().querySelector("[data-session-select]")?.contains(pullRequest),
      ).toBe(true);
      expect(
        card().querySelector("[data-session-select]")?.contains(modeBadge),
      ).toBe(true);
      expect(
        modeBadge.compareDocumentPosition(archive) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      act(() => archive.click());
      expect(props.onArchiveSession).toHaveBeenCalledExactlyOnceWith(
        lead.id,
        true,
      );
      expect(props.onSelectSession).not.toHaveBeenCalled();
      expect(
        container
          .querySelector('[data-orchestration-agent="worker-a"] button')
          ?.getAttribute("title"),
      ).toContain("codex:worker-a");
      expect(
        container.querySelectorAll("[data-orchestration-agent]"),
      ).toHaveLength(3);
      const normal = container.querySelector<HTMLElement>(
        '[data-session-card="unrelated"]',
      )!;
      expect(normal.hasAttribute("data-orchestration-card")).toBe(false);
      expect(normal.querySelector("[data-orchestration-agent]")).toBeNull();
      const agentRow = container.querySelector<HTMLButtonElement>(
        '[data-orchestration-agent="worker-a"] button',
      )!;
      expect(card().hasAttribute("role")).toBe(false);
      for (const action of container.querySelectorAll(
        "[data-orchestration-agent] button",
      )) {
        expect(action.closest("[data-session-select]")).toBeNull();
      }
      const selection = card().querySelector<HTMLElement>(
        "[data-session-select]",
      )!;
      act(() => selection.focus());
      expect(document.activeElement).toBe(selection);
      expect(pressKey(selection, "Enter").defaultPrevented).toBe(true);
      expect(props.onSelectSession).toHaveBeenCalledWith(lead.id);
      vi.mocked(props.onSelectSession).mockClear();
      expect(pressKey(agentRow, "Enter").defaultPrevented).toBe(false);
      expect(props.onSelectSession).not.toHaveBeenCalled();
      const wasOpen = agentRow.getAttribute("aria-expanded");
      act(() => agentRow.click());
      expect(props.onSelectSession).not.toHaveBeenCalled();
      expect(
        container
          .querySelector('[data-orchestration-agent="worker-a"] button')
          ?.getAttribute("aria-expanded"),
      ).not.toBe(wasOpen);
      expect(
        container
          .querySelector('[data-orchestration-agent="worker-b"] button')
          ?.getAttribute("aria-expanded"),
      ).toBe("true");
      props.approvalSessionIds = new Set([lead.id]);
      act(() => render());
      expect(card().className).toContain("border-dashed");
      expect(container.textContent).toContain("Needs input");
    },
  );

  it("matches an ordinary card at rest and expands when opened or working", () => {
    props.sessions = [
      {
        ...props.sessions[0],
        orchestration: {
          status: "active",
          tasks: [
            {
              sessionId: "worker",
              title: "Review changes",
              harness: "codex",
              model: "codex:test",
              status: "completed",
            },
          ],
        },
      },
    ];
    props.activeSessionId = "another-session";
    props.busySessionIds = new Set();
    act(() => render());

    expect(card().classList.contains("rail-row")).toBe(true);
    expect(card().classList.contains("bg-content/5")).toBe(false);
    expect(
      card().querySelector('[data-session-mode="orchestrator"]'),
    ).not.toBeNull();
    expect(container.querySelector("[data-orchestration-agent]")).toBeNull();

    props.activeSessionId = "session-1";
    act(() => render());
    expect(card().classList.contains("rail-row")).toBe(true);
    expect(
      container.querySelector('[data-orchestration-agent="worker"]'),
    ).not.toBeNull();
    expect(card().querySelector("[data-orchestration-agent]")).toBeNull();

    props.activeSessionId = "another-session";
    props.busySessionIds = new Set(["session-1"]);
    act(() => render());
    expect(card().classList.contains("rail-row")).toBe(true);
    expect(
      container.querySelector('[data-orchestration-agent="worker"]'),
    ).not.toBeNull();
  });

  it("lists each subagent's state on the rail under an active lead", () => {
    props.busySessionIds = new Set();
    props.sessions[0].orchestration = {
      status: "active",
      live: true,
      tasks: [
        {
          sessionId: "worker-a",
          title: "Review changes",
          harness: "codex",
          model: "codex:test",
          status: "running",
        },
        {
          sessionId: "worker-b",
          title: "Check types",
          harness: "claude",
          model: "claude:test",
          status: "completed",
        },
      ],
    };
    act(() => render());

    expect(
      container.querySelectorAll("[data-orchestration-agent]"),
    ).toHaveLength(2);
    expect(container.textContent).toContain("Review changes");
    expect(
      container.querySelector(
        '[data-orchestration-agent="worker-a"] .text-state-working',
      ),
    ).not.toBeNull();
    expect(container.textContent).toContain("Check types");
    expect(container.textContent).toContain("Done");
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(card().querySelector("[data-orchestration-icon]")).toBeNull();
  });

  it("renders saved worker details without claiming the workers are running", () => {
    props.busySessionIds = new Set();
    props.sessions[0].orchestration = {
      status: "active",
      tasks: [
        {
          sessionId: "worker",
          title: "Saved task",
          harness: "codex",
          model: "codex:test",
          status: "running",
        },
      ],
    };
    act(() => render());
    expect(container.textContent).toContain("Saved task");
    expect(container.textContent).toContain("Saved");
    expect(container.textContent).not.toContain("Working");
    expect(card().querySelector(".motion-safe\\:animate-pulse")).toBeNull();
  });
});

describe("sidebar automation card", () => {
  it("shows a bolt on sessions started by an automation", () => {
    props.busySessionIds = new Set();
    props.sessions[0].automationId = "automation-1";
    act(() => render());
    const icon = card().querySelector("[data-automation-icon]");
    expect(icon).not.toBeNull();
    expect(icon?.tagName).toBe("SPAN");
    expect(icon?.getAttribute("aria-label")).toBe("Started by an automation");
    expect(card().querySelector("[data-orchestration-icon]")).toBeNull();
    expect(card().querySelector("[data-session-select] [data-automation-icon]")).toBe(
      icon,
    );
  });
});

describe("sidebar linked work item updates", () => {
  it("opens a linked item beside the session that owns it", () => {
    props.busySessionIds = new Set();
    props.onOpenInboxItem = vi.fn();
    const linkedWorkItem = {
      kind: "pr" as const,
      repo: "acme/app",
      number: 42,
      url: "https://github.com/acme/app/pull/42",
    };
    props.sessions = [{ ...props.sessions[0], linkedWorkItem }];
    act(() => render());

    const pullRequest = card().querySelector<HTMLButtonElement>(
      '[aria-label="Open PR #42"]',
    )!;
    expect(pullRequest.title).toContain("beside this session");
    act(() => pullRequest.click());
    expect(props.onOpenInboxItem).toHaveBeenCalledExactlyOnceWith(
      linkedWorkItem,
      "session-1",
    );
    expect(props.onSelectSession).not.toHaveBeenCalled();
  });

  it("keeps the linked issue or PR as one inline badge on the dense row", () => {
    props.busySessionIds = new Set();
    props.onArchiveSession = vi.fn();
    props.sessions = [
      {
        ...props.sessions[0],
        branch: "feature/session-card",
        repo: "acme/app",
        linkedWorkItem: {
          kind: "pr",
          repo: "acme/app",
          number: 42,
          url: "https://github.com/acme/app/pull/42",
        },
      },
    ];
    act(() => render());

    const archive = card().querySelector('[aria-label^="Archive "]');
    const pullRequest = card().querySelector('[aria-label="Open PR #42"]');
    expect(pullRequest).not.toBeNull();
    expect(archive).not.toBeNull();
    expect(card().querySelectorAll('img[alt=""]')).toHaveLength(1);
    expect(card().textContent).not.toContain("feature/session-card");
    const controls = Array.from(card().querySelectorAll("button"));
    expect(controls.indexOf(pullRequest as HTMLButtonElement)).toBeLessThan(
      controls.indexOf(archive as HTMLButtonElement),
    );
  });

  it("renders an unread dot without changing session order", () => {
    props.busySessionIds = new Set();
    props.activeSessionId = undefined;
    props.sessions = [
      {
        ...props.sessions[0],
        id: "session-2",
        title: formatSessionTitle("codex", "Newer conversation"),
        updatedAt: 200,
      },
      {
        ...props.sessions[0],
        id: "session-1",
        title: formatSessionTitle("codex", "Updated PR conversation"),
        updatedAt: 100,
        linkedWorkItem: {
          kind: "pr",
          repo: "acme/app",
          number: 42,
          url: "https://github.com/acme/app/pull/42",
        },
      },
    ];
    props.linkedSessionUpdateIds = new Set(["session-1"]);
    act(() => render());

    expect(
      Array.from(
        container.querySelectorAll<HTMLElement>("[data-session-card]"),
      ).map((row) => row.dataset.sessionCard),
    ).toEqual(["session-2", "session-1"]);
    expect(
      card().querySelector('[aria-label="Linked work item updated"]'),
    ).not.toBeNull();
  });
});

describe("sidebar session GitHub links", () => {
  function openLinkDialog() {
    act(() =>
      card().dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      ),
    );
    const link = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ).find((item) => item.textContent === "Link GitHub issue or PR…")!;
    expect(link).toBeDefined();
    act(() => link.click());
    return document.querySelector<HTMLInputElement>(
      'input[aria-label="GitHub issue or pull request URL"]',
    )!;
  }

  it("manually links a session from its context menu", () => {
    props.onSetSessionLinkedWorkItem = vi.fn();
    act(() => render());
    const input = openLinkDialog();
    typeTitle(
      input,
      "https://github.com/acme/widgets/issues/27?notification=1",
    );
    const submit = Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent === "Link",
    )!;
    act(() => submit.click());

    expect(props.onSetSessionLinkedWorkItem).toHaveBeenCalledWith("session-1", {
      kind: "issue",
      repo: "acme/widgets",
      number: 27,
      url: "https://github.com/acme/widgets/issues/27",
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("keeps the dialog open when the URL is not a GitHub work item", () => {
    props.onSetSessionLinkedWorkItem = vi.fn();
    act(() => render());
    const input = openLinkDialog();
    typeTitle(input, "https://example.com/issues/27");
    const submit = Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent === "Link",
    )!;
    act(() => submit.click());

    expect(props.onSetSessionLinkedWorkItem).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "valid GitHub issue or pull request URL",
    );
  });

  it("edits or removes an existing link", () => {
    props.sessions[0] = {
      ...props.sessions[0],
      linkedWorkItem: {
        kind: "pr",
        repo: "acme/widgets",
        number: 42,
        url: "https://github.com/acme/widgets/pull/42",
      },
    };
    props.onSetSessionLinkedWorkItem = vi.fn();
    act(() => render());
    act(() =>
      card().dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      ),
    );
    const edit = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ).find((item) => item.textContent === "Edit GitHub issue or PR link…")!;
    act(() => edit.click());

    expect(
      document.querySelector<HTMLInputElement>(
        'input[aria-label="GitHub issue or pull request URL"]',
      )?.value,
    ).toBe("https://github.com/acme/widgets/pull/42");
    const remove = Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent === "Remove link",
    )!;
    act(() => remove.click());
    expect(props.onSetSessionLinkedWorkItem).toHaveBeenCalledWith(
      "session-1",
      undefined,
    );
  });
});

describe("sidebar session reminders", () => {
  function openReminderMenu() {
    act(() =>
      card().dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      ),
    );
    const trigger = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ).find((item) => item.textContent === "Remind me")!;
    act(() =>
      trigger.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })),
    );
    return document.querySelector<HTMLElement>(
      '[role="menu"][aria-label="Remind me"]',
    )!;
  }

  it("schedules the selected session from the hover submenu", () => {
    props.onSetReminders = vi.fn();
    act(() => render());
    const submenu = openReminderMenu();
    const preset = Array.from(
      submenu.querySelectorAll<HTMLButtonElement>("button"),
    ).find((item) => item.textContent?.startsWith("In 2 hours"))!;
    const before = Date.now();
    act(() => preset.click());
    const [ids, dueAt] = vi.mocked(props.onSetReminders).mock.calls[0];
    expect(ids).toEqual(["session-1"]);
    expect(dueAt).toBeGreaterThanOrEqual(before + 2 * 60 * 60 * 1000);
    expect(dueAt).toBeLessThanOrEqual(Date.now() + 2 * 60 * 60 * 1000);
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("groups reminders first without a card clock and offers cancellation first", () => {
    props.onSetReminders = vi.fn();
    props.onCancelReminders = vi.fn();
    props.reminders = [
      {
        sessionId: "session-1",
        dueAt: Date.now() + 3600_000,
        firedAt: null,
        title: "Original conversation",
        harness: "codex",
        cwd: props.cwd,
      },
    ];
    props.sessions = [
      { ...props.sessions[0], pinned: true },
      { ...props.sessions[0], id: "session-2", pinned: true },
    ];
    act(() => render());
    const group = container.querySelector<HTMLElement>(
      "[data-reminder-sessions]",
    )!;
    expect(group.parentElement!.firstElementChild).toBe(group);
    expect(group.querySelector('[data-session-card="session-1"]')).toBe(card());
    expect(
      container.querySelectorAll('[data-session-card="session-1"]'),
    ).toHaveLength(1);
    expect(group.hasAttribute("data-session-folder")).toBe(false);
    expect(
      group.querySelector('button[title="Reminders"]')!.className,
    ).not.toContain("cursor-grab");
    expect(card().querySelector('[aria-label^="Reminder:"]')).toBeNull();
    expect(card().dataset.reminderDue).toBeUndefined();
    act(() =>
      card().dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      ),
    );
    const cancel = document.querySelector<HTMLButtonElement>(
      '[aria-label="Session actions"] [role="menuitem"]',
    )!;
    expect(cancel.textContent).toBe(
      `Cancel reminder${formatReminderTime(props.reminders[0].dueAt)}`,
    );
    act(() => cancel.click());
    expect(props.onCancelReminders).toHaveBeenCalledExactlyOnceWith([
      "session-1",
    ]);
    expect(props.onSetReminders).not.toHaveBeenCalled();
    props.reminders = [];
    act(() => render());
    expect(container.querySelector("[data-reminder-sessions]")).toBeNull();
    expect(
      container.querySelector(
        '[data-pinned-sessions] [data-session-card="session-1"]',
      ),
    ).toBe(card());
  });

  it("returns a due reminder to its pinned slot with an outline until opened", () => {
    props.reminders = [
      {
        sessionId: "session-1",
        dueAt: Date.now() - 1_000,
        firedAt: Date.now() - 500,
        title: "Original conversation",
        harness: "codex",
        cwd: props.cwd,
      },
    ];
    props.sessions = [
      { ...props.sessions[0], pinned: true },
      { ...props.sessions[0], id: "session-2", pinned: true },
    ];
    act(() => render());
    expect(container.querySelector("[data-reminder-sessions]")).toBeNull();
    const row = container.querySelector<HTMLElement>(
      '[data-session-card="session-1"]',
    )!;
    expect(row.closest("[data-pinned-sessions]")).not.toBeNull();
    expect(row.dataset.reminderDue).toBe("true");
    expect(row.className).toContain("ring-inset");
    expect(
      container.querySelector<HTMLElement>('[data-session-card="session-2"]')!
        .dataset.reminderDue,
    ).toBeUndefined();
  });

  it("schedules the selected session at a custom time from the picker", () => {
    props.onSetReminders = vi.fn();
    act(() => render());
    const submenu = openReminderMenu();
    const custom = Array.from(
      submenu.querySelectorAll<HTMLButtonElement>("button"),
    ).find((item) => item.textContent === "Pick a date and time…")!;
    act(() => custom.click());
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    const submit = Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent === "Set reminder",
    )!;
    act(() => submit.click());
    const [ids, dueAt] = vi.mocked(props.onSetReminders).mock.calls[0];
    expect(ids).toEqual(["session-1"]);
    expect(dueAt).toBeGreaterThan(Date.now());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe("collapsed rail Inbox actions", () => {
  it("restores the hidden rail layout when compact mode is disabled", async () => {
    props.projectRailOpen = false;
    props.compactProjectRail = true;
    props.compactProjectRail = false;
    props.onSelectProject = vi.fn();
    props.onOpenProject = vi.fn();
    props.onNew = vi.fn();
    props.onSearch = vi.fn();
    props.onOpenInbox = vi.fn();
    props.onOpenNotes = vi.fn();
    props.onOpenAutomations = vi.fn();
    props.onOpenSettings = vi.fn();
    props.onToggleProjectRail = vi.fn();
    await act(async () => render());

    const sidebar = container.querySelector("aside")!;
    expect(container.querySelector("[data-compact-project-rail]")).toBeNull();
    expect(
      sidebar.querySelector('button[aria-label^="Toggle Projects"]'),
    ).not.toBeNull();
    expect(
      sidebar.querySelector('button[aria-label^="Search"]'),
    ).not.toBeNull();
    expect(
      sidebar.querySelector('button[aria-label^="Settings"]'),
    ).not.toBeNull();
  });

  it("yields its local header to the full-width title bar", async () => {
    props.projectRailOpen = false;
    props.compactProjectRail = true;
    props.titleBarAbove = true;
    props.onSelectProject = vi.fn();
    props.onOpenProject = vi.fn();
    props.onGoBack = vi.fn();
    await act(async () => render());

    const rail = container.querySelector<HTMLElement>(
      "[data-compact-project-rail]",
    )!;
    expect(
      rail.querySelector("[data-compact-rail-divider]")?.className,
    ).toContain("top-0");
    expect(
      rail.querySelector("[data-compact-rail-divider]")?.className,
    ).not.toContain("top-10");
    expect(container.textContent).not.toContain("Development");
    expect(container.querySelector('button[aria-label^="Back"]')).toBeNull();
  });

  it("keeps project shortcuts in a compact vertical rail", async () => {
    localStorage.setItem(
      "vibegrid.sidebarTabOrder",
      JSON.stringify(["files", "changes"]),
    );
    props.projectRailOpen = false;
    props.compactProjectRail = true;
    props.onSelectProject = vi.fn();
    props.onOpenProject = vi.fn();
    props.onNew = vi.fn();
    props.onSearch = vi.fn();
    props.onOpenInbox = vi.fn();
    props.onOpenNotes = vi.fn();
    props.onOpenAutomations = vi.fn();
    props.onOpenHubs = vi.fn();
    props.onOpenSettings = vi.fn();
    props.onToggleProjectRail = vi.fn();
    await act(async () => render());

    const rail = container.querySelector<HTMLElement>(
      "[data-compact-project-rail]",
    )!;
    expect(rail).not.toBeNull();
    expect(rail.className).toContain("w-12");
    expect(rail.className).not.toContain("border-r");
    expect(
      rail.querySelector("[data-compact-rail-divider]")?.className,
    ).toContain("top-9");
    expect(
      rail.querySelectorAll('[class*="border-b"], [class*="border-t"]'),
    ).toHaveLength(1);
    expect(rail.firstElementChild?.className).toContain("border-b");
    expect(
      rail.querySelector("[data-compact-rail-actions]")?.className,
    ).toContain("gap-1.5");
    expect(
      Array.from(rail.querySelectorAll("button"), (button) =>
        button.getAttribute("aria-label")?.replace(/ \(.+\)$/, ""),
      ),
    ).toEqual([
      "New session",
      "Expand projects",
      "Switch project, current project project",
      "Explorer",
      "Changes",
      "Cockpit",
      "Search",
      "PRs",
      "Notes",
      "Automations",
      "Settings",
    ]);
    act(() => rail.querySelector<HTMLButtonElement>('button[aria-label="Cockpit"]')!.click());
    expect(props.onOpenHubs).toHaveBeenCalledOnce();
    const workspaceTabs = rail.querySelector<HTMLElement>(
      '[role="tablist"][aria-label="Workspace"]',
    )!;
    expect(workspaceTabs).not.toBeNull();
    expect(
      Array.from(workspaceTabs.querySelectorAll('[role="tab"]'), (button) =>
        button.getAttribute("aria-label"),
      ),
    ).toEqual(["Explorer", "Changes"]);
    const explorerTab = workspaceTabs.querySelector<HTMLButtonElement>(
      '[aria-label="Explorer"]',
    )!;
    expect(explorerTab.getAttribute("aria-selected")).toBe("true");
    expect(explorerTab.querySelector("span")).toBeNull();
    expect(
      container.querySelectorAll('[role="tablist"][aria-label="Workspace"]'),
    ).toHaveLength(1);
    act(() =>
      workspaceTabs
        .querySelector<HTMLButtonElement>('[aria-label="Changes"]')!
        .click(),
    );
    expect(props.onTabChange).toHaveBeenCalledWith("changes");
    expect(
      container.querySelector('button[aria-label="PRs"]')?.closest("nav"),
    ).toBe(rail);
    const projectPicker = rail.querySelector<HTMLButtonElement>(
      'button[aria-label^="Switch project"]',
    )!;
    expect(projectPicker.className).toContain("size-8");
    expect(
      Array.from(rail.querySelectorAll("button")).every((button) =>
        button.className.includes("size-8"),
      ),
    ).toBe(true);
    expect(
      Array.from(rail.querySelectorAll("button")).every(
        (button) => !button.className.includes("transition"),
      ),
    ).toBe(true);
    expect(
      projectPicker.querySelectorAll("span.rounded-full"),
    ).toHaveLength(1);
    expect(projectPicker.querySelectorAll("span")).toHaveLength(1);
    expect(
      container.querySelectorAll('button[aria-label^="Switch project"]'),
    ).toHaveLength(1);

    act(() => projectPicker.click());
    expect(projectSearchInput()).not.toBeNull();

    act(() =>
      rail
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Expand projects"]',
        )!
        .click(),
    );
    expect(props.onToggleProjectRail).toHaveBeenCalledOnce();
  });

  it("slides the collapsed sidebar open until dismissed from the compact tabs", async () => {
    localStorage.setItem(
      "vibegrid.sidebarTabOrder",
      JSON.stringify(["files", "changes"]),
    );
    // EXTERNAL(happy-dom): happy-dom Web Animations (HTMLElement.prototype.animate) do not
    // progress or finish automatically, requiring manual animation control in tests.
    const animations: { keyframes: Keyframe[]; animation: Animation }[] = [];
    vi.spyOn(HTMLElement.prototype, "animate").mockImplementation(
      (keyframes) => {
        const animation = {
          cancel: vi.fn(),
          onfinish: null,
        } as unknown as Animation;
        animations.push({ keyframes: keyframes as Keyframe[], animation });
        return animation;
      },
    );
    const finish = () =>
      act(() => {
        const { animation } = animations.at(-1)!;
        animation.onfinish?.call(animation, new Event("finish") as never);
      });
    props.open = false;
    props.projectRailOpen = false;
    props.compactProjectRail = true;
    props.onSelectProject = vi.fn();
    props.onOpenProject = vi.fn();
    props.onTabChange = vi.fn((tab) => {
      props = { ...props, tab };
      render();
    });
    await act(async () => render());

    const drawer = () =>
      container.querySelector<HTMLElement>("[data-sidebar-drawer]");
    const compactTab = (label: string) =>
      container.querySelector<HTMLButtonElement>(
        `[data-compact-project-rail] [role="tab"][aria-label="${label}"]`,
      )!;
    const expectDrawerDismissed = () => {
      expect(drawer()?.dataset.sidebarDrawer).toBe("closing");
      expect(drawer()?.inert).toBe(true);
      expect(animations.at(-1)!.keyframes.at(-1)).toEqual({ width: "0px" });
      finish();
      expect(drawer()).toBeNull();
    };
    expect(drawer()).toBeNull();
    expect(compactTab("Explorer").getAttribute("aria-selected")).toBe("false");

    act(() => compactTab("Explorer").click());
    expect(props.onTabChange).toHaveBeenLastCalledWith("files");
    expect(drawer()?.dataset.sidebarDrawer).toBe("open");
    expect(drawer()?.className).not.toContain("absolute");
    expect(drawer()?.querySelector("aside")?.className).toContain("body-surface");
    expect(animations).toHaveLength(1);
    expect(animations[0].keyframes[0]).toEqual({ width: "0px" });
    expect(compactTab("Explorer").getAttribute("aria-selected")).toBe("true");

    act(() => compactTab("Changes").click());
    expect(props.onTabChange).toHaveBeenLastCalledWith("changes");
    expect(drawer()?.dataset.sidebarDrawer).toBe("open");
    expect(animations).toHaveLength(1);

    act(() => compactTab("Changes").click());
    expectDrawerDismissed();

    act(() => compactTab("Changes").click());
    act(() => compactTab("Changes").click());
    const closing = animations.at(-1)!.animation;
    act(() => compactTab("Changes").click());
    expect(closing.cancel).toHaveBeenCalled();
    expect(drawer()?.dataset.sidebarDrawer).toBe("open");

    pressKey(document.body, "Escape");
    expectDrawerDismissed();

    act(() => compactTab("Changes").click());
    act(() => {
      document.body.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true }),
      );
    });
    expectDrawerDismissed();

    act(() => compactTab("Changes").click());
    props.open = true;
    act(() => render());
    expect(drawer()).toBeNull();
  });

  it("keeps the compact rail unmounted until the closing project rail finishes sliding to 48px", async () => {
    const navAnimations: { keyframes: Keyframe[]; animation: Animation }[] = [];
    vi.spyOn(HTMLElement.prototype, "animate").mockImplementation(function (
      this: HTMLElement,
      keyframes,
    ) {
      const animation = {
        cancel: vi.fn(),
        onfinish: null,
      } as unknown as Animation;
      if (this.getAttribute("aria-label") === "Projects") {
        navAnimations.push({ keyframes: keyframes as Keyframe[], animation });
      }
      return animation;
    });
    props.projectRailOpen = true;
    props.compactProjectRail = true;
    props.onSelectProject = vi.fn();
    props.onOpenProject = vi.fn();
    await act(async () => render());

    const rail = container.querySelector<HTMLElement>(
      'nav[aria-label="Projects"]',
    )!;
    rail.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 260,
        bottom: 700,
        width: 260,
        height: 700,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    props.projectRailOpen = false;
    await act(async () => render());

    expect(navAnimations).toHaveLength(1);
    expect(navAnimations[0].keyframes.at(-1)).toEqual({ width: "48px" });
    expect(rail.classList.contains("hidden")).toBe(false);
    expect(
      container.querySelector("[data-compact-project-rail]"),
    ).toBeNull();

    await act(async () => {
      navAnimations[0].animation.onfinish?.call(
        navAnimations[0].animation,
        new Event("finish") as never,
      );
    });
    expect(rail.classList.contains("hidden")).toBe(true);
    expect(
      container.querySelector("[data-compact-project-rail]"),
    ).not.toBeNull();
  });

  it.each([
    ["compact rail", true],
    ["sidebar header", false],
  ])(
    "deletes a project from the %s picker while the rail is hidden",
    async (_, compact) => {
      props.projectRailOpen = false;
    props.compactProjectRail = true;
      props.compactProjectRail = true;
      props.compactProjectRail = compact;
      props.recents = [{ path: "/workspace/other", openedAt: 1 }];
      props.onSelectProject = vi.fn();
      props.onOpenProject = vi.fn();
      props.onRemoveProject = vi.fn();
      await act(async () => render());

      act(() =>
        container
          .querySelector<HTMLButtonElement>('button[aria-label^="Switch project"]')!
          .click(),
      );
      const row = document.querySelector<HTMLButtonElement>(
        'button[title="/workspace/other"]',
      )!;
      await act(async () => {
        row.dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
        );
      });
      expect(projectSearchInput()).not.toBeNull();
      const remove = Array.from(
        document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
      ).find((item) => item.textContent?.startsWith("Delete"))!;
      act(() => {
        remove.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        remove.click();
      });
      expect(projectSearchInput()).not.toBeNull();
      const dialog = document.querySelector('[aria-label="Delete other"]')!;
      const confirm = Array.from(
        dialog.querySelectorAll<HTMLButtonElement>("button"),
      ).find((button) => button.textContent === "Delete")!;
      act(() => confirm.click());
      expect(props.onRemoveProject).toHaveBeenCalledWith("/workspace/other", {
        purgeData: true,
      });
      expect(document.activeElement).toBe(projectSearchInput());
    },
  );

  it("opens the active picker project's menu from the keyboard", async () => {
    props.projectRailOpen = false;
    props.compactProjectRail = true;
    props.recents = [{ path: "/workspace/other", openedAt: 1 }];
    props.onSelectProject = vi.fn();
    props.onOpenProject = vi.fn();
    props.onRemoveProject = vi.fn();
    await act(async () => render());

    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-label^="Switch project"]')!
        .click(),
    );
    pressKey(projectSearchInput()!, "ArrowDown");
    await act(async () => {
      projectSearchInput()!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ContextMenu",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(
      document.querySelector<HTMLInputElement>('input[aria-label="Group name"]')
        ?.value,
    ).toBe("other");
  });

  it("opens a Tab-focused picker row's menu rather than the highlighted one", async () => {
    props.projectRailOpen = false;
    props.compactProjectRail = true;
    props.recents = [{ path: "/workspace/other", openedAt: 1 }];
    props.onSelectProject = vi.fn();
    props.onOpenProject = vi.fn();
    await act(async () => render());

    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-label^="Switch project"]')!
        .click(),
    );
    const row = document.querySelector<HTMLButtonElement>(
      'button[title="/workspace/other"]',
    )!;
    row.focus();
    await act(async () => {
      row.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "F10",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(
      document.querySelector<HTMLInputElement>('input[aria-label="Group name"]')
        ?.value,
    ).toBe("other");
  });

  it("shows a rename from the picker menu in the open picker", async () => {
    props.projectRailOpen = false;
    props.compactProjectRail = true;
    props.recents = [{ path: "/workspace/other", openedAt: 1 }];
    props.onSelectProject = vi.fn();
    props.onOpenProject = vi.fn();
    await act(async () => render());

    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-label^="Switch project"]')!
        .click(),
    );
    const row = () =>
      document.querySelector<HTMLButtonElement>('button[title="/workspace/other"]')!;
    await act(async () => {
      row().dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      );
    });
    const name = document.querySelector<HTMLInputElement>(
      'input[aria-label="Group name"]',
    )!;
    typeTitle(name, "Client site");
    pressKey(name, "Enter");

    expect(document.querySelector('input[aria-label="Group name"]')).toBeNull();
    expect(row().textContent).toContain("Client site");
  });

  it("marks the compact Changes shortcut when the working tree has changes", async () => {
    localStorage.setItem(
      "vibegrid.sidebarTabOrder",
      JSON.stringify(["changes"]),
    );
    vi.mocked(useProjectDiffStats).mockReturnValue({
      files: 1,
      additions: 3,
      deletions: 0,
    });
    props.projectRailOpen = false;
    props.compactProjectRail = true;
    props.onSelectProject = vi.fn();
    props.onOpenProject = vi.fn();
    await act(async () => render());

    const changes = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Changes +3"]',
    )!;
    expect(changes).not.toBeNull();
    expect(changes.querySelector("span.bg-accent")).not.toBeNull();
  });

  it("uses an active compact shortcut to return to the workspace", async () => {
    props.projectRailOpen = false;
    props.compactProjectRail = true;
    props.onSelectProject = vi.fn();
    props.onOpenProject = vi.fn();
    props.onOpenInbox = vi.fn();
    props.onGoBack = vi.fn();
    props.inboxActive = true;
    await act(async () => render());

    const inbox = container.querySelector<HTMLButtonElement>(
      'button[aria-label="PRs"]',
    )!;
    expect(inbox.getAttribute("aria-pressed")).toBe("true");
    act(() => inbox.click());
    expect(props.onGoBack).toHaveBeenCalledOnce();
    expect(props.onOpenInbox).not.toHaveBeenCalled();

    props.inboxActive = false;
    act(() => render());
    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-label="PRs"]')!
        .click(),
    );
    expect(props.onOpenInbox).toHaveBeenCalledOnce();
  });

  it.each(["mouse", "ContextMenu", "Shift+F10"])(
    "opens the shared Inbox menu via %s",
    async (input) => {
      props.projectRailOpen = false;
    props.compactProjectRail = true;
      props.compactProjectRail = true;
      props.onSelectProject = vi.fn();
      props.onOpenProject = vi.fn();
      props.onOpenInbox = vi.fn();
      props.onOpenNotificationSettings = vi.fn();
      props.recents = [{ path: "/workspace/other", openedAt: 1 }];
      await act(async () => render());
      const inbox = container.querySelector<HTMLButtonElement>(
        'button[aria-label="PRs"]',
      )!;
      expect(inbox).not.toBeNull();
      await act(async () => {
        inbox.dispatchEvent(
          input === "mouse"
            ? new MouseEvent("contextmenu", {
                bubbles: true,
                cancelable: true,
                clientX: 150,
                clientY: 60,
              })
            : new KeyboardEvent("keydown", {
                bubbles: true,
                cancelable: true,
                key: input === "Shift+F10" ? "F10" : input,
                shiftKey: input === "Shift+F10",
              }),
        );
      });
      const menu = document.querySelector(
        '[role="menu"][aria-label="PR actions"]',
      );
      expect(menu).not.toBeNull();
      expect(menu!.textContent).toContain("Mark all as read");
      expect(menu!.textContent).toContain("Mute all projects");
      expect(menu!.textContent).toContain("Resume muted projects");
      expect(menu!.textContent).toContain("2 projects");
      const settings = [...menu!.querySelectorAll("button")].find((button) =>
        button.textContent?.startsWith("Notification settings"),
      )!;
      act(() => settings.click());
      expect(
        props.onOpenNotificationSettings,
      ).toHaveBeenCalledExactlyOnceWith();
      expect(props.onOpenInbox).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(inbox);
      expect(
        document.querySelector('[role="menu"][aria-label="PR actions"]'),
      ).toBeNull();
    },
  );
});

describe("sidebar working agents", () => {
  it("shows the original working widget when the project rail is collapsed", () => {
    props.projectRailOpen = false;
    props.compactProjectRail = true;
    props.onSelectAgent = vi.fn();
    props.liveAgents = [
      {
        id: "agent-a",
        cwd: "/workspace/alpha",
        title: "Build settings",
        harness: "codex",
        activity: "Editing Settings.tsx",
        startedAt: Date.now() - 10_000,
        needsApproval: false,
        done: false,
      },
      {
        id: "agent-b",
        cwd: "/workspace/beta",
        title: "Review tests",
        harness: "claude",
        activity: "Running tests",
        startedAt: Date.now() - 5_000,
        needsApproval: false,
        done: false,
      },
    ];
    act(() => render());

    const preview = container.querySelector<HTMLElement>(
      '[data-live-agents-preview="full"]',
    )!;
    expect(preview.querySelectorAll("[data-live-agent-card]")).toHaveLength(2);
    expect(
      preview.querySelector('[data-live-agent-card="agent-a"]')!.textContent,
    ).toContain("alpha");
    expect(
      preview.querySelector('[data-live-agent-card="agent-b"]')!.textContent,
    ).toContain("beta");
    expect(
      preview.querySelector('[data-live-agent-card="agent-a"] .rounded-full'),
    ).not.toBeNull();

    act(() =>
      preview
        .querySelector<HTMLButtonElement>('[data-live-agent-card="agent-b"]')!
        .click(),
    );
    expect(props.onSelectAgent).toHaveBeenCalledExactlyOnceWith("agent-b");

    props.projectRailOpen = true;
    props.compactProjectRail = false;
    act(() => render());
    expect(preview.isConnected).toBe(false);
  });
});

it("labels preserved sessions as having no branch selected", () => {
  props.sessions = [
    {
      ...props.sessions[0],
      branch: "old-feature",
      repo: "project",
      worktreeRemoved: true,
    },
  ];
  act(render);
  act(() => {
    card().dispatchEvent(
      new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }),
    );
  });
  const preview = () =>
    document.querySelector<HTMLElement>("[data-session-preview]")!;
  expect(preview().textContent).toContain("No branch selected");
  expect(preview().textContent).not.toContain("old-feature");
  act(() => {
    card().dispatchEvent(
      new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }),
    );
  });
  props.sessions = [
    { ...props.sessions[0], branch: "main", worktreeRemoved: undefined },
  ];
  act(render);
  act(() => {
    card().dispatchEvent(
      new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }),
    );
  });
  expect(preview().textContent).not.toContain("No branch selected");
  expect(preview().textContent).toContain("main");
});
