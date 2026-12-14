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

export type ProjectSearchFile = {
  path: string;
  relative: string;
};

export type ProjectSearchFileCount = ProjectSearchFile & {
  count: number;
};

export type ProjectSearchMode = "content" | "files_with_matches" | "count";

export type ProjectSearchResult = {
  matches: ProjectSearchMatch[];
  files: ProjectSearchFile[];
  counts: ProjectSearchFileCount[];
  /** Total items for the active mode before paging. */
  total: number;
  /** Distinct matching files across the whole collected result. */
  fileCount: number;
  hasMore: boolean;
  nextOffset: number | null;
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
  mode?: ProjectSearchMode;
  offset?: number;
  limit?: number;
};

/** Mirrors the Rust backend's default page size for every mode. */
export const DEFAULT_PROJECT_SEARCH_LIMIT = 500;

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

type RawProjectSearchResult = Partial<ProjectSearchResult> | null | undefined;

function distinctPaths(result: {
  matches: ProjectSearchMatch[];
  files: ProjectSearchFile[];
  counts: ProjectSearchFileCount[];
}): number {
  const paths = new Set<string>();
  for (const match of result.matches) paths.add(match.path);
  for (const file of result.files) paths.add(file.path);
  for (const entry of result.counts) paths.add(entry.path);
  return paths.size;
}

/**
 * Fills in the full result contract for legacy or partial payloads (older
 * hosts and lightweight test fixtures only return `{ matches, truncated }`).
 */
export function normalizeProjectSearchResult(
  raw: RawProjectSearchResult,
  mode: ProjectSearchMode = "content",
): ProjectSearchResult {
  const matches = Array.isArray(raw?.matches) ? raw!.matches : [];
  const files = Array.isArray(raw?.files) ? raw!.files : [];
  const counts = Array.isArray(raw?.counts) ? raw!.counts : [];
  const computedTotal =
    mode === "content"
      ? matches.length
      : mode === "files_with_matches"
        ? files.length
        : counts.reduce((sum, entry) => sum + entry.count, 0);
  const total =
    typeof raw?.total === "number" ? raw.total : computedTotal;
  const fileCount =
    typeof raw?.fileCount === "number"
      ? raw.fileCount
      : distinctPaths({ matches, files, counts });
  const hasMore = raw?.hasMore === true;
  const nextOffset =
    typeof raw?.nextOffset === "number" ? raw.nextOffset : null;
  return {
    matches,
    files,
    counts,
    total,
    fileCount,
    hasMore,
    nextOffset,
    truncated: raw?.truncated === true,
  };
}

/**
 * Appends a later page to an existing result, keeping the first copy of each
 * item so a root overlap or retried page cannot duplicate rows.
 */
export function appendProjectSearchPage(
  current: ProjectSearchResult,
  next: ProjectSearchResult,
  mode: ProjectSearchMode,
): ProjectSearchResult {
  const seenMatches = new Set(
    current.matches.map((m) => `${m.path}:${m.line}:${m.column}`),
  );
  const matches = [
    ...current.matches,
    ...next.matches.filter((m) => {
      const key = `${m.path}:${m.line}:${m.column}`;
      if (seenMatches.has(key)) return false;
      seenMatches.add(key);
      return true;
    }),
  ];
  const seenFiles = new Set(current.files.map((file) => file.path));
  const files = [
    ...current.files,
    ...next.files.filter((file) => {
      if (seenFiles.has(file.path)) return false;
      seenFiles.add(file.path);
      return true;
    }),
  ];
  const seenCounts = new Set(current.counts.map((entry) => entry.path));
  const counts = [
    ...current.counts,
    ...next.counts.filter((entry) => {
      if (seenCounts.has(entry.path)) return false;
      seenCounts.add(entry.path);
      return true;
    }),
  ];
  return {
    matches: mode === "content" ? matches : [],
    files: mode === "files_with_matches" ? files : [],
    counts: mode === "count" ? counts : [],
    total: next.total,
    fileCount: next.fileCount,
    hasMore: next.hasMore,
    nextOffset: next.nextOffset,
    truncated: next.truncated,
  };
}

