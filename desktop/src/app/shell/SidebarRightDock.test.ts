// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Sidebar } from "./Sidebar";

const diffStats = vi.hoisted(() => ({
  value: null as null | { files: number; additions: number; deletions: number },
}));
vi.mock("../../features/source-control/hooks/useProjectDiffStats", () => ({
  useProjectDiffStats: () => diffStats.value,
}));
vi.mock("../../features/source-control/hooks/useGitFileStatuses", () => ({
  useGitFileStatuses: () => ({ files: new Map(), dirs: new Map() }),
}));
vi.mock("./SidebarUpdate", () => ({ SidebarUpdateFooter: () => null, UpdateRailProgress: () => null }));
vi.mock("../../features/files/ui/FileTree", () => ({
  FileTree: () => createElement("div"),
}));
vi.mock("../../features/source-control/ui/workingTreeDiffSurface", () => ({
  WorkingTreeDiffSurface: Object.assign(
    (props: { cwd: string }) =>
      createElement("div", { "data-review-diff": props.cwd }),
    { preload: () => Promise.resolve() },
  ),
}));
vi.mock("../../features/terminal/ui/TerminalView", () => ({
  TerminalView: (props: { id: string; active: boolean }) =>
    createElement("div", {
      "data-sidebar-terminal": props.id,
      "data-active": String(props.active),
    }),
}));
vi.mock("../../features/workspace/ui/BrowserPaneView", () => ({
  BrowserPaneView: (props: { pane: { id: string }; visible: boolean }) =>
    createElement("div", {
      "data-dock-browser": props.pane.id,
      "data-visible": String(props.visible),
    }),
}));
vi.mock("./DockBackgroundTasksPane", () => ({
  DockBackgroundTasksPane: (props: {
    session?: { id?: string };
    visible: boolean;
    onClosePane?: () => void;
  }) =>
    createElement(
      "div",
      {
        "data-dock-background": props.session?.id ?? "",
        "data-visible": String(props.visible),
      },
      createElement(
        "button",
        { "data-close-background": true, onClick: props.onClosePane },
        "close",
      ),
    ),
}));
vi.mock("../../platform/tauri/clipboard", () => ({
  copyText: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../features/sessions/model/transcriptJump", () => ({
  requestTranscriptJump: vi.fn(),
}));
import { requestTranscriptJump } from "../../features/sessions/model/transcriptJump";
import { OPEN_DOCK_TAB_EVENT } from "../../features/environment/model/environmentPanel";
import type { Session } from "../../features/sessions/model/session";

const jumpMock = vi.mocked(requestTranscriptJump);

function sessionWithSideChat(threads: unknown[]): Session {
  return {
    id: "session-1",
    blocks: [
      {
        id: "block-1",
        role: "user",
        text: "Explain the parser",
        btwThreads: threads,
      },
    ],
  } as unknown as Session;
}

let container: HTMLDivElement;
let host: HTMLDivElement;
let root: Root;
let props: ComponentProps<typeof Sidebar>;

function render(extra: Partial<ComponentProps<typeof Sidebar>> = {}) {
  root.render(createElement(Sidebar, { ...props, ...extra }));
}

/** Sidebar is memoized, so a data-only re-render needs a fresh mount. */
async function remount(extra: Partial<ComponentProps<typeof Sidebar>> = {}) {
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => render(extra));
}

function separator(scope: ParentNode) {
  return scope.querySelector<HTMLElement>(
    '[role="separator"][aria-label="Resize sidebar"]',
  );
}

function launcherRows(scope: ParentNode) {
  return Array.from(
    scope.querySelectorAll<HTMLButtonElement>(
      "[data-workspace-launcher] [data-open-panel]",
    ),
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  diffStats.value = null;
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
    sessions: [],
    busySessionIds: new Set(),
    approvalSessionIds: new Set(),
    status: "idle",
    pending: false,
    tab: "sessions",
    filesSearchOpen: false,
    onSelectSession: vi.fn(),
    onOpenFile: vi.fn(),
    onTabChange: vi.fn(),
    onFilesSearchOpenChange: vi.fn(),
  };
  container = document.createElement("div");
  document.body.append(container);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  host.remove();
  vi.unstubAllGlobals();
});

