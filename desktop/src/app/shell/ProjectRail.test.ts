// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { ProjectRail } from "./ProjectRail";
import type { ProjectChatsModel } from "./ProjectChats";
import {
  DEFAULT_SESSION_SIDEBAR_FILTERS,
  saveSessionSidebarFilters,
} from "../../features/sessions/model/sessionFilters";
import type { SessionSummary } from "../../features/sessions/data/sessionStore";
import { useProjectDiffStats } from "../../features/source-control/hooks/useProjectDiffStats";
import { relocateProject } from "../../features/projects/model/relocateProject";
import { loadProjectFolders } from "../../features/projects/model/projectFolders";
import { saveNestAgentCreatedThreads } from "../../features/settings/model/displayPrefs";
import { PROJECT_RAIL_WIDTH_DEFAULT } from "../../features/settings/model/appearance";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  isTauri: () => false,
  convertFileSrc: (path: string) => path,
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(async () => null),
  save: vi.fn(async () => null),
}));
vi.mock("../../features/projects/model/relocateProject", () => ({
  relocateProject: vi.fn(async (from: string, to: string) => ({
    from,
    to,
    moved: true,
    sessionsRebased: 2,
  })),
  ProjectRelocationConflictError: class extends Error {},
  ProjectRelocationTargetError: class extends Error {},
}));
vi.mock("../../features/source-control/hooks/useProjectDiffStats", () => ({
  useProjectDiffStats: vi.fn(() => null),
}));
vi.mock("./SidebarUpdate", () => ({ SidebarUpdateFooter: () => null, UpdateRailProgress: () => null }));
vi.mock("../../features/source-control/hooks/useProjectBranches", () => ({
  useProjectBranches: vi.fn(() => ({
    current: "main",
    detached: false,
    branches: [{ name: "main", current: true, remote: null }],
  })),
}));

const session = (id: string, cwd: string): SessionSummary => ({
  id,
  cwd,
  harness: "codex",
  model: "",
  runtimeMode: "supervised",
  title: id,
  createdAt: 1,
  updatedAt: 1,
});

function slot(_path: string, model: ProjectChatsModel): ReactNode {
  return createElement(
    "div",
    {
      "data-testid": "chats",
      "data-shown": model.shown,
      "data-has-more": model.hasMore ? "true" : undefined,
    },
    model.hasMore
      ? createElement(
          "button",
          { type: "button", "data-testid": "more", onClick: model.onShowMore },
          "Show more",
        )
      : null,
  );
}

let container: HTMLDivElement;
let root: Root;
let onSelectProject: ReturnType<typeof vi.fn>;
let onOpenProject: ReturnType<typeof vi.fn>;
let onProjectRelocated: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(useProjectDiffStats).mockReturnValue(null);
  vi.mocked(invoke).mockImplementation(async () => null);
  localStorage.clear();
  window.dispatchEvent(new Event("vibegrid:project-folders-changed"));
  onSelectProject = vi.fn();
  onOpenProject = vi.fn();
  onProjectRelocated = vi.fn();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderRail({
  visible = true,
  cwd = "/work/personal",
  recents = [
    { path: "/work/personal", openedAt: 1 },
    { path: "/work/alpha", openedAt: 2 },
  ],
  sessions = [
    session("personal-1", "/work/personal"),
    session("alpha-1", "/work/alpha"),
  ],
  loadedProjects,
  historyErrors,
  now = 10,
  renderChats = slot,
  collapsedChildParentIds,
  onRemoveProject,
  onOpenHubs,
  hubsActive,
  closing,
  collapseToWidth,
  onCloseComplete,
}: {
  visible?: boolean;
  closing?: boolean;
  collapseToWidth?: number;
  onCloseComplete?: () => void;
  cwd?: string;
  recents?: { path: string; openedAt: number }[];
  sessions?: readonly SessionSummary[];
  loadedProjects?: ReadonlySet<string>;
  historyErrors?: ReadonlySet<string>;
  now?: number;
  renderChats?: (path: string, model: ProjectChatsModel) => ReactNode;
  collapsedChildParentIds?: ReadonlySet<string>;
  onRemoveProject?: (
    path: string,
    options: { purgeData: boolean; hostAlreadyRemoved?: boolean },
  ) => void;
  onOpenHubs?: () => void;
  hubsActive?: boolean;
} = {}) {
  act(() =>
    root.render(
      createElement(ProjectRail, {
        visible,
        closing,
        collapseToWidth,
        onCloseComplete,
        cwd,
        recents,
        onSelectProject,
        onOpenProject,
        onRemoveProject,
        onOpenInbox: vi.fn(),
        onOpenHubs,
        hubsActive,
        onProjectRelocated,
        projectSessions: sessions,
        loadedProjects,
        historyErrors,
        onEnsureProjectHistory: vi.fn(),
        now,
        renderProjectChats: renderChats,
        collapsedChildParentIds,
      }),
    ),
  );
}

