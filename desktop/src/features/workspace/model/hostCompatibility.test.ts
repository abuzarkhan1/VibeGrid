import { afterEach, describe, expect, it, vi } from "vitest";
import {
  newBrowserPane,
  newFileTab,
  newTab,
  splitPane,
  type BrowserPane,
  type WorkspaceTab,
} from "./layout";
import type { Session } from "../../sessions/model/session";
import {
  REMOTE_BROWSER_EXPLANATION,
  REMOTE_SPLIT_EXPLANATION,
  canDetachWorkspacePane,
  canDragWorkspacePane,
  canMoveWorkspacePane,
  canOpenBrowserPane,
  canPlaceWorkspaceSession,
  canPlaceWorkspaceTab,
  canSplitWorkspaceTab,
  isRemoteBrowserOwner,
  workspacePaneHost,
  workspaceSessionHost,
  workspaceTabHost,
} from "./hostCompatibility";

function session(id: string, cwd: string): Session {
  return {
    id,
    cwd,
    harness: "codex",
    title: id,
    blocks: [],
    busy: false,
    model: "",
  };
}

function tab(id: string, sessionId: string): WorkspaceTab {
  return { ...newTab(sessionId), id };
}

function browser(ownerSessionId?: string): BrowserPane {
  return newBrowserPane(ownerSessionId);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("workspace host resolution", () => {
  it("uses the exact shared explanations", () => {
    expect(REMOTE_SPLIT_EXPLANATION).toBe(
      "Remote chats can’t be split yet. Open a local project to split panes.",
    );
    expect(REMOTE_BROWSER_EXPLANATION).toBe(
      "This browser runs on this computer and can’t be used with a remote session.",
    );
  });

  it("resolves local, remote-path, mapped-shell and host-session identities", () => {
    const stored = new Map<string, string>([
      ["vibegrid.remote-tabs.v2", JSON.stringify({ "remote-shell": "host-1" })],
    ]);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
    });

    expect(workspaceSessionHost("local-shell", "/repo")).toBe("local");
    expect(
      workspaceSessionHost("path-shell", "remote://machine-a/repo"),
    ).toBe("remote:machine-a");
    expect(
      workspaceSessionHost("remote-shell", "remote://machine-a/repo"),
    ).toBe("remote:machine-a");
    expect(workspaceSessionHost("remote-shell")).toBe("remote");
    expect(workspaceSessionHost("host-1")).toBe("remote");
    expect(
      workspaceSessionHost("host-1", "remote://machine-a/repo"),
    ).toBe("remote:machine-a");
  });

  it("treats malformed remote mappings as local instead of guessing", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => "{not-json",
    });
    expect(workspaceSessionHost("shell", "/repo")).toBe("local");
  });

  it("resolves session, browser and remote-file pane hosts", () => {
    const remote = session("remote-shell", "remote://machine-a/repo");
    const local = session("local-shell", "/repo");
    const remoteBrowser = browser("remote-shell");
    const localBrowser = browser("local-shell");
    const userBrowser = browser();
    const file = newFileTab(
      "remote://machine-a/repo/readme.md",
      "remote://machine-a/repo",
    );
    const surface: WorkspaceTab = {
      ...tab("surfaces", "remote-shell"),
      layout: splitPane(
        splitPane(newTab("remote-shell").layout, "remote-shell", "right", localBrowser.id),
        localBrowser.id,
        "down",
        userBrowser.id,
      ),
      browserPanes: [remoteBrowser, localBrowser, userBrowser],
      editorPanes: [{ id: "remote-editor", files: [file], activeFileId: file.id }],
    };

    expect(workspacePaneHost("remote-shell", surface, [remote, local])).toBe(
      "remote:machine-a",
    );
    expect(workspacePaneHost(remoteBrowser.id, surface, [remote, local])).toBe(
      "remote:machine-a",
    );
    expect(workspacePaneHost(localBrowser.id, surface, [remote, local])).toBe(
      "local",
    );
    expect(workspacePaneHost(userBrowser.id, surface, [remote, local])).toBe(
      "local",
    );
    expect(workspacePaneHost("remote-editor", surface, [remote, local])).toBe(
      "remote:machine-a",
    );
    expect(workspaceTabHost(surface, [remote, local])).toBe("mixed");
  });

  it("recognizes remote browser owners through the existing session mapping", () => {
    vi.stubGlobal("localStorage", {
      getItem: (key: string) =>
        key === "vibegrid.remote-tabs.v2"
          ? JSON.stringify({ "remote-shell": "host-1" })
          : null,
    });
    const pane = browser("remote-shell");
    expect(isRemoteBrowserOwner(pane, [])).toBe(true);
    expect(isRemoteBrowserOwner(browser(), [])).toBe(false);
    expect(isRemoteBrowserOwner(browser("local-shell"), [])).toBe(false);
  });
});

