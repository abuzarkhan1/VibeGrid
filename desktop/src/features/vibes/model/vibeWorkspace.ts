import { newSession, type Session } from "../../sessions/model/session";
import {
  closeLeaf,
  leafIds,
  newTab,
  type WorkspaceTab,
} from "../../workspace/model/layout";
import { workspaceTabCwd } from "../../workspace/model/workspaceTabGroups";
import { sameProjectPath } from "../../projects/model/recents";
import {
  findVibe,
  isVibeSession,
  vibeForSession,
  saveVibeSessionId,
} from "./vibe";
import { forgetAgentContext } from "./vibeFiles";
import { forgetVibeRotation } from "./vibeRotation";

const openingMonos = new Map<string, Promise<Session | undefined>>();

export function ensureVibeSession(
  monoId: string,
  host: {
    home(): Promise<string>;
    load(id: string): Promise<Session | null | undefined>;
    create(cwd: string): Session;
    add(session: Session): void;
  },
): Promise<Session | undefined> {
  const pending = openingMonos.get(monoId);
  if (pending) return pending;
  const opening = loadMonoSession(monoId, host).finally(() => {
    if (openingMonos.get(monoId) === opening) openingMonos.delete(monoId);
  });
  openingMonos.set(monoId, opening);
  return opening;
}

async function loadMonoSession(
  monoId: string,
  host: Parameters<typeof ensureVibeSession>[1],
): Promise<Session | undefined> {
  const mono = findVibe(monoId);
  if (!mono) return undefined;
  if (mono.sessionId) {
    const existing = await host.load(mono.sessionId);
    if (existing) return existing;
  }
  const home = await host.home();
  if (!findVibe(monoId)) return undefined;
  const session: Session = { ...host.create(home), runtimeMode: "auto" };
  saveVibeSessionId(monoId, session.id);
  host.add(session);
  return session;
}

export async function resetVibeSession(
  current: Session,
  host: {
    stop(id: string): Promise<Session | undefined>;
    remove(session: Session): Promise<void>;
    replace(session: Session): void;
  },
): Promise<Session> {
  const monoId = vibeForSession(current.id)?.id;
  const stopped = (await host.stop(current.id)) ?? current;
  const fresh = newSession(
    stopped.harness,
    stopped.cwd,
    stopped.model,
    stopped.runtimeMode,
    stopped.modelSettings,
  );
  await host.remove(stopped);
  forgetAgentContext(current.id);
  forgetVibeRotation(current.id);
  if (monoId) saveVibeSessionId(monoId, fresh.id);
  host.replace(fresh);
  return fresh;
}

export function detachVibeTabs(
  tabs: WorkspaceTab[],
  sessions: Session[],
  activeTabId: string,
  fallbackCwd: string,
  createSession: (cwd: string) => Session,
) {
  let changed = false;
  const removedProjects = new Set<string>();
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  const agentViewId =
    activeTab && isVibeSession(activeTab.focusedId)
      ? activeTab.focusedId
      : undefined;
  const regularTabs: WorkspaceTab[] = [];
  for (const tab of tabs) {
    const agentIds = leafIds(tab.layout).filter(isVibeSession);
    if (agentIds.length === 0) {
      regularTabs.push(tab);
      continue;
    }
    changed = true;
    const cwd = workspaceTabCwd(tab, sessions) ?? fallbackCwd;
    let remaining: WorkspaceTab | null = tab;
    for (const id of agentIds) {
      if (remaining) remaining = closeLeaf(remaining, id);
    }
    if (remaining) regularTabs.push(remaining);
    else removedProjects.add(cwd);
  }
  if (!changed) return undefined;

  const addedSessions: Session[] = [];
  for (const cwd of removedProjects) {
    if (
      regularTabs.some((tab) => {
        const project = workspaceTabCwd(tab, sessions);
        return project && sameProjectPath(project, cwd);
      })
    )
      continue;
    const session = createSession(cwd);
    addedSessions.push(session);
    regularTabs.push(newTab(session.id));
  }
  const activeCwd = activeTab
    ? (workspaceTabCwd(activeTab, sessions) ?? fallbackCwd)
    : fallbackCwd;
  const allSessions = [...sessions, ...addedSessions];
  const nextActive =
    regularTabs.find((tab) => tab.id === activeTabId) ??
    regularTabs.find((tab) => {
      const cwd = workspaceTabCwd(tab, allSessions);
      return cwd && sameProjectPath(cwd, activeCwd);
    }) ??
    regularTabs[0];
  return {
    tabs: regularTabs,
    addedSessions,
    activeTabId: nextActive.id,
    agentViewId,
  };
}