describe("general chat navigation", () => {
  it("opens and archives a recent projectless chat", () => {
    const onSelectGeneralSession = vi.fn();
    const onArchiveGeneralSession = vi.fn();
    act(() => root.render(createElement(ProjectRail, {
      cwd: "/work/personal", recents: [], onSelectProject, onOpenProject,
      generalSessions: [session("hello", "/data/chats/hello")],
      onSelectGeneralSession, onArchiveGeneralSession, activeSessionId: "hello",
    })));
    const recent = container.querySelector<HTMLButtonElement>('[aria-current="page"]')!;
    expect(recent.textContent).toContain("hello");
    act(() => recent.click());
    expect(onSelectGeneralSession).toHaveBeenCalledWith("hello");
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Archive hello"]')!.click());
    expect(onArchiveGeneralSession).toHaveBeenCalledWith("hello", true);
  });

  it("offers a retry when recent chats cannot be loaded", () => {
    const retry = vi.fn();
    act(() => root.render(createElement(ProjectRail, {
      cwd: "/work/personal", recents: [], onSelectProject, onOpenProject,
      generalHistoryError: true, onRetryGeneralHistory: retry,
    })));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not load recent chats");
    const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent === "Try again")!;
    act(() => button.click());
    expect(retry).toHaveBeenCalledOnce();
  });

  it("reveals secondary tools without hiding the active tool", () => {
    const openBoard = vi.fn();
    act(() => root.render(createElement(ProjectRail, {
      cwd: "/work/personal", recents: [], onSelectProject, onOpenProject, onOpenBoard: openBoard,
    })));
    expect(container.querySelector('[aria-label="Board"]')).toBeNull();
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="More tools"]')!.click());
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Board"]')!.click());
    expect(openBoard).toHaveBeenCalledOnce();
  });
});

describe("rail preferences", () => {
  const menuEntry = (label: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')]
      .find((item) => item.textContent === label)!;
  const click = (selector: string) =>
    act(() => container.querySelector<HTMLButtonElement>(selector)!.click());

  it("pins a tool to the strip and keeps it after a remount", () => {
    const mount = () => act(() => root.render(createElement(ProjectRail, {
      cwd: "/work/personal", recents: [], onSelectProject, onOpenProject, onOpenBoard: vi.fn(),
    })));
    mount();
    click('[aria-label="More tools"]');
    click('[aria-label="Customize tools"]');
    act(() => menuEntry("Board").click());
    act(() => menuEntry("Tasks").click());
    expect(menuEntry("Board").getAttribute("aria-checked")).toBe("true");
    act(() => root.unmount());
    root = createRoot(container);
    mount();
    expect(container.querySelector('[aria-label="Board"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Tasks"]')).toBeNull();
  });

  it("switches to recent sessions from the view menu and remembers it", () => {
    const mount = () => act(() => root.render(createElement(ProjectRail, {
      cwd: "/work/personal", recents: [], onSelectProject, onOpenProject,
      generalSessions: [session("hello", "/data/chats/hello")],
      onSelectGeneralSession: vi.fn(),
      busySessionIds: new Set(["hello"]),
      now: 10,
    })));
    mount();
    expect(container.querySelector('[aria-label="Recent sessions"]')).toBeNull();
    click('[aria-label^="Browse sessions"]');
    act(() => menuEntry("Recent").click());
    expect(document.querySelector('[role="menuitemcheckbox"]')).toBeNull();
    act(() => root.unmount());
    root = createRoot(container);
    mount();
    const recent = container.querySelector('[aria-label="Recent sessions"]')!;
    expect(recent.textContent).toContain("hello");
    expect(recent.querySelector('[aria-label="Working"]')).not.toBeNull();
  });

  it("shows changes as a dot and keeps the numbers in the accessible name", () => {
    vi.mocked(useProjectDiffStats).mockReturnValue({ files: 1, additions: 12, deletions: 3 });
    renderRail();
    const row = container.querySelector('[data-project-card="/work/alpha"] .project-reorder-item')!;
    expect(row.querySelector("[data-project-changes]")).not.toBeNull();
    expect(row.textContent).not.toContain("+12");
    expect(row.querySelector('button[aria-label^="alpha +12 -3"]')).not.toBeNull();
  });
});

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function openProjectMenu(path: string) {
  const card = container.querySelector<HTMLElement>(
    `[data-project-card="${path}"]`,
  )!;
  const row = card.querySelector<HTMLElement>(".project-reorder-item")!;
  act(() => {
    row.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        clientX: 10,
        clientY: 10,
      }),
    );
  });
}