describe("workspace split and transfer capabilities", () => {
  const localSessions = [
    session("local-a", "/repo/a"),
    session("local-b", "/repo/b"),
  ];
  const remoteSessions = [
    session("remote-a", "remote://machine-a/repo"),
    session("remote-b", "remote://machine-a/repo"),
  ];

  it("preserves all-local splits and rejects remote or mixed tabs", () => {
    const local = tab("local", "local-a");
    const remote = tab("remote", "remote-a");
    const mixed: WorkspaceTab = {
      ...local,
      layout: splitPane(local.layout, "local-a", "right", "remote-a"),
    };

    expect(canSplitWorkspaceTab(local, localSessions)).toBe(true);
    expect(canSplitWorkspaceTab(remote, remoteSessions)).toBe(false);
    expect(canSplitWorkspaceTab(mixed, [...localSessions, ...remoteSessions])).toBe(
      false,
    );
  });

  it("allows local pane moves and drags but not remote or mixed trees", () => {
    const local: WorkspaceTab = {
      ...tab("local", "local-a"),
      layout: splitPane(newTab("local-a").layout, "local-a", "right", "local-b"),
    };
    const remote: WorkspaceTab = {
      ...tab("remote", "remote-a"),
      layout: splitPane(
        newTab("remote-a").layout,
        "remote-a",
        "right",
        "remote-b",
      ),
    };

    expect(
      canMoveWorkspacePane(local, "local-a", "local-b", localSessions),
    ).toBe(true);
    expect(canDragWorkspacePane(local, "local-a", localSessions)).toBe(true);
    expect(
      canMoveWorkspacePane(remote, "remote-a", "remote-b", remoteSessions),
    ).toBe(false);
    expect(canDragWorkspacePane(remote, "remote-a", remoteSessions)).toBe(false);
  });

  it("gates session drops before local/remote mixing", () => {
    const local = tab("local", "local-a");
    const remote = tab("remote", "remote-a");
    const tabs = [local, remote];
    const sessions = [...localSessions, ...remoteSessions];

    expect(
      canPlaceWorkspaceSession(tabs, sessions, "local-b", "local-a"),
    ).toBe(true);
    expect(
      canPlaceWorkspaceSession(tabs, sessions, "remote-b", "local-a"),
    ).toBe(false);
    expect(
      canPlaceWorkspaceSession(tabs, sessions, "local-b", "remote-a"),
    ).toBe(false);
    expect(
      canPlaceWorkspaceSession(tabs, sessions, "remote-b", "remote-a"),
    ).toBe(false);
  });

  it("gates whole-tab drops and pane detaches to local tabs", () => {
    const local = tab("local", "local-a");
    const otherLocal = tab("other-local", "local-b");
    const remote = tab("remote", "remote-a");
    const tabs = [local, otherLocal, remote];
    const sessions = [...localSessions, ...remoteSessions];

    expect(
      canPlaceWorkspaceTab(tabs, sessions, otherLocal.id, "local-a"),
    ).toBe(true);
    expect(canPlaceWorkspaceTab(tabs, sessions, remote.id, "local-a")).toBe(
      false,
    );
    expect(canPlaceWorkspaceTab(tabs, sessions, otherLocal.id, "remote-a")).toBe(
      false,
    );
    expect(
      canDetachWorkspacePane(tabs, "local-a", otherLocal.id, sessions),
    ).toBe(true);
    expect(
      canDetachWorkspacePane(tabs, "remote-a", otherLocal.id, sessions),
    ).toBe(false);
    expect(
      canDetachWorkspacePane(tabs, "local-b", remote.id, sessions),
    ).toBe(false);
  });

  it("allows local browser panes and rejects remote owners or remote tabs", () => {
    const local = tab("local", "local-a");
    const remote = tab("remote", "remote-a");
    const sessions = [...localSessions, ...remoteSessions];

    expect(canOpenBrowserPane(local, browser("local-a"), sessions)).toBe(true);
    expect(canOpenBrowserPane(local, browser(), sessions)).toBe(true);
    expect(canOpenBrowserPane(local, browser("remote-a"), sessions)).toBe(false);
    expect(canOpenBrowserPane(remote, browser(), sessions)).toBe(false);
  });
});
