import { describe, expect, it } from "vitest";
import {
  closeCanvasPane,
  findCanvasPane,
  leafIds,
  newCanvasPane,
  newTab,
  openCanvasPane,
  type WorkspaceTab,
} from "./layout";
import {
  collectWorkspaceSnapshot,
  hydrateWorkspaceSnapshot,
  parseWorkspaceSnapshot,
} from "./workspaceSnapshot";
import { newSession } from "../../sessions/model/session";

function session(id: string): ReturnType<typeof newSession> {
  const entry = newSession("cursor", "/tmp/project");
  entry.id = id;
  return entry;
}

describe("canvas panes in the split tree", () => {
  it("creates panes with optional page and thread ids", () => {
    const pane = newCanvasPane("work-1", "page-1", "thread-1");
    expect(pane.workId).toBe("work-1");
    expect(pane.pageId).toBe("page-1");
    expect(pane.activeThreadId).toBe("thread-1");
    expect(pane.id).toBeTruthy();
    const plain = newCanvasPane("work-2");
    expect(plain.pageId).toBeUndefined();
    expect(plain.activeThreadId).toBeUndefined();
  });

  it("splits beside the focused leaf and focuses the new pane", () => {
    const tab = newTab("session-1");
    const pane = newCanvasPane("work-1");
    const opened = openCanvasPane(tab, pane);
    expect(leafIds(opened.layout)).toEqual(["session-1", pane.id]);
    expect(opened.focusedId).toBe(pane.id);
    expect(opened.canvasPanes).toEqual([pane]);
    expect(findCanvasPane(opened, pane.id)).toEqual(pane);
    // Canvas panes stay out of the file/terminal/browser surface lists.
    expect(opened.editorPanes).toEqual([]);
    expect(opened.terminalPanes).toEqual([]);
    expect(opened.browserPanes).toEqual([]);
  });

  it("occupies an empty leaf but never a session leaf", () => {
    const tab = newTab("session-1");
    const empty = openCanvasPane(tab, newCanvasPane("work-1"), "session-1", [
      { id: "session-1" },
    ]);
    // A session leaf is not empty, so the pane splits beside it.
    expect(leafIds(empty.layout)).toEqual(["session-1", empty.canvasPanes?.[0].id]);

    const emptyLeafTab: WorkspaceTab = {
      ...newTab("session-1"),
      layout: { type: "split", id: "split-1", dir: "right", children: [{ type: "leaf", id: "launcher" }, { type: "leaf", id: "session-1" }], sizes: [0.5, 0.5] },
      focusedId: "launcher",
    };
    const pane = newCanvasPane("work-1");
    const occupied = openCanvasPane(emptyLeafTab, pane, "launcher");
    expect(leafIds(occupied.layout)).toEqual([pane.id, "session-1"]);
    expect(occupied.canvasPanes).toEqual([pane]);
    expect(occupied.focusedId).toBe(pane.id);
  });

  it("closes one pane and keeps the rest of the tab", () => {
    const first = newCanvasPane("work-1");
    const second = newCanvasPane("work-2");
    const opened = openCanvasPane(openCanvasPane(newTab("session-1"), first), second);
    const closed = closeCanvasPane(opened, second.id);
    expect(closed?.canvasPanes).toEqual([first]);
    expect(leafIds(closed!.layout)).toEqual(["session-1", first.id]);
    expect(leafIds(closed!.layout)).toContain(closed?.focusedId);
    // Closing the last leaf removes the whole tab.
    const single = openCanvasPane(newTab("session-1"), newCanvasPane("work-3"), "session-1");
    expect(closeCanvasPane(single, single.canvasPanes![0].id)).toBeNull();
  });

  it("persists canvas panes across snapshot round trips", () => {
    const tab = newTab("session-1");
    const pane = newCanvasPane("work-1", "page-2", "thread-9");
    const opened = openCanvasPane(tab, pane);
    const snapshot = collectWorkspaceSnapshot(
      [opened],
      [session("session-1")],
      opened.id,
      "/tmp/project",
      new Map(),
    );
    const parsed = parseWorkspaceSnapshot(JSON.parse(JSON.stringify(snapshot)));
    expect(parsed?.tabs[0]?.canvasPanes).toEqual([pane]);
    const restored = hydrateWorkspaceSnapshot(parsed!, new Map());
    expect(restored?.tabs[0]?.canvasPanes).toEqual([pane]);
    // Canvas pane leaf ids must not be mistaken for session ids.
    expect(restored?.sessions.map((entry) => entry.id)).toEqual(["session-1"]);
  });

  it("drops canvas panes whose leaf is gone and malformed entries", () => {
    const tab = newTab("session-1");
    const snapshot = collectWorkspaceSnapshot(
      [tab],
      [session("session-1")],
      tab.id,
      "/tmp/project",
      new Map(),
    );
    const raw = JSON.parse(JSON.stringify(snapshot));
    raw.tabs[0].canvasPanes = [
      { id: "missing-leaf", workId: "work-1" },
      { id: "session-1", workId: "work-2" },
      { id: "bad" },
    ];
    const parsed = parseWorkspaceSnapshot(raw);
    // `session-1` is a real leaf, so that entry survives; the orphan and the
    // malformed entry are dropped.
    expect(parsed?.tabs[0]?.canvasPanes).toEqual([
      { id: "session-1", workId: "work-2" },
    ]);
  });
});
