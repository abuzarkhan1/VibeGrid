import { composerSeedForAddToChat, type AddToChatMode } from "./quoteDraft";
import { newDefaultSession, newSessionLike, type Session } from "./session";
import {
  focusedFileTab,
  leafIds,
  newTab,
  type WorkspaceTab,
} from "../../workspace/model/layout";
import {
  focusedWorkspaceTabCwd,
  openAddToChatSessionPane,
} from "../../workspace/model/workspaceTabGroups";

export type AddChatToWorkspaceResult = {
  sessions: Session[];
  tabs: WorkspaceTab[];
  activeTabId: string;
  sessionId: string;
};

export function applyAddToChatRequest({
  sessions,
  tabs,
  activeTabId,
  projectCwd,
  fallbackCwd,
  defaultRuntimeMode,
  text,
  mode = "quote",
}: {
  sessions: readonly Session[];
  tabs: readonly WorkspaceTab[];
  activeTabId?: string | null;
  projectCwd: string;
  fallbackCwd?: string;
  defaultRuntimeMode?: Session["runtimeMode"];
  text: string;
  mode?: AddToChatMode;
}): AddChatToWorkspaceResult | null {
  const composerSeed = composerSeedForAddToChat(text, mode);
  if (!composerSeed) return null;

  let currentSessions = sessions;
  let currentTabs = tabs;
  let tab =
    currentTabs.find((entry) => entry.id === activeTabId) ?? currentTabs[0];
  let createdSession: Session | undefined;

  if (!tab) {
    const donor = sessions[sessions.length - 1];
    createdSession = {
      ...newSessionLike(donor, projectCwd),
      composerSeed,
    };
    tab = newTab(createdSession.id);
    currentSessions = [...currentSessions, createdSession];
    currentTabs = [...currentTabs, tab];
  }

  const mountedSessionIds = new Set(
    currentSessions.map((session) => session.id),
  );
  if (
    !createdSession &&
    leafIds(tab.layout).some((id) => mountedSessionIds.has(id))
  ) {
    return null;
  }

  const cwd =
    focusedWorkspaceTabCwd(tab, currentSessions) ??
    fallbackCwd ??
    projectCwd;
  const file = focusedFileTab(tab);
  const session = createdSession ?? {
    ...newDefaultSession(cwd, defaultRuntimeMode),
    ...(file?.projectCwd ? { worktreeCwd: file.cwd } : {}),
    composerSeed,
  };

  let nextTab: WorkspaceTab;
  if (createdSession) {
    nextTab = tab;
  } else {
    const openedTab = openAddToChatSessionPane({
      tab,
      sessions,
      sessionId: session.id,
    });
    if (!openedTab) return null;
    nextTab = openedTab;
  }

  return {
    sessions: createdSession
      ? [...currentSessions]
      : [...currentSessions, session],
    tabs: createdSession
      ? [...currentTabs]
      : currentTabs.map((entry) => (entry.id === tab!.id ? nextTab : entry)),
    activeTabId: tab.id,
    sessionId: session.id,
  };
}