function menuItem(label: string): HTMLButtonElement {
  return [
    ...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
  ].find((item) => item.textContent?.includes(label))!;
}

function caret(name: string): HTMLButtonElement {
  return container.querySelector<HTMLButtonElement>(
    `button[aria-label="Expand ${name}"], button[aria-label="Collapse ${name}"]`,
  )!;
}

function chats(path: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(`[data-project-chats="${path}"]`);
}

describe("project rail chat trees", () => {
  it("carries the VibeGrid wordmark in the rail header", () => {
    renderRail();
    const wordmark = container.querySelector('[data-testid="rail-wordmark"]');
    expect(wordmark?.textContent).toBe("VibeGrid");
    expect(wordmark?.closest('[data-tauri-drag-region="deep"]')).not.toBeNull();
  });

  it("toggles a project's chats from the caret without selecting it", () => {
    renderRail();
    expect(chats("/work/personal")).not.toBeNull();
    expect(caret("personal").getAttribute("aria-expanded")).toBe("true");
    expect(caret("personal").getAttribute("aria-label")).toBe(
      "Collapse personal",
    );

    act(() => caret("personal").click());
    expect(chats("/work/personal")).toBeNull();
    expect(caret("personal").getAttribute("aria-expanded")).toBe("false");
    expect(onSelectProject).not.toHaveBeenCalled();

    act(() => caret("personal").click());
    expect(chats("/work/personal")).not.toBeNull();
    expect(onSelectProject).not.toHaveBeenCalled();
  });

  it("disables the caret for a project with no chats", () => {
    renderRail({
      recents: [{ path: "/work/personal", openedAt: 1 }],
      sessions: [],
    });
    expect(caret("personal").disabled).toBe(true);
    expect(caret("personal").getAttribute("title")).toBe("No chats");
  });

  it("opens a collapsed project's chats when its row is clicked", () => {
    renderRail();
    expect(chats("/work/alpha")).toBeNull();

    act(() => {
      container
        .querySelector<HTMLButtonElement>('button[aria-label="alpha"]')!
        .click();
    });
    expect(onSelectProject).toHaveBeenCalledExactlyOnceWith("/work/alpha");
    expect(chats("/work/alpha")).not.toBeNull();
  });

  it("mounts no chat trees while the rail is hidden", () => {
    renderRail({ visible: false });
    expect(
      container.querySelector('nav[aria-label="Projects"]'),
    ).not.toBeNull();
    expect(chats("/work/personal")).toBeNull();
    expect(
      container.querySelector('button[aria-label^="Collapse"]'),
    ).toBeNull();
  });

  it("appends another page when the slot asks for more", () => {
    renderRail({
      recents: [{ path: "/work/personal", openedAt: 1 }],
      sessions: Array.from({ length: 40 }, (_, index) => ({
        ...session(`session-${index + 1}`, "/work/personal"),
        updatedAt: 100 - index,
      })),
    });
    const shown = () =>
      container.querySelector<HTMLElement>('[data-testid="chats"]')!.dataset
        .shown;
    expect(shown()).toBe("32");

    act(() =>
      container
        .querySelector<HTMLButtonElement>('[data-testid="more"]')!
        .click(),
    );
    expect(shown()).toBe("40");
    expect(
      container
        .querySelector('[data-testid="chats"]')!
        .getAttribute("data-has-more"),
    ).toBeNull();
  });
});

