import { invokeWorkspace } from "../../../platform/tauri/fs";
import { invoke } from "@tauri-apps/api/core";
import { isLocalProject } from "../../projects/model/recents";
import { loadProjectFolders } from "../../projects/model/projectFolders";
import { pathKey, slash } from "../../../shared/lib/paths";

export type ProjectSearchMatch = {
  path: string;
  relative: string;
  line: number;
  column: number;
  preview: string;
};

export type ProjectSearchResult = {
  matches: ProjectSearchMatch[];
  truncated: boolean;
};

export type ProjectSearchOptions = {
  cwd: string;
  query: string;
  caseSensitive?: boolean;
  wholeWord?: boolean;
  regex?: boolean;
  include?: string;
  exclude?: string;
  searchId: string;
};

export type EditorNavigation = {
  line: number;
  column?: number;
};

export type EditorNavigationTarget = EditorNavigation & {
  path: string;
  token: number;
};

export type FileOpenOptions = {
  /** The caller obtained this concrete path from the filesystem or file index. */
  exact?: boolean;
  /** Open as a permanent tab instead of the pane's preview tab. */
  pin?: boolean;
};

export type OpenFileFn = (
  path: string,
  navigation?: EditorNavigation,
  options?: FileOpenOptions,
) => void;

export function normalizeEditorPath(path: string): string {
  return slash(path).replace(/\/+$/, "") || path;
}

export function editorPathsEqual(a: string, b: string): boolean {
  return pathKey(a) === pathKey(b);
}

/** Mirrors the host's per-root match cap, applied to the merged result. */
const MAX_PROJECT_MATCHES = 500;

function searchRoots(cwd: string): string[] {
  return isLocalProject(cwd) ? [cwd, ...loadProjectFolders(cwd)] : [cwd];
}

export async function searchProject(
  options: ProjectSearchOptions,
): Promise<ProjectSearchResult> {
  const roots = searchRoots(options.cwd);
  if (roots.length === 1) {
    return invokeWorkspace<ProjectSearchResult>("search_project", { options });
  }
  const results = await Promise.all(
    roots.map((root) =>
      invokeWorkspace<ProjectSearchResult>("search_project", {
        options: { ...options, cwd: root },
      }),
    ),
  );
  const matches = results.flatMap((result) => result.matches);
  const truncated =
    results.some((result) => result.truncated) ||
    matches.length > MAX_PROJECT_MATCHES;
  return { matches: matches.slice(0, MAX_PROJECT_MATCHES), truncated };
}

export function cancelProjectSearch(
  cwd: string,
  searchId: string,
): Promise<void> {
  // Remote results are discarded by the caller; hosts do not yet expose
  // cancellation for workspace search. Never route their paths to local IPC.
  if (!isLocalProject(cwd)) return Promise.resolve();
  return Promise.all(
    searchRoots(cwd).map((root) =>
      invoke<void>("cancel_project_search", { cwd: root, searchId }),
    ),
  ).then(() => undefined);
}