it("portals the workspace panel into the right-side host", async () => {
  await act(async () => render({ panelOnRight: true, panelHost: host }));
  const docked = separator(host);
  expect(docked).not.toBeNull();
  expect(docked!.className).toContain("-left-px");
  const aside = docked!.closest("aside")!;
  expect(aside.className).toContain("border-l");
  expect(aside.className.split(/\s+/)).not.toContain("border-r");
  expect(separator(container)).toBeNull();
});

it("collapses the docked panel from its header, mirroring the rail toggle", async () => {
  const toggle = vi.fn();
  await act(async () =>
    render({
      panelOnRight: true,
      panelHost: host,
      onSelectProject: vi.fn(),
      onOpenProject: vi.fn(),
      onToggleSessionSidebar: toggle,
    }),
  );
  const button = host.querySelector<HTMLButtonElement>(
    'button[aria-label^="Toggle Session Sidebar"]',
  );
  expect(button).not.toBeNull();
  expect(button!.getAttribute("aria-expanded")).toBe("true");
  await act(async () => button!.click());
  expect(toggle).toHaveBeenCalledTimes(1);
});

it("labels the workspace panel and points its toggle at it", async () => {
  await act(async () =>
    render({
      panelOnRight: true,
      panelHost: host,
      onSelectProject: vi.fn(),
      onOpenProject: vi.fn(),
      onToggleSessionSidebar: vi.fn(),
    }),
  );
  const aside = separator(host)!.closest("aside")!;
  expect(aside.id).toBe("workspace-panel");
  expect(aside.getAttribute("aria-label")).toBe("Workspace panel");
  const button = host.querySelector<HTMLButtonElement>(
    'button[aria-label^="Toggle Session Sidebar"]',
  )!;
  expect(button.getAttribute("aria-controls")).toBe("workspace-panel");
  expect(button.getAttribute("aria-pressed")).toBeNull();
  expect(button.closest("[data-session-sidebar-toggle]")).not.toBeNull();
});

it("restores the docked width saved by the last session", async () => {
  localStorage.setItem("vibegrid.workspaceSidebarWidth", "480");
  await act(async () => render({ panelOnRight: true, panelHost: host }));
  const aside = separator(host)!.closest("aside") as HTMLElement;
  expect(aside.style.width).toBe("480px");
});

it("saves the docked width when a resize settles", async () => {
  localStorage.setItem("vibegrid.workspaceSidebarWidth", "480");
  await act(async () => render({ panelOnRight: true, panelHost: host }));
  const handle = separator(host)!;
  await act(async () => {
    handle.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  });
  expect(localStorage.getItem("vibegrid.workspaceSidebarWidth")).toBe("380");
});

it("closes a docked tab from its header and activates its neighbor", async () => {
  localStorage.setItem(
    "vibegrid.sidebarTabOrder",
    JSON.stringify(["files", "changes"]),
  );
  const onTabChange = vi.fn();
  await act(async () =>
    render({
      panelHost: host,
      tab: "files",
      onTabChange,
    }),
  );
  const close = host.querySelector<HTMLButtonElement>(
    'button[aria-label="Close Explorer tab"]',
  );
  expect(close).not.toBeNull();
  await act(async () => close!.click());
  expect(
    host.querySelector('button[aria-label="Close Explorer tab"]'),
  ).toBeNull();
  expect(
    host.querySelector('button[aria-label="Close Changes tab"]'),
  ).not.toBeNull();
  expect(onTabChange).toHaveBeenCalledWith("changes");
  expect(
    JSON.parse(localStorage.getItem("vibegrid.sidebarTabOrder")!),
  ).toEqual(["changes"]);
});

