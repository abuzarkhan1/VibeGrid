import { pathKey } from "../../../shared/lib/paths";
import type { SidebarTabId } from "./appearance";

const KEY = "vibegrid.projectSidebarTabs.v1";

type ProjectSidebarTab = SidebarTabId;
type StoredTabs = Record<string, ProjectSidebarTab>;

// Stored values may predate the rail carrying sessions and the Environment
// card moving out of the dock; both retired ids read back as Explorer.
function storedTab(value: unknown): ProjectSidebarTab | null {
  if (value === "sessions" || value === "environment") return "files";
  if (value === "files" || value === "changes") return value;
  return null;
}

function readAll(): StoredTabs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return {};
    const out: StoredTabs = {};
    for (const [project, tab] of Object.entries(parsed)) {
      const known = storedTab(tab);
      if (known) out[project] = known;
    }
    return out;
  } catch {
    return {};
  }
}

function writeAll(tabs: StoredTabs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(tabs));
  } catch {
    // private mode / quota
  }
}

export function loadProjectSidebarTab(project: string): ProjectSidebarTab {
  const saved = readAll()[pathKey(project)];
  return saved ?? "files";
}

export function saveProjectSidebarTab(
  project: string,
  tab: SidebarTabId,
): void {
  if (project === "~" || storedTab(tab) === null) return;
  writeAll({ ...readAll(), [pathKey(project)]: tab });
}

export function clearProjectSidebarTab(project: string): void {
  const tabs = readAll();
  const key = pathKey(project);
  if (!Object.prototype.hasOwnProperty.call(tabs, key)) return;
  delete tabs[key];
  writeAll(tabs);
}

export function rebaseProjectSidebarTab(from: string, to: string): void {
  const oldKey = pathKey(from);
  const newKey = pathKey(to);
  if (oldKey === newKey) return;
  const tabs = readAll();
  if (!Object.prototype.hasOwnProperty.call(tabs, oldKey)) return;
  tabs[newKey] = tabs[oldKey];
  delete tabs[oldKey];
  writeAll(tabs);
}
