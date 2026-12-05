import {
  isRemoteSessionId,
  remoteSessionFor,
} from "../../connections/model/connections";
import { parseRemotePath } from "../../connections/model/remoteProjects";
import type { Session } from "../../sessions/model/session";
import type {
  BrowserPane,
  LayoutNode,
  WorkspaceTab,
} from "./layout";

export const REMOTE_SPLIT_EXPLANATION =
  "Remote chats can’t be split yet. Open a local project to split panes.";
export const REMOTE_BROWSER_EXPLANATION =
  "This browser runs on this computer and can’t be used with a remote session.";

export type WorkspaceHost = "local" | "remote" | `remote:${string}` | "mixed";

type SessionHost = Pick<Session, "id" | "cwd">;

function pathHost(path: string | undefined): WorkspaceHost {
  if (!path) return "local";
  const remote = parseRemotePath(path);
  return remote ? `remote:${remote.environmentId}` : "local";
}

function combineHosts(hosts: readonly WorkspaceHost[]): WorkspaceHost {
  if (hosts.length === 0) return "local";
  const first = hosts[0]!;
  return hosts.every((host) => host === first) ? first : "mixed";
}

/** Resolve a local shell/tab id or a host session id to its execution host. */
export function workspaceSessionHost(
  sessionId: string,
  cwd?: string,
): WorkspaceHost {
  if (!sessionId) return "local";
  if (remoteSessionFor(sessionId) || isRemoteSessionId(sessionId)) {
    return pathHost(cwd) === "local" ? "remote" : pathHost(cwd);
  }
  return pathHost(cwd);
}

function sessionHost(
  sessionId: string,
  sessions: readonly SessionHost[],
): WorkspaceHost {
  const session = sessions.find((entry) => entry.id === sessionId);
  return workspaceSessionHost(sessionId, session?.cwd);
}

function layoutLeafIds(layout: LayoutNode): string[] {
  return layout.type === "leaf"
    ? [layout.id]
    : layout.children.flatMap(layoutLeafIds);
}

export function workspacePaneHost(
  paneId: string,
  tab: WorkspaceTab,
  sessions: readonly SessionHost[],
): WorkspaceHost {
  const browser = (tab.browserPanes ?? []).find((pane) => pane.id === paneId);
  if (browser) {
    return browser.ownerSessionId
      ? sessionHost(browser.ownerSessionId, sessions)
      : "local";
  }

  const surface = [...tab.editorPanes, ...(tab.terminalPanes ?? [])].find(
    (pane) => pane.id === paneId,
  );
  if (surface && surface.files.length > 0) {
    return combineHosts(
      surface.files.flatMap((file) => [pathHost(file.path), pathHost(file.cwd)]),
    );
  }

  return sessionHost(paneId, sessions);
}

export function workspaceTabHost(
  tab: WorkspaceTab,
  sessions: readonly SessionHost[],
): WorkspaceHost {
  return combineHosts(
    layoutLeafIds(tab.layout).map((paneId) =>
      workspacePaneHost(paneId, tab, sessions),
    ),
  );
}

export function isRemoteBrowserOwner(
  pane: BrowserPane,
  sessions: readonly SessionHost[],
): boolean {
  return !!pane.ownerSessionId && sessionHost(pane.ownerSessionId, sessions) !== "local";
}

export function canSplitWorkspaceTab(
  tab: WorkspaceTab,
  sessions: readonly SessionHost[],
): boolean {
  return workspaceTabHost(tab, sessions) === "local";
}

export function canOpenBrowserPane(
  tab: WorkspaceTab,
  pane: BrowserPane,
  sessions: readonly SessionHost[],
): boolean {
  return canSplitWorkspaceTab(tab, sessions) && !isRemoteBrowserOwner(pane, sessions);
}

export function canMoveWorkspacePane(
  tab: WorkspaceTab,
  fromId: string,
  toId: string,
  sessions: readonly SessionHost[],
): boolean {
  const ids = layoutLeafIds(tab.layout);
  return (
    fromId !== toId &&
    ids.includes(fromId) &&
    ids.includes(toId) &&
    canSplitWorkspaceTab(tab, sessions)
  );
}

export function canDragWorkspacePane(
  tab: WorkspaceTab,
  paneId: string,
  sessions: readonly SessionHost[],
): boolean {
  return (
    layoutLeafIds(tab.layout).includes(paneId) &&
    canSplitWorkspaceTab(tab, sessions)
  );
}

export function canPlaceWorkspaceSession(
  tabs: readonly WorkspaceTab[],
  sessions: readonly SessionHost[],
  sessionId: string,
  targetId: string,
): boolean {
  if (sessionId === targetId || !sessions.some((entry) => entry.id === sessionId)) {
    return false;
  }
  const target = tabs.find((tab) => layoutLeafIds(tab.layout).includes(targetId));
  return (
    !!target &&
    sessionHost(sessionId, sessions) === "local" &&
    workspacePaneHost(targetId, target, sessions) === "local" &&
    workspaceTabHost(target, sessions) === "local"
  );
}

export function canPlaceWorkspaceTab(
  tabs: readonly WorkspaceTab[],
  sessions: readonly SessionHost[],
  sourceTabId: string,
  targetId: string,
): boolean {
  const source = tabs.find((tab) => tab.id === sourceTabId);
  const target = tabs.find((tab) => layoutLeafIds(tab.layout).includes(targetId));
  return (
    !!source &&
    !!target &&
    source.id !== target.id &&
    workspaceTabHost(source, sessions) === "local" &&
    workspaceTabHost(target, sessions) === "local"
  );
}

export function canDetachWorkspacePane(
  tabs: readonly WorkspaceTab[],
  paneId: string,
  targetTabId: string,
  sessions: readonly SessionHost[],
): boolean {
  const source = tabs.find((tab) => layoutLeafIds(tab.layout).includes(paneId));
  const target = tabs.find((tab) => tab.id === targetTabId);
  return (
    !!source &&
    !!target &&
    workspaceTabHost(source, sessions) === "local" &&
    workspaceTabHost(target, sessions) === "local"
  );
}