it("re-adds a closed panel from the header's add menu", async () => {
  localStorage.setItem("vibegrid.sidebarTabOrder", JSON.stringify(["changes"]));
  diffStats.value = { files: 0, additions: 0, deletions: 0 };
  const onTabChange = vi.fn();
  await act(async () => render({ panelHost: host, onTabChange }));
  expect(
    host.querySelector('button[aria-label="Close Explorer tab"]'),
  ).toBeNull();
  const add = host.querySelector<HTMLButtonElement>(
    'button[aria-label="Add panel"]',
  );
  expect(add).not.toBeNull();
  await act(async () => add!.click());
  const menu = document.querySelector<HTMLElement>(
    '[role="menu"][aria-label="Add panel"]',
  );
  expect(menu).not.toBeNull();
  const item = (label: string) =>
    Array.from(menu!.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent?.trim() === label,
    )!;
  expect(item("Changes").disabled).toBe(true);
  await act(async () => item("Explorer").click());
  expect(onTabChange).toHaveBeenCalledWith("files");
  expect(
    host.querySelector('button[aria-label="Close Explorer tab"]'),
  ).not.toBeNull();
  expect(
    JSON.parse(localStorage.getItem("vibegrid.sidebarTabOrder")!),
  ).toEqual(["changes", "files"]);
});

it("shows the centered launcher when every panel is closed", async () => {
  localStorage.setItem("vibegrid.sidebarTabOrder", JSON.stringify([]));
  diffStats.value = { files: 0, additions: 0, deletions: 0 };
  const onTabChange = vi.fn();
  await act(async () => render({ panelHost: host, onTabChange }));
  const launcher = host.querySelector<HTMLElement>("[data-workspace-launcher]");
  expect(launcher).not.toBeNull();
  expect(host.querySelectorAll('[role="tab"]').length).toBe(0);
  const files = launcher!.querySelector<HTMLButtonElement>(
    '[data-open-panel="files"]',
  )!;
  expect(files.textContent).toContain("Files");
  const changes = launcher!.querySelector<HTMLButtonElement>(
    '[data-open-panel="changes"]',
  )!;
  expect(changes.textContent).toContain("Source control");
  await act(async () => files.click());
  expect(onTabChange).toHaveBeenCalledWith("files");
  expect(host.querySelector("[data-workspace-launcher]")).toBeNull();
  expect(
    JSON.parse(localStorage.getItem("vibegrid.sidebarTabOrder")!),
  ).toEqual(["files"]);
});

it("renders the launcher as VibeGrid's subtle row column", async () => {
  localStorage.setItem("vibegrid.sidebarTabOrder", JSON.stringify([]));
  diffStats.value = { files: 2, additions: 10, deletions: 3 };
  await act(async () =>
    render({ panelHost: host, activeSessionId: "session-1" }),
  );
  const launcher = host.querySelector<HTMLElement>("[data-workspace-launcher]")!;
  const launcherClasses = launcher.className.split(/\s+/);
  expect(launcherClasses).toEqual(
    expect.arrayContaining(["p-6", "items-center", "justify-center"]),
  );
  const column = launcher.firstElementChild as HTMLElement;
  expect(column.className.split(/\s+/)).toEqual(
    expect.arrayContaining(["flex-col", "gap-1.5", "max-w-sm", "w-full"]),
  );
  const row = column.querySelector<HTMLElement>('[data-open-panel="files"]')!;
  const rowClasses = row.className.split(/\s+/);
  for (const expected of [
    "h-11",
    "rounded-xl",
    "px-4",
    "gap-3",
    "justify-start",
    "bg-content/4",
    "text-ui-lg",
    "font-normal",
  ]) {
    expect(rowClasses).toContain(expected);
  }
  expect(rowClasses).not.toContain("border");
  expect(rowClasses).not.toContain("justify-center");
  expect(row.querySelector("svg")!.getAttribute("class")).toContain("size-4");
  expect(column.querySelectorAll("[data-open-panel]").length).toBe(6);
});