/** Indicator copy shared by the palette and the sidebar project search. */
export function projectSearchSummary(
  result: Pick<
    ProjectSearchResult,
    "total" | "fileCount" | "truncated" | "hasMore"
  >,
  mode: ProjectSearchMode,
): string {
  if (result.total <= 0) return "No results";
  let base: string;
  if (mode === "files_with_matches") {
    base = `${result.total} file${result.total === 1 ? "" : "s"}`;
  } else if (mode === "count") {
    base = `${result.total} match${result.total === 1 ? "" : "es"} in ${result.fileCount} file${result.fileCount === 1 ? "" : "s"}`;
  } else {
    base = `${result.total} result${result.total === 1 ? "" : "s"} in ${result.fileCount} file${result.fileCount === 1 ? "" : "s"}`;
  }
  return result.truncated ? `${base} (limited)` : base;
}

function searchRoots(cwd: string): string[] {
  return isLocalProject(cwd) ? [cwd, ...loadProjectFolders(cwd)] : [cwd];
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function mergeMultiRootResults(
  results: ProjectSearchResult[],
  mode: ProjectSearchMode,
  offset: number,
  limit: number,
): ProjectSearchResult {
  const seenMatches = new Set<string>();
  const matches: ProjectSearchMatch[] = [];
  for (const result of results) {
    for (const match of result.matches) {
      const key = `${match.path}:${match.line}:${match.column}`;
      if (seenMatches.has(key)) continue;
      seenMatches.add(key);
      matches.push(match);
    }
  }
  matches.sort(
    (a, b) =>
      compareText(a.relative, b.relative) ||
      a.line - b.line ||
      a.column - b.column ||
      compareText(a.path, b.path),
  );
  const seenFiles = new Set<string>();
  const files: ProjectSearchFile[] = [];
  for (const result of results) {
    for (const file of result.files) {
      if (seenFiles.has(file.path)) continue;
      seenFiles.add(file.path);
      files.push(file);
    }
  }
  files.sort(
    (a, b) =>
      compareText(a.relative, b.relative) || compareText(a.path, b.path),
  );
  const seenCounts = new Set<string>();
  const counts: ProjectSearchFileCount[] = [];
  for (const result of results) {
    for (const entry of result.counts) {
      if (seenCounts.has(entry.path)) continue;
      seenCounts.add(entry.path);
      counts.push(entry);
    }
  }
  counts.sort(
    (a, b) =>
      compareText(a.relative, b.relative) || compareText(a.path, b.path),
  );

  const items: Array<
    ProjectSearchMatch | ProjectSearchFile | ProjectSearchFileCount
  > = mode === "content" ? matches : mode === "files_with_matches" ? files : counts;
  const page = items.slice(offset, offset + limit);
  const total = results.reduce((sum, result) => sum + result.total, 0);
  const fileCount = results.reduce((sum, result) => sum + result.fileCount, 0);
  const hasMore =
    results.some((result) => result.hasMore) ||
    offset + page.length < items.length;
  const nextOffset = hasMore ? offset + page.length : null;
  const truncated = results.some((result) => result.truncated);
  return {
    matches: mode === "content" ? (page as ProjectSearchMatch[]) : [],
    files:
      mode === "files_with_matches" ? (page as ProjectSearchFile[]) : [],
    counts: mode === "count" ? (page as ProjectSearchFileCount[]) : [],
    total,
    fileCount,
    hasMore,
    nextOffset,
    truncated,
  };
}

export async function searchProject(
  options: ProjectSearchOptions,
): Promise<ProjectSearchResult> {
  const mode = options.mode ?? "content";
  const roots = searchRoots(options.cwd);
  if (roots.length === 1) {
    // Single-root requests pass the caller's options through unchanged so
    // callers that omit optional fields keep their exact IPC payload.
    const raw = await invokeWorkspace<ProjectSearchResult>("search_project", {
      options,
    });
    return normalizeProjectSearchResult(raw, mode);
  }
  const offset = options.offset ?? 0;
  const limit = options.limit ?? DEFAULT_PROJECT_SEARCH_LIMIT;
  // Each root returns enough of its prefix to fill the merged page after
  // de-duplication and global sorting.
  const rawResults = await Promise.all(
    roots.map((root) =>
      invokeWorkspace<ProjectSearchResult>("search_project", {
        options: {
          ...options,
          cwd: root,
          offset: 0,
          limit: offset + limit,
        },
      }),
    ),
  );
  const results = rawResults.map((raw) =>
    normalizeProjectSearchResult(raw, mode),
  );
  return mergeMultiRootResults(results, mode, offset, limit);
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