describe("project rail navigation", () => {
  it("keeps the rail and project tree while switching between Chat and Crew", () => {
    renderRail();
    expect(container.querySelector('[aria-label="Main navigation"]')).not.toBeNull();
    const modes = container.querySelector('[aria-label="Workspace mode"]')!;
    const [chat, crew] = modes.querySelectorAll("button");
    const project = container.querySelector("[data-project-card]")!;
    expect(project).not.toBeNull();
    expect(chat.textContent?.trim()).toBe("Chat");
    expect(crew.textContent?.trim()).toBe("Crew");
    expect(chat.getAttribute("aria-pressed")).toBe("true");
    act(() => crew.click());
    expect(crew.getAttribute("aria-pressed")).toBe("true");
    expect(project.closest("[hidden]")).not.toBeNull();
    expect(container.querySelector('[aria-label="Crew"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Main navigation"]')).not.toBeNull();
    act(() => chat.click());
    expect(container.querySelector("[data-project-card]")).toBe(project);
    expect(project.closest("[hidden]")).toBeNull();
    expect(container.querySelector('[aria-label="Crew"]')).toBeNull();
    expect(container.querySelector('[data-testid="rail-wordmark"]')).not.toBeNull();
  });

  it("delegates Chat and Crew switches to controlled crew props without mutating local mode", () => {
    vi.mocked(invoke).mockImplementation(async (command) =>
      command === "remote_machines" ? [] : null,
    );
    const onModeChange = vi.fn();
    const renderWithMode = (mode: "Chat" | "Crew") =>
      act(() =>
        root.render(
          createElement(ProjectRail, {
            cwd: "/work/personal",
            recents: [],
            onSelectProject,
            onOpenProject,
            crew: { mode, onModeChange },
          }),
        ),
      );
    const crewButton = () =>
      Array.from(
        container.querySelectorAll<HTMLButtonElement>(
          '[aria-label="Workspace mode"] button',
        ),
      ).find((button) => button.textContent?.trim() === "Crew")!;

    renderWithMode("Chat");
    act(() => crewButton().click());
    expect(onModeChange).toHaveBeenCalledTimes(1);
    expect(onModeChange).toHaveBeenCalledWith("Crew");
    expect(crewButton().getAttribute("aria-pressed")).toBe("false");
    expect(container.querySelector('[aria-label="Crew"]')).toBeNull();

    renderWithMode("Crew");
    expect(container.querySelector('[aria-label="Crew"]')).not.toBeNull();
    expect(crewButton().getAttribute("aria-pressed")).toBe("true");
  });

  it("shows PRs and omits Library, Search, Filter, and Notes", () => {
    renderRail();

    expect(container.querySelector('button[aria-label="PRs"]')).not.toBeNull();
    expect(
      container.querySelector(
        'button[aria-label^="Search"], button[aria-label^="Filter sessions"], button[aria-label="Notes"], button[aria-label="Library"], button[aria-label="Inbox"]',
      ),
    ).toBeNull();
  });

  it("opens Cockpit and marks the active navigation item", () => {
    const onOpenHubs = vi.fn();
    renderRail({ onOpenHubs, hubsActive: true });

    const button = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Cockpit"]',
    )!;
    expect(button).not.toBeNull();
    expect(button.className).toContain("bg-selection");
    act(() => button.click());
    expect(onOpenHubs).toHaveBeenCalledOnce();
  });

  it("shows project chats even if a saved filter previously hid them", () => {
    saveSessionSidebarFilters({
      ...DEFAULT_SESSION_SIDEBAR_FILTERS,
      hiddenHarnesses: ["codex"],
    });
    renderRail();

    expect(
      container
        .querySelector('[data-testid="chats"]')
        ?.getAttribute("data-shown"),
    ).toBe("1");
  });
});

const hoverCard = () =>
  document.querySelector<HTMLElement>("[data-project-preview]");

function projectRow(path: string): HTMLElement {
  return container.querySelector<HTMLElement>(
    `[data-project-card="${path}"] .project-reorder-item`,
  )!;
}

function pointer(element: Element, type: "pointerover" | "pointerout") {
  act(() =>
    element.dispatchEvent(
      new PointerEvent(type, { bubbles: true, pointerType: "mouse" }),
    ),
  );
}