it("offers the six reference panes in VibeGrid's order and words", async () => {
  localStorage.setItem("vibegrid.sidebarTabOrder", JSON.stringify([]));
  diffStats.value = { files: 2, additions: 10, deletions: 3 };
  await act(async () =>
    render({ panelHost: host, activeSessionId: "session-1" }),
  );
  const rows = launcherRows(host);
  expect(rows.map((row) => row.dataset.openPanel)).toEqual([
    "review",
    "terminal",
    "browser",
    "files",
    "sidechats",
    "changes",
  ]);
  expect(rows.map((row) => row.textContent?.trim())).toEqual([
    "Review",
    "Terminal",
    "Browser",
    "Files",
    "Side chats",
    "Source control",
  ]);
  for (const row of rows) {
    expect(row.querySelector("svg")).not.toBeNull();
  }
});

it("hides Review until the working tree has changes", async () => {
  localStorage.setItem("vibegrid.sidebarTabOrder", JSON.stringify([]));
  diffStats.value = { files: 0, additions: 0, deletions: 0 };
  await act(async () => render({ panelHost: host }));
  expect(
    launcherRows(host).some((row) => row.dataset.openPanel === "review"),
  ).toBe(false);
  diffStats.value = { files: 1, additions: 4, deletions: 0 };
  await remount({ panelHost: host });
  expect(
    launcherRows(host).some((row) => row.dataset.openPanel === "review"),
  ).toBe(true);
});

it("drops the whole dock without a project folder", async () => {
  localStorage.setItem("vibegrid.sidebarTabOrder", JSON.stringify([]));
  await act(async () => render({ panelHost: host, cwd: "~" }));
  expect(host.querySelector("[data-workspace-launcher]")).toBeNull();
  expect(host.querySelector("aside#workspace-panel")).toBeNull();
  await remount({ panelHost: host });
  expect(host.querySelector("[data-workspace-launcher]")).not.toBeNull();
});

it("hides Source control until a git repo answers", async () => {
  localStorage.setItem("vibegrid.sidebarTabOrder", JSON.stringify([]));
  await act(async () => render({ panelHost: host }));
  expect(
    launcherRows(host).some((row) => row.dataset.openPanel === "changes"),
  ).toBe(false);
  diffStats.value = { files: 0, additions: 0, deletions: 0 };
  await remount({ panelHost: host });
  expect(
    launcherRows(host).some((row) => row.dataset.openPanel === "changes"),
  ).toBe(true);
});

it("hides Side chats without an active session", async () => {
  localStorage.setItem("vibegrid.sidebarTabOrder", JSON.stringify([]));
  await act(async () => render({ panelHost: host }));
  expect(
    launcherRows(host).some((row) => row.dataset.openPanel === "sidechats"),
  ).toBe(false);
  await act(async () =>
    render({ panelHost: host, activeSessionId: "session-1" }),
  );
  expect(
    launcherRows(host).some((row) => row.dataset.openPanel === "sidechats"),
  ).toBe(true);
});

it("opens a launcher pane into the tab strip and remembers it", async () => {
  localStorage.setItem("vibegrid.sidebarTabOrder", JSON.stringify([]));
  const onTabChange = vi.fn();
  await act(async () => render({ panelHost: host, onTabChange }));
  const browser = launcherRows(host).find(
    (row) => row.dataset.openPanel === "browser",
  )!;
  expect(browser).toBeDefined();
  await act(async () => browser.click());
  expect(onTabChange).toHaveBeenCalledWith("browser");
  expect(host.querySelector("[data-workspace-launcher]")).toBeNull();
  expect(
    Array.from(host.querySelectorAll('[role="tab"]')).map((tab) =>
      tab.textContent?.trim(),
    ),
  ).toEqual(["Browser"]);
  expect(
    JSON.parse(localStorage.getItem("vibegrid.sidebarTabOrder")!),
  ).toEqual(["browser"]);
});

