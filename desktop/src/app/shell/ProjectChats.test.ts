// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectChats, type ProjectChatsModel } from "./ProjectChats";
import { DEFAULT_SESSION_SIDEBAR_FILTERS } from "../../features/sessions/model/sessionFilters";
import {
  loadPinnedSessionsCollapsed,
  loadReminderSessionsCollapsed,
  type SessionFolder,
} from "../../features/sessions/model/sessionFolders";
import type { SessionSummary } from "../../features/sessions/data/sessionStore";
import * as projectChatsModule from "../../features/sessions/model/projectChats";

const row = (id: string, cwd: string): SessionSummary => ({
  id,
  cwd,
  harness: "claude",
  model: "opus",
  runtimeMode: "supervised",
  title: id,
  createdAt: 1,
  updatedAt: 1,
});

const baseProps = () => ({
  path: "/p",
  sessions: [row("a", "/p")] as readonly SessionSummary[],
  loaded: true,
  failed: false,
  filters: DEFAULT_SESSION_SIDEBAR_FILTERS,
  busyIds: new Set<string>(),
  approvalIds: new Set<string>(),
  doneIds: new Set<string>(),
  now: Date.now(),
  limit: 32,
  reminderSessionIds: undefined,
  worktreeFocus: undefined,
  openSessions: undefined,
  activeSessionId: null,
  onEnsure: vi.fn(),
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function renderComponent(node: ReactNode) {
  act(() => root.render(node));
}

describe("ProjectChats", () => {
  it("renders the slot after loading folders", () => {
    const onEnsure = vi.fn();
    const render = vi.fn(() => createElement("div", { "data-testid": "rows" }));
    renderComponent(
      createElement(ProjectChats, {
        ...baseProps(),
        onEnsure,
        render,
      }),
    );
    expect(onEnsure).not.toHaveBeenCalled();
    expect(render).toHaveBeenCalledWith(
      "/p",
      expect.objectContaining({ loading: false }),
    );
    expect(container.querySelector('[data-testid="rows"]')).toBeTruthy();
  });

  it("asks for history once while the first load is pending", () => {
    const onEnsure = vi.fn();
    const render = vi.fn(() => null);
    renderComponent(
      createElement(ProjectChats, {
        ...baseProps(),
        sessions: [],
        loaded: false,
        onEnsure,
        render,
      }),
    );
    expect(onEnsure).toHaveBeenCalledTimes(1);
    expect(render.mock.calls[0][1]).toMatchObject({
      loading: true,
      entries: [],
    });
  });

  it("shows the error state instead of loading after a failure", () => {
    const render = vi.fn(() => null);
    renderComponent(
      createElement(ProjectChats, {
        ...baseProps(),
        loaded: false,
        failed: true,
        render,
      }),
    );
    expect(render.mock.calls[0][1]).toMatchObject({
      loading: false,
      error: true,
    });
  });

  it("persists the pinned group collapse", () => {
    const render = vi.fn(() => null);
    renderComponent(createElement(ProjectChats, { ...baseProps(), render }));
    const model: ProjectChatsModel = render.mock.calls.at(-1)![1];
    act(() => model.onTogglePinned());
    expect(loadPinnedSessionsCollapsed("/p")).toBe(true);
  });

  it("persists the reminders group collapse", () => {
    const render = vi.fn(() => null);
    renderComponent(createElement(ProjectChats, { ...baseProps(), render }));
    const model: ProjectChatsModel = render.mock.calls.at(-1)![1];
    act(() => model.onToggleReminders());
    expect(loadReminderSessionsCollapsed("/p")).toBe(true);
  });

  it("saves folder changes for the project", () => {
    const render = vi.fn(() => null);
    renderComponent(createElement(ProjectChats, { ...baseProps(), render }));
    const model: ProjectChatsModel = render.mock.calls.at(-1)![1];
    const next: SessionFolder[] = [
      { id: "f", name: "Folder", sessionIds: ["a"], collapsed: false },
    ];
    act(() => model.onChangeFolders(next));
    expect(render.mock.calls.at(-1)![1].folders).toEqual(next);
  });
});

describe("ProjectChats child-thread nesting wiring", () => {
  const family = () =>
    [row("p", "/p"), row("app-p-1", "/p")] as readonly SessionSummary[];
  const renderSlot = () =>
    vi.fn((_path: string, _model: ProjectChatsModel): ReactNode => null);

  it("forwards nestChildThreads and collapsedChildParentIds to projectChatEntries", () => {
    const spy = vi.spyOn(projectChatsModule, "projectChatEntries");
    const collapsed = new Set(["p"]);
    const render = renderSlot();
    renderComponent(
      createElement(ProjectChats, {
        ...baseProps(),
        sessions: family(),
        nestChildThreads: true,
        collapsedChildParentIds: collapsed,
        onShowMore: vi.fn(),
        render,
      }),
    );
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        nestChildThreads: true,
        collapsedChildParentIds: collapsed,
      }),
    );
    spy.mockRestore();
  });

  it("nests app-started children when nestChildThreads is on", () => {
    const render = renderSlot();
    renderComponent(
      createElement(ProjectChats, {
        ...baseProps(),
        sessions: family(),
        nestChildThreads: true,
        onShowMore: vi.fn(),
        render,
      }),
    );
    const model = render.mock.calls.at(-1)![1];
    const nesting = model.started.nesting;
    expect(nesting).toBeTruthy();
    expect([...model.started.childIds]).toEqual(["app-p-1"]);
    expect(
      model.entries.map((e) => (e.kind === "session" ? e.session.id : e.kind)),
    ).toEqual(["p"]);
    expect(nesting!.byId.get("p")?.childCount).toBe(1);
    expect(
      nesting!.descendantsByRoot.get("p")?.map((e) => [e.session.id, e.depth]),
    ).toEqual([["app-p-1", 1]]);
  });

  it("keeps the legacy flat grouping while the setting is off", () => {
    const render = renderSlot();
    renderComponent(
      createElement(ProjectChats, {
        ...baseProps(),
        sessions: family(),
        onShowMore: vi.fn(),
        render,
      }),
    );
    const model = render.mock.calls.at(-1)![1];
    expect(model.started.nesting).toBeUndefined();
    expect(model.started.byParent.get("p")?.map((s) => s.id)).toEqual([
      "app-p-1",
    ]);
  });

  it("folds a parent's subtree when collapsedChildParentIds names it", () => {
    const render = renderSlot();
    renderComponent(
      createElement(ProjectChats, {
        ...baseProps(),
        sessions: family(),
        nestChildThreads: true,
        collapsedChildParentIds: new Set(["p"]),
        onShowMore: vi.fn(),
        render,
      }),
    );
    const model = render.mock.calls.at(-1)![1];
    const nesting = model.started.nesting!;
    expect(nesting.byId.get("p")?.childrenCollapsed).toBe(true);
    expect(nesting.descendantsByRoot.has("p")).toBe(false);
    expect([...model.started.childIds]).toEqual(["app-p-1"]);
  });
});
