// FILE: projectFolders.ts
// Purpose: Validate, label, and describe the source folders of a multi-folder
//          project, and grant providers native access to the extra folders.
// Layer: Projects (pure model)

import { isEqualOrInside, pathKey } from "../../../shared/lib/paths";
import {
  REMOTE_PROJECTS_CHANGED,
  remotePath,
  remoteProjectContaining,
} from "../../connections/model/remoteProjects";
import { providerSupportsAdditionalFolders } from "../../providers/model/providerParity";
import { HARNESS_TITLE, type HarnessId } from "../../sessions/model/session";
import { isRemoteProjectPath, normalizeProjectPath } from "./recents";

/** Whether a provider can be granted a project's extra folders at all. A
 * provider that cannot is refused instead of silently losing them. */
export function providerTakesExtraFolders(provider: string): boolean {
  return providerSupportsAdditionalFolders(provider);
}

/** Ordered folder list whose first entry is the primary folder, normalized and
 * deduplicated. A single-folder project yields just its primary path. */
export function projectFolderPaths(
  primary: string,
  additional: readonly string[],
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const path of [primary, ...additional]) {
    const normalized = normalizeProjectPath(path);
    if (!normalized) continue;
    const key = pathKey(normalized);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
  }
  return out;
}

/**
 * Why a chat in a multi-folder project cannot run, or null when it can. Providers that
 * cannot be granted the extra folders are refused instead of silently dropping them.
 * Worktree chats are allowed: the worktree isolates the primary folder while the
 * other folders stay live, and the preamble says so.
 */
export function projectFoldersSessionIssue(input: {
  readonly provider: string;
}): string | null {
  if (!providerTakesExtraFolders(input.provider)) {
    const name = HARNESS_TITLE[input.provider as HarnessId] ?? input.provider;
    return `${name} cannot access a project's additional folders. Use Codex, Claude or Antigravity for this multi-folder project.`;
  }
  return null;
}

function isAbsoluteFolderPath(path: string): boolean {
  return /^(?:\/|[a-z]:[\\/]|\\\\)/i.test(path.trim());
}

function folderName(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

/**
 * Checks an ordered folder list whose first entry is the primary folder. Returns a
 * user-facing problem, or null when every folder is absolute, distinct, and not nested
 * inside another one (a nested folder adds no access its parent does not already grant).
 */
export function findProjectFolderProblem(paths: readonly string[]): string | null {
  if (paths.length === 0) return "Add at least one folder.";
  for (const path of paths) {
    if (!isAbsoluteFolderPath(path)) return `Use an absolute path: ${path}`;
  }
  for (let outer = 0; outer < paths.length; outer += 1) {
    for (let inner = outer + 1; inner < paths.length; inner += 1) {
      const left = paths[outer]!;
      const right = paths[inner]!;
      if (pathKey(left) === pathKey(right)) {
        return `${folderName(right)} is already in this project.`;
      }
      if (isEqualOrInside(right, left)) {
        return `${folderName(right)} is inside ${folderName(left)}. Add only one of them.`;
      }
      if (isEqualOrInside(left, right)) {
        return `${folderName(left)} is inside ${folderName(right)}. Add only one of them.`;
      }
    }
  }
  return null;
}

/** Shortest distinct trailing path for each folder: `api`, or `server/api` when two are named `api`. */
export function deriveProjectFolderLabels(paths: readonly string[]): string[] {
  const segments = paths.map((path) => path.replace(/\\/g, "/").split("/").filter(Boolean));
  const labels = segments.map(
    (parts, index) => parts[parts.length - 1] ?? paths[index]!,
  );
  for (let depth = 2; depth <= 8; depth += 1) {
    const counts = new Map<string, number>();
    for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
    let changed = false;
    labels.forEach((label, index) => {
      const parts = segments[index]!;
      if ((counts.get(label) ?? 0) > 1 && parts.length >= depth) {
        labels[index] = parts.slice(-depth).join("/");
        changed = true;
      }
    });
    if (!changed) break;
  }
  return labels;
}

/**
 * Ambient context for a multi-folder project, prefixed to the provider input like the
 * project instructions. Null for a single-folder project.
 */
export function buildProjectFoldersPreamble(input: {
  readonly primaryFolder: string;
  readonly additionalFolders: readonly string[];
  /** The project's primary folder when `primaryFolder` is a worktree of it. */
  readonly worktreeOf?: string | null;
}): string | null {
  if (input.additionalFolders.length === 0) return null;
  const paths = [input.primaryFolder, ...input.additionalFolders];
  const labels = deriveProjectFolderLabels(paths);
  const worktreeOf = input.worktreeOf?.trim() ? input.worktreeOf : null;
  return [
    "<project_folders>",
    "This project spans several folders. You can read and edit all of them:",
    ...paths.map((path, index) => {
      if (index !== 0) return `- ${labels[index]}: ${path}`;
      return `- ${labels[index]}: ${path} ${
        worktreeOf ? `(primary, worktree of ${worktreeOf})` : "(primary)"
      }`.replace(" :", ":");
    }),
    ...(worktreeOf
      ? [
          "Edit the primary folder only inside its worktree path above, never in the original checkout. The other folders are not isolated: edits there apply directly.",
        ]
      : []),
    "Use absolute paths for files outside the primary folder.",
    "</project_folders>",
  ].join("\n");
}

const STORAGE_KEY = "vibegrid.projectFolders.v1";
const CHANGE_EVENT = "vibegrid:project-folders-changed";

type FoldersStore = Record<string, string[]>;

function readStore(): FoldersStore {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const store: FoldersStore = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue;
      const folders: string[] = [];
      const seen = new Set<string>();
      for (const item of value) {
        if (typeof item !== "string" || !item.trim()) continue;
        const normalized = normalizeProjectPath(item);
        const folderKey = pathKey(normalized);
        if (seen.has(folderKey)) continue;
        seen.add(folderKey);
        folders.push(normalized);
      }
      if (folders.length > 0) store[key] = folders;
    }
    return store;
  } catch {
    return {};
  }
}