it("mounts the working-tree diff as the Review pane", async () => {
  localStorage.setItem(
    "vibegrid.sidebarTabOrder",
    JSON.stringify(["review", "files"]),
  );
  diffStats.value = { files: 1, additions: 4, deletions: 0 };
  await act(async () =>
    render({
      panelHost: host,
      tab: "review",
      gitCwd: "/workspace/project-worktree",
    }),
  );
  const diff = host.querySelector("[data-review-diff]");
  expect(diff).not.toBeNull();
  expect(diff!.getAttribute("data-review-diff")).toBe(
    "/workspace/project-worktree",
  );
  await act(async () =>
    render({
      panelHost: host,
      tab: "files",
      gitCwd: "/workspace/project-worktree",
    }),
  );
  expect(host.querySelector("[data-review-diff]")).toBeNull();
});

it("maximizes the dock to the window and restores its saved width", async () => {
  localStorage.setItem("vibegrid.workspaceSidebarWidth", "480");
  localStorage.setItem("vibegrid.sidebarTabOrder", JSON.stringify(["files"]));
  const onToggleMaximized = vi.fn();
  await act(async () =>
    render({ panelHost: host, maximized: false, onToggleMaximized }),
  );
  const aside = separator(host)!.closest("aside") as HTMLElement;
  expect(aside.style.width).toBe("480px");
  const maximize = host.querySelector<HTMLButtonElement>(
    'button[aria-label="Maximize Workspace Panel"]',
  );
  expect(maximize).not.toBeNull();
  await act(async () => maximize!.click());
  expect(onToggleMaximized).toHaveBeenCalledTimes(1);
});

it("fills the window while maximized and offers a restore", async () => {
  localStorage.setItem("vibegrid.workspaceSidebarWidth", "480");
  localStorage.setItem("vibegrid.sidebarTabOrder", JSON.stringify(["files"]));
  const onToggleMaximized = vi.fn();
  await act(async () =>
    render({ panelHost: host, maximized: true, onToggleMaximized }),
  );
  const aside = host.querySelector<HTMLElement>("aside#workspace-panel")!;
  expect(aside.style.width).toBe("100%");
  expect(separator(host)).toBeNull();
  const restore = host.querySelector<HTMLButtonElement>(
    'button[aria-label="Restore Workspace Panel"]',
  );
  expect(restore).not.toBeNull();
  await act(async () => restore!.click());
  expect(onToggleMaximized).toHaveBeenCalledTimes(1);
});

it("keeps the dock terminal mounted while another tab shows", async () => {
  localStorage.setItem(
    "vibegrid.sidebarTabOrder",
    JSON.stringify(["files", "terminal"]),
  );
  await act(async () => render());
  await act(async () => {});
  const views = Array.from(
    container.querySelectorAll<HTMLElement>("[data-sidebar-terminal]"),
  );
  expect(views).toHaveLength(1);
  expect(views[0].dataset.active).toBe("false");
  const stored = JSON.parse(localStorage.getItem("vibegrid.dockTerminals")!);
  expect(stored["/workspace/project"].tabs).toHaveLength(1);
  expect(stored["/workspace/project"].tabs[0].cwd).toBe("/workspace/project");
});

it("keeps the dock browser pane mounted while another tab shows", async () => {
  localStorage.setItem(
    "vibegrid.sidebarTabOrder",
    JSON.stringify(["files", "browser"]),
  );
  await act(async () => render({ tab: "files" }));
  expect(container.querySelector("[data-dock-browser]")).toBeNull();
  await act(async () => render({ tab: "browser" }));
  const opened = container.querySelector("[data-dock-browser]");
  expect(opened).not.toBeNull();
  await act(async () => render({ tab: "files" }));
  expect(container.querySelector("[data-dock-browser]")).toBe(opened);
  const views = Array.from(
    container.querySelectorAll<HTMLElement>("[data-dock-browser]"),
  );
  expect(views).toHaveLength(1);
  expect(views[0].dataset.visible).toBe("false");
});