function advance(ms: number) {
  act(() => vi.advanceTimersByTime(ms));
}

describe("project rail hover cards", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("opens after the hover delay and describes the project", () => {
    renderRail({
      now: 1_000_000,
      sessions: [
        { ...session("alpha-1", "/work/alpha"), updatedAt: 820_000 },
        { ...session("alpha-2", "/work/alpha"), updatedAt: 500_000 },
      ],
    });
    pointer(projectRow("/work/alpha"), "pointerover");
    advance(349);
    expect(hoverCard()).toBeNull();
    advance(1);
    const card = hoverCard()!;
    expect(card).not.toBeNull();
    expect(card.dataset.projectPreview).toBe("/work/alpha");
    expect(card.textContent).toContain("/work/alpha");
    expect(card.textContent).toContain("main");
    expect(card.textContent).toContain("2 threads");
    expect(card.textContent).toContain("3m");
  });

  it("says a project has no threads instead of inventing activity", () => {
    renderRail({
      recents: [{ path: "/work/alpha", openedAt: 2 }],
      cwd: "/work/alpha",
      sessions: [],
    });
    pointer(projectRow("/work/alpha"), "pointerover");
    advance(350);
    const card = hoverCard()!;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain("No threads yet");
    expect(card.textContent).not.toContain("Last activity");
  });

  it("does not flash for a pointer passing through", () => {
    renderRail();
    const row = projectRow("/work/alpha");
    pointer(row, "pointerover");
    advance(100);
    pointer(row, "pointerout");
    advance(500);
    expect(hoverCard()).toBeNull();
  });

  it("stays open while the pointer crosses into the card", () => {
    renderRail();
    const row = projectRow("/work/alpha");
    pointer(row, "pointerover");
    advance(350);
    pointer(row, "pointerout");
    advance(100);
    pointer(hoverCard()!, "pointerover");
    advance(400);
    expect(hoverCard()).not.toBeNull();
    pointer(hoverCard()!, "pointerout");
    advance(200);
    expect(hoverCard()).toBeNull();
  });

  it("closes on Escape and when the rail scrolls", () => {
    renderRail();
    const row = projectRow("/work/alpha");
    pointer(row, "pointerover");
    advance(350);
    expect(hoverCard()).not.toBeNull();
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(hoverCard()).toBeNull();

    pointer(row, "pointerover");
    advance(350);
    expect(hoverCard()).not.toBeNull();
    act(() => {
      container
        .querySelector('nav[aria-label="Projects"]')!
        .dispatchEvent(new Event("scroll"));
    });
    expect(hoverCard()).toBeNull();
  });

  it("hides the branch row when git has nothing to say", async () => {
    const { useProjectBranches } =
      await import("../../features/source-control/hooks/useProjectBranches");
    vi.mocked(useProjectBranches).mockReturnValue(null);
    renderRail();
    pointer(projectRow("/work/alpha"), "pointerover");
    advance(350);
    const card = hoverCard()!;
    expect(card).not.toBeNull();
    expect(card.textContent).not.toContain("Branch");
  });
});

describe("project options menu", () => {
  it("opens from the three-dot button when project removal is available", () => {
    renderRail({ onRemoveProject: vi.fn() });
    const options = container.querySelector<HTMLButtonElement>(
      '[data-project-card="/work/alpha"] button[aria-label="Project options"]',
    )!;

    act(() => {
      options.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          detail: 1,
          clientX: 24,
          clientY: 32,
        }),
      );
    });

    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    expect(menuItem("Archive")).toBeDefined();
    expect(menuItem("Delete")).toBeDefined();
    expect(onSelectProject).not.toHaveBeenCalled();
  });
});