function writeStore(store: FoldersStore): void {
  try {
    if (Object.keys(store).length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    /* storage unavailable */
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

let cachedSnapshot: FoldersStore | null = null;
const folderSnapshots = new Map<string, readonly string[]>();

function invalidateSnapshots(): void {
  cachedSnapshot = null;
  folderSnapshots.clear();
}

if (typeof window !== "undefined") {
  window.addEventListener(CHANGE_EVENT, invalidateSnapshots);
  // A remote project's folders live on the host, so a refreshed project entry
  // is a folder change too.
  window.addEventListener(REMOTE_PROJECTS_CHANGED, invalidateSnapshots);
  window.addEventListener("storage", invalidateSnapshots);
}

function getSnapshot(): FoldersStore {
  if (!cachedSnapshot) cachedSnapshot = readStore();
  return cachedSnapshot;
}

/**
 * A remote project's extra folders as rail keys under that machine, so every
 * view that already understands `remote://` paths — the explorer's extra roots,
 * folder labels, the session preamble — works unchanged.
 */
export function remoteFolderKeys(cwd: string): string[] {
  // A tab can be aimed at a worktree of the project, which is still the same
  // project and keeps the same folders.
  const project = remoteProjectContaining(cwd);
  if (!project) return [];
  return (project.folders ?? []).map((folder) =>
    remotePath(project.environmentId, folder),
  );
}

/** Additional folders saved for one project, excluding its primary folder.
 * A project on another computer answers from the host's own list. */
export function loadProjectFolders(cwd: string): string[] {
  if (isRemoteProjectPath(cwd)) return remoteFolderKeys(cwd);
  return [...(getSnapshot()[pathKey(cwd)] ?? [])];
}

/** Stable per-project array for useSyncExternalStore; a new reference only
 * appears once the folders actually change. */
export function projectFoldersSnapshot(cwd: string): readonly string[] {
  const key = pathKey(cwd);
  let snapshot = folderSnapshots.get(key);
  if (!snapshot) {
    snapshot = loadProjectFolders(cwd);
    folderSnapshots.set(key, snapshot);
  }
  return snapshot;
}

export function subscribeProjectFolders(onChange: () => void): () => void {
  const listener = () => {
    invalidateSnapshots();
    onChange();
  };
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener(REMOTE_PROJECTS_CHANGED, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener(REMOTE_PROJECTS_CHANGED, listener);
    window.removeEventListener("storage", listener);
  };
}

/** Validates and saves the additional folders, returning the normalized list.
 * Throws the user-facing problem when a folder is relative, nested, or repeated.
 * An empty list removes the project's entry. */
export function saveProjectFolders(
  cwd: string,
  additional: readonly string[],
): string[] {
  const problem = findProjectFolderProblem([cwd, ...additional]);
  if (problem) throw new Error(problem);
  const folders = projectFolderPaths(cwd, additional).slice(1);
  const store = { ...getSnapshot() };
  const key = pathKey(cwd);
  if (folders.length > 0) store[key] = folders;
  else delete store[key];
  cachedSnapshot = store;
  writeStore(store);
  return folders;
}

export function clearProjectFolders(cwd: string): void {
  const key = pathKey(cwd);
  const store = { ...getSnapshot() };
  if (!(key in store)) return;
  delete store[key];
  cachedSnapshot = store;
  writeStore(store);
}

/** Follow a project rename so its folders are not orphaned. */
export function rebaseProjectFolders(from: string, to: string): void {
  const fromKey = pathKey(from);
  const toKey = pathKey(to);
  if (fromKey === toKey) return;
  const store = { ...getSnapshot() };
  if (!(fromKey in store)) return;
  store[toKey] = store[fromKey]!;
  delete store[fromKey];
  cachedSnapshot = store;
  writeStore(store);
}