it("explains the disabled split affordance without disabling remote selection", async () => {
  const cwd = "remote://machine-a/repo";
  localStorage.setItem(
    "vibegrid.remote-projects.v2",
    JSON.stringify({
      [cwd]: {
        key: cwd,
        environmentId: "machine-a",
        projectId: "repo",
        cwd: "/repo",
      },
    }),
  );
  localStorage.setItem(
    `vibegrid.remote-history.v2:${cwd}`,
    JSON.stringify([
      {
        id: "host-1",
        projectId: "repo",
        revision: 1,
        status: "idle",
        updatedAt: Date.now(),
        title: "Remote chat",
        harness: "codex",
        cwd,
      },
    ]),
  );
  const onSelectRemoteSession = vi.fn();
  await act(async () =>
    render({
      cwd,
      onSelectRemoteSession,
      onPlaceSessionOnPane: vi.fn(),
      onSelectProject: vi.fn(),
      onOpenProject: vi.fn(),
    }),
  );

  const explanation =
    "Remote chats can’t be split yet. Open a local project to split panes.";
  expect(container.textContent).toContain("Remote chat");
  const affordance = container.querySelector<HTMLButtonElement>(
    `button[aria-label="${explanation}"]`,
  )!;
  expect(affordance).not.toBeNull();
  expect(affordance.getAttribute("aria-disabled")).toBe("true");
  expect(affordance.title).toBe(explanation);

  const select = container.querySelector<HTMLElement>(
    '[data-session-select="host-1"]',
  )!;
  expect(select).not.toBeNull();
  expect(select.getAttribute("aria-disabled")).toBeNull();
  await act(async () => select.click());
  expect(onSelectRemoteSession).toHaveBeenCalledWith(cwd, "host-1");
});

it("does not mount the local browser for a mapped remote owner", async () => {
  const cwd = "remote://machine-a/repo";
  localStorage.setItem(
    "vibegrid.remote-tabs.v2",
    JSON.stringify({ "remote-shell": "host-1" }),
  );
  localStorage.setItem("vibegrid.sidebarTabOrder", JSON.stringify(["browser"]));
  await act(async () =>
    render({ cwd, activeSessionId: "remote-shell", tab: "browser" }),
  );

  expect(container.querySelector("[data-dock-browser]")).toBeNull();
  expect(container.textContent).toContain(
    "This browser runs on this computer and can’t be used with a remote session.",
  );
});

it("opens the background pane from the Environment card's dock request", async () => {
  localStorage.setItem("vibegrid.sidebarTabOrder", JSON.stringify([]));
  const onTabChange = vi.fn();
  await act(async () => render({ onTabChange }));
  // The launcher stays VibeGrid's six: background is context-only.
  expect(
    launcherRows(container).some((row) => row.dataset.openPanel === "background"),
  ).toBe(false);
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent(OPEN_DOCK_TAB_EVENT, { detail: { tab: "background" } }),
    );
  });
  expect(onTabChange).toHaveBeenCalledWith("background");
  expect(
    JSON.parse(localStorage.getItem("vibegrid.sidebarTabOrder")!),
  ).toEqual(["background"]);
  expect(
    Array.from(container.querySelectorAll('[role="tab"]')).map((tab) =>
      tab.textContent?.trim(),
    ),
  ).toEqual(["Background tasks"]);
});

it("keeps the background pane mounted while another tab shows", async () => {
  localStorage.setItem(
    "vibegrid.sidebarTabOrder",
    JSON.stringify(["files", "background"]),
  );
  await act(async () =>
    render({ activeSessionId: "session-1", activeSession: sessionWithSideChat([]) }),
  );
  const pane = container.querySelector<HTMLElement>("[data-dock-background]")!;
  expect(pane).not.toBeNull();
  expect(pane.dataset.visible).toBe("false");
  expect(pane.dataset.dockBackground).toBe("session-1");
  expect(pane.parentElement!.className.split(/\s+/)).toContain("hidden");
  await act(async () => render({ tab: "background" }));
  expect(
    container.querySelector<HTMLElement>("[data-dock-background]")!.dataset
      .visible,
  ).toBe("true");
});

