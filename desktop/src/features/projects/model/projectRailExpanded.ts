// FILE: projectRailExpanded.ts
// Purpose: Which projects in the rail show their chats, kept between launches.
//          No stored entry means "expanded only while the project is active".
// Layer: Projects (pure model)

import { useEffect, useState } from "react";
import { pathKey } from "../../../shared/lib/paths";

const STORAGE_KEY = "vibegrid.projectRailExpanded";
const CHANGE_EVENT = "vibegrid:project-rail-expanded-changed";

export type ProjectRailExpanded = Record<string, boolean>;

export function loadProjectRailExpanded(): ProjectRailExpanded {
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "{}",
    );
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const out: ProjectRailExpanded = {};
    for (const [path, expanded] of Object.entries(parsed)) {
      if (path && typeof expanded === "boolean") out[pathKey(path)] = expanded;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveProjectRailExpanded(value: ProjectRailExpanded): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    /* storage unavailable */
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }
}

export function subscribeProjectRailExpanded(listener: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}

export function isProjectRailExpanded(
  value: ProjectRailExpanded,
  path: string,
  activeCwd: string,
): boolean {
  const stored = value[pathKey(path)];
  if (stored !== undefined) return stored;
  return (
    !!activeCwd && activeCwd !== "~" && pathKey(activeCwd) === pathKey(path)
  );
}

export function pruneProjectRailExpanded(
  value: ProjectRailExpanded,
  knownPaths: Iterable<string>,
): ProjectRailExpanded {
  const known = new Set([...knownPaths].map(pathKey));
  const out: ProjectRailExpanded = {};
  for (const [path, expanded] of Object.entries(value)) {
    if (known.has(path)) out[path] = expanded;
  }
  return out;
}

export function useProjectRailExpanded(
  activeCwd: string,
  knownPaths: readonly string[],
): {
  isExpanded: (path: string) => boolean;
  toggle: (path: string) => void;
  expand: (path: string) => void;
  collapse: (path: string) => void;
} {
  const [value, setValue] = useState(loadProjectRailExpanded);
  useEffect(
    () =>
      subscribeProjectRailExpanded(() =>
        setValue(loadProjectRailExpanded()),
      ),
    [],
  );
  const write = (next: ProjectRailExpanded) => {
    const pruned = pruneProjectRailExpanded(next, knownPaths);
    setValue(pruned);
    saveProjectRailExpanded(pruned);
  };
  const isExpanded = (path: string) =>
    isProjectRailExpanded(value, path, activeCwd);
  return {
    isExpanded,
    toggle: (path) => write({ ...value, [pathKey(path)]: !isExpanded(path) }),
    expand: (path) => write({ ...value, [pathKey(path)]: true }),
    collapse: (path) => write({ ...value, [pathKey(path)]: false }),
  };
}
