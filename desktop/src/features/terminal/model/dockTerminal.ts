import { normalizeProjectPath } from "../../projects/model/recents";
import { defaultTerminalTitle } from "./terminalTab";

export type DockTerminalTab = {
  id: string;
  cwd: string;
  title: string;
};

export type DockTerminalState = {
  tabs: DockTerminalTab[];
  activeId: string | null;
};

export const DOCK_TERMINALS_KEY = "vibegrid.dockTerminals";

export function emptyDockTerminals(): DockTerminalState {
  return { tabs: [], activeId: null };
}

export function activeDockTerminalId(state: DockTerminalState): string | null {
  return state.tabs.some((tab) => tab.id === state.activeId)
    ? state.activeId
    : null;
}

export function addDockTerminal(
  state: DockTerminalState,
  cwd: string,
): DockTerminalState {
  const tab: DockTerminalTab = {
    id: crypto.randomUUID(),
    cwd,
    title: nextTitle(state.tabs, cwd),
  };
  return { tabs: [...state.tabs, tab], activeId: tab.id };
}

export function closeDockTerminal(
  state: DockTerminalState,
  id: string,
): DockTerminalState {
  const index = state.tabs.findIndex((tab) => tab.id === id);
  if (index < 0) return state;
  const tabs = state.tabs.filter((tab) => tab.id !== id);
  if (tabs.length === 0) return emptyDockTerminals();
  const activeId =
    state.activeId === id
      ? tabs[Math.min(index, tabs.length - 1)].id
      : state.activeId;
  return { tabs, activeId };
}

export function selectDockTerminal(
  state: DockTerminalState,
  id: string,
): DockTerminalState {
  if (!state.tabs.some((tab) => tab.id === id) || state.activeId === id) {
    return state;
  }
  return { ...state, activeId: id };
}

export function loadDockTerminals(projectPath: string): DockTerminalState {
  try {
    const raw = localStorage.getItem(DOCK_TERMINALS_KEY);
    if (!raw) return emptyDockTerminals();
    const byProject = JSON.parse(raw) as Record<string, unknown>;
    const entry = byProject?.[normalizeProjectPath(projectPath)];
    return parseState(entry);
  } catch {
    return emptyDockTerminals();
  }
}

export function saveDockTerminals(
  projectPath: string,
  state: DockTerminalState,
): void {
  try {
    const raw = localStorage.getItem(DOCK_TERMINALS_KEY);
    const byProject = raw
      ? (JSON.parse(raw) as Record<string, unknown>)
      : {};
    byProject[normalizeProjectPath(projectPath)] = state;
    localStorage.setItem(DOCK_TERMINALS_KEY, JSON.stringify(byProject));
  } catch {
    // private mode / quota
  }
}

function nextTitle(tabs: DockTerminalTab[], cwd: string): string {
  const base = defaultTerminalTitle(cwd);
  const taken = new Set(tabs.map((tab) => tab.title));
  if (!taken.has(base)) return base;
  let index = 2;
  while (taken.has(`${base} ${index}`)) index += 1;
  return `${base} ${index}`;
}

function parseState(entry: unknown): DockTerminalState {
  if (!entry || typeof entry !== "object") return emptyDockTerminals();
  const record = entry as { tabs?: unknown; activeId?: unknown };
  if (!Array.isArray(record.tabs)) return emptyDockTerminals();
  const tabs: DockTerminalTab[] = [];
  for (const item of record.tabs) {
    if (!item || typeof item !== "object") return emptyDockTerminals();
    const tab = item as Record<string, unknown>;
    if (
      typeof tab.id !== "string" ||
      typeof tab.cwd !== "string" ||
      typeof tab.title !== "string"
    ) {
      return emptyDockTerminals();
    }
    tabs.push({ id: tab.id, cwd: tab.cwd, title: tab.title });
  }
  if (tabs.length === 0) return emptyDockTerminals();
  const activeId =
    typeof record.activeId === "string" &&
    tabs.some((tab) => tab.id === record.activeId)
      ? record.activeId
      : tabs[0].id;
  return { tabs, activeId };
}