it("closes the background pane from its header", async () => {
  localStorage.setItem(
    "vibegrid.sidebarTabOrder",
    JSON.stringify(["background"]),
  );
  await act(async () => render({ tab: "background" }));
  const close = container.querySelector<HTMLButtonElement>(
    "[data-close-background]",
  )!;
  await act(async () => close.click());
  expect(container.querySelector("[data-dock-background]")).toBeNull();
  expect(
    JSON.parse(localStorage.getItem("vibegrid.sidebarTabOrder")!),
  ).toEqual([]);
});

it("uncovers the add menu by hiding the docked browser surface", async () => {
  localStorage.setItem(
    "vibegrid.sidebarTabOrder",
    JSON.stringify(["browser"]),
  );
  diffStats.value = { files: 0, additions: 0, deletions: 0 };
  await act(async () => render());
  const surface = () =>
    container.querySelector<HTMLElement>("[data-dock-browser]")!;
  expect(surface().dataset.visible).toBe("true");
  const add = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Add panel"]',
  )!;
  await act(async () => add.click());
  const menu = document.querySelector<HTMLElement>(
    '[role="menu"][aria-label="Add panel"]',
  )!;
  expect(menu).not.toBeNull();
  // The native webview paints above DOM popovers; it must step aside there.
  expect(surface().dataset.visible).toBe("false");
  const item = Array.from(menu.querySelectorAll<HTMLButtonElement>("button")).find(
    (button) => button.textContent?.trim() === "Explorer",
  )!;
  await act(async () => item.click());
  expect(
    document.querySelector('[role="menu"][aria-label="Add panel"]'),
  ).toBeNull();
  expect(surface().dataset.visible).toBe("true");
});

it("anchors the feature tour on the launcher Browser row", async () => {
  localStorage.setItem("vibegrid.sidebarTabOrder", "[]");
  await act(async () => render());
  const browser = launcherRows(container).find(
    (row) => row.dataset.openPanel === "browser",
  );
  expect(browser!.dataset.tour).toBe("browser");
});

it("lists the active session's side chats and jumps to the turn", async () => {
  localStorage.setItem(
    "vibegrid.sidebarTabOrder",
    JSON.stringify(["sidechats"]),
  );
  const session = sessionWithSideChat([
    {
      id: "thread-1",
      sourceEndBlockId: "block-1",
      createdAt: "2026-11-18T10:00:00.000Z",
      updatedAt: "2026-11-18T10:01:00.000Z",
      status: "ready",
      messages: [
        { id: "m-1", role: "user", text: "Why this change?\nsecond line" },
        { id: "m-2", role: "assistant", text: "Because." },
      ],
    },
  ]);
  await act(async () =>
    render({
      panelHost: host,
      activeSessionId: "session-1",
      activeSession: session,
    }),
  );
  const item = host.querySelector<HTMLButtonElement>(
    'button[aria-label="Show sidechat: Why this change?"]',
  );
  expect(item).not.toBeNull();
  expect(item!.textContent).toContain("Why this change?");
  await act(async () => item!.click());
  expect(jumpMock).toHaveBeenCalledWith("session-1", "block-1");
});

it("shows an empty state when the session has no side chats", async () => {
  localStorage.setItem(
    "vibegrid.sidebarTabOrder",
    JSON.stringify(["sidechats"]),
  );
  await act(async () =>
    render({
      panelHost: host,
      activeSessionId: "session-1",
      activeSession: sessionWithSideChat([]),
    }),
  );
  const pane = host.querySelector<HTMLElement>("[data-sidechats-pane]");
  expect(pane).not.toBeNull();
  expect(pane!.textContent).toContain("No side chats yet");
});

it("re-clamps the docked width when the window narrows", async () => {
  const originalWidth = window.innerWidth;
  localStorage.setItem("vibegrid.workspaceSidebarWidth", "480");
  await act(async () => render({ panelOnRight: true, panelHost: host }));
  const aside = separator(host)!.closest("aside") as HTMLElement;
  expect(aside.style.width).toBe("480px");
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 800,
  });
  try {
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(aside.style.width).toBe("400px");
  } finally {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: originalWidth,
    });
  }
});