describe("project relocation", () => {
  it("marks a project whose folder is missing and offers to locate it", async () => {
    vi.mocked(invoke).mockImplementation(
      async (command: string, args?: Record<string, unknown>) => {
        if (command === "resolve_project_location") {
          const path = args?.path as string;
          return path === "/work/alpha" ? null : { path, identity: "unix:1:2" };
        }
        return null;
      },
    );
    renderRail();
    await flush();

    const alpha = container.querySelector('[data-project-card="/work/alpha"]')!;
    expect(
      alpha.querySelector('[aria-label="Folder not found"]'),
    ).not.toBeNull();
    expect(
      container.querySelector(
        '[data-project-card="/work/personal"] [aria-label="Folder not found"]',
      ),
    ).toBeNull();

    openProjectMenu("/work/alpha");
    await flush();
    act(() => menuItem("Locate folder…").click());

    const dialog = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Move “alpha”"]',
    );
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain("can't be found");
  });

  it("moves the project to the chosen folder", async () => {
    vi.mocked(invoke).mockImplementation(
      async (command: string, args?: Record<string, unknown>) => {
        if (command === "resolve_project_location") {
          const path = args?.path as string;
          return { path, identity: "unix:1:2" };
        }
        return null;
      },
    );
    vi.mocked(openDialog).mockResolvedValueOnce("/work/new-alpha");
    renderRail();
    await flush();

    openProjectMenu("/work/alpha");
    await flush();
    act(() => menuItem("Move project folder…").click());
    const dialog = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Move “alpha”"]',
    )!;
    expect(dialog.textContent).not.toContain("can't be found");

    const button = (label: string) =>
      [...dialog.querySelectorAll("button")].find(
        (item) => item.textContent === label,
      )!;
    expect(button("Move project").disabled).toBe(true);
    await act(async () => button("Choose folder…").click());
    expect(button("Move project").disabled).toBe(false);
    await act(async () => button("Move project").click());

    expect(relocateProject).toHaveBeenCalledWith(
      "/work/alpha",
      "/work/new-alpha",
    );
    expect(onProjectRelocated).toHaveBeenCalledWith(
      "/work/alpha",
      "/work/new-alpha",
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe("project folders", () => {
  it("opens the folder manager and saves an additional folder", async () => {
    renderRail();
    await flush();

    openProjectMenu("/work/alpha");
    await flush();
    act(() => menuItem("Manage folders…").click());

    const dialog = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Manage folders for “alpha”"]',
    );
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain("Primary");

    const input = dialog!.querySelector<HTMLInputElement>(
      'input[aria-label="Folder path"]',
    )!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!;
      setter.call(input, "/work/api");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const button = (label: string) =>
      [...dialog!.querySelectorAll("button")].find(
        (item) => item.textContent === label,
      )!;
    act(() => button("Add").click());
    act(() => button("Save").click());

    expect(loadProjectFolders("/work/alpha")).toEqual(["/work/api"]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("removes a saved additional folder", async () => {
    localStorage.setItem(
      "vibegrid.projectFolders.v1",
      JSON.stringify({ "/work/alpha": ["/work/api"] }),
    );
    window.dispatchEvent(new Event("vibegrid:project-folders-changed"));
    renderRail();
    await flush();

    openProjectMenu("/work/alpha");
    await flush();
    act(() => menuItem("Manage folders…").click());
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    act(() =>
      dialog
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Remove /work/api"]',
        )!
        .click(),
    );
    act(() =>
      [...dialog.querySelectorAll("button")]
        .find((item) => item.textContent === "Save")!
        .click(),
    );

    expect(loadProjectFolders("/work/alpha")).toEqual([]);
  });
});

describe("project rail child-thread nesting", () => {
  const family = [
    session("personal-1", "/work/personal"),
    session("app-personal-1-1", "/work/personal"),
    session("alpha-1", "/work/alpha"),
    session("app-alpha-1-1", "/work/alpha"),
  ];

  function captureSlot() {
    const models = new Map<string, ProjectChatsModel>();
    const renderChats = (path: string, model: ProjectChatsModel): ReactNode => {
      models.set(path, model);
      return slot(path, model);
    };
    return { models, renderChats };
  }

  it("nests other projects' child threads while the setting is on", () => {
    saveNestAgentCreatedThreads(true);
    const { models, renderChats } = captureSlot();
    renderRail({ sessions: family, renderChats });
    act(() => {
      container
        .querySelector<HTMLButtonElement>('button[aria-label="alpha"]')!
        .click();
    });
    for (const [path, rootId, childId] of [
      ["/work/personal", "personal-1", "app-personal-1-1"],
      ["/work/alpha", "alpha-1", "app-alpha-1-1"],
    ] as const) {
      const model = models.get(path)!;
      expect(model.started.nesting).toBeTruthy();
      expect(model.started.childIds.has(childId)).toBe(true);
      expect(model.started.nesting!.byId.get(rootId)?.childCount).toBe(1);
      expect(
        model.entries.some(
          (e) => e.kind === "session" && e.session.id === childId,
        ),
      ).toBe(false);
    }
  });

  it("keeps the legacy grouping while the setting is off", () => {
    const { models, renderChats } = captureSlot();
    renderRail({ sessions: family, renderChats });
    const model = models.get("/work/personal")!;
    expect(model.started.nesting).toBeUndefined();
    expect(model.started.byParent.get("personal-1")?.map((s) => s.id)).toEqual([
      "app-personal-1-1",
    ]);
  });

  it("re-nests when the setting flips on at runtime", () => {
    const { models, renderChats } = captureSlot();
    renderRail({ sessions: family, renderChats });
    expect(models.get("/work/personal")!.started.nesting).toBeUndefined();
    act(() => saveNestAgentCreatedThreads(true));
    expect(models.get("/work/personal")!.started.nesting).toBeTruthy();
  });

  it("folds a rail subtree when the shared collapsed set names its parent", () => {
    saveNestAgentCreatedThreads(true);
    const { models, renderChats } = captureSlot();
    renderRail({
      sessions: family,
      renderChats,
      collapsedChildParentIds: new Set(["personal-1"]),
    });
    const nesting = models.get("/work/personal")!.started.nesting!;
    const root = nesting.byId.get("personal-1")!;
    expect(root.childrenCollapsed).toBe(true);
    expect(root.childCount).toBe(1);
    expect(nesting.descendantsByRoot.get("personal-1") ?? []).toEqual([]);
  });
});

describe("ProjectRail close animation", () => {
  it("plays one close transition and holds the collapsed frame until hidden", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((cb: FrameRequestCallback) => {
        frames.push(cb);
        return frames.length;
      }),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const navAnimations: {
      keyframes: Keyframe[];
      options?: KeyframeAnimationOptions;
      pause: ReturnType<typeof vi.fn>;
      play: ReturnType<typeof vi.fn>;
      cancel: ReturnType<typeof vi.fn>;
      animation: Animation;
    }[] = [];
    vi.spyOn(HTMLElement.prototype, "animate").mockImplementation(function (
      this: HTMLElement,
      keyframes,
      options,
    ) {
      const pause = vi.fn();
      const play = vi.fn();
      const cancel = vi.fn();
      const animation = {
        pause,
        play,
        cancel,
        onfinish: null,
      } as unknown as Animation;
      if (this.tagName === "NAV") {
        navAnimations.push({
          keyframes: keyframes as Keyframe[],
          options: typeof options === "object" ? options : undefined,
          pause,
          play,
          cancel,
          animation,
        });
      }
      return animation;
    });

    const onCloseComplete = vi.fn();
    renderRail({ visible: true, closing: false, collapseToWidth: 48, onCloseComplete });
    const nav = container.querySelector<HTMLElement>('nav[aria-label="Projects"]')!;
    nav.getBoundingClientRect = () =>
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

    renderRail({ visible: false, closing: true, collapseToWidth: 48, onCloseComplete });
    expect(navAnimations).toHaveLength(1);
    expect(navAnimations[0].keyframes).toEqual([
      { width: `${PROJECT_RAIL_WIDTH_DEFAULT}px` },
      { width: "48px" },
    ]);
    expect(navAnimations[0].options?.fill).toBe("both");
    expect(navAnimations[0].pause).toHaveBeenCalledTimes(1);
    expect(nav.hasAttribute("data-rail-animating")).toBe(true);

    act(() => {
      while (frames.length > 0) frames.shift()?.(16);
    });
    expect(navAnimations[0].play).toHaveBeenCalledTimes(1);

    act(() => {
      navAnimations[0].animation.onfinish?.call(
        navAnimations[0].animation,
        new Event("finish") as never,
      );
    });
    expect(onCloseComplete).toHaveBeenCalledTimes(1);
    expect(navAnimations[0].cancel).not.toHaveBeenCalled();

    renderRail({ visible: false, closing: false, collapseToWidth: 48, onCloseComplete });
    expect(nav.classList.contains("hidden")).toBe(true);
    expect(navAnimations[0].cancel).toHaveBeenCalledTimes(1);
  });
});
