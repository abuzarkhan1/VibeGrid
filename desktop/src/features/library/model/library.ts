// Pure helpers for the Library panel — sort/filter/flatten of the per-directory
// entry listing the `library_*` commands return. Framework-free so the display
// order is unit-tested without React or the host.
export type LibraryKind = "file" | "directory";

export type LibraryEntry = {
  name: string;
  relativePath: string;
  kind: LibraryKind;
  sizeBytes: number;
  modifiedAt: string;
};

export type LibrarySearchResult = {
  entries: readonly LibraryEntry[];
  truncated: boolean;
};

export type LibraryCommit = {
  sha: string;
  message: string;
  at: string;
  author: string;
};

export type LibraryStatus = {
  root: string;
  remoteConfigured: boolean;
  /** The origin URL with any credentials replaced by `***`. */
  remoteUrl: string | null;
  lastPushAt: string | null;
  lastPushError: string | null;
  /** Earliest time a push may be retried after repeated failures. */
  retryAt: string | null;
};

export type LibrarySyncState = "local" | "synced" | "failed";

export function librarySyncState(status: LibraryStatus | null): LibrarySyncState {
  if (!status?.remoteConfigured) return "local";
  if (status.lastPushError) return "failed";
  return "synced";
}

// Manual retries and the post-mutation auto push both honor the same window.
export function pushRetryPending(status: LibraryStatus | null, nowMs: number): boolean {
  if (!status?.retryAt) return false;
  const retryAt = Date.parse(status.retryAt);
  return Number.isFinite(retryAt) && retryAt > nowMs;
}

export type LibraryViewMode = "list" | "grid";
export type LibraryTypeFilter = "all" | "documents" | "images" | "code" | "other";
export type LibrarySortKey = "name" | "modifiedAt";
export type LibrarySortDirection = "asc" | "desc";

export type LibrarySortState = {
  readonly key: LibrarySortKey;
  readonly direction: LibrarySortDirection;
};

export const DEFAULT_LIBRARY_SORT: LibrarySortState = { key: "name", direction: "asc" };

export type LibraryRow = {
  readonly entry: LibraryEntry;
  readonly depth: number;
};

// The Material icon pack loads asynchronously, so buckets are derived from the
// extension directly rather than the icon table; the categories match the icons
// rows render (documents / images / code / other).
const IMAGE_EXTENSIONS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg", "avif", "tiff",
]);
const DOCUMENT_EXTENSIONS = new Set([
  "pdf", "txt", "md", "markdown", "mdx", "rtf", "doc", "docx", "odt", "pages",
  "xls", "xlsx", "csv", "ods", "ppt", "pptx", "odp", "key", "epub",
]);
const CODE_EXTENSIONS = new Set([
  "ts", "tsx", "js", "jsx", "mjs", "cjs", "json", "jsonc", "py", "rs", "php",
  "java", "c", "h", "cpp", "cc", "cxx", "hpp", "cs", "go", "rb", "vue", "svelte",
  "sh", "bash", "zsh", "fish", "toml", "yaml", "yml", "xml", "html", "htm",
  "css", "scss", "sass", "less", "sql", "swift", "kt", "kts", "lua", "pl", "r",
  "scala", "hs", "elm", "clj", "ex", "exs", "dart", "gradle", "groovy", "tf",
  "proto", "graphql", "gql", "ini", "cfg", "conf", "env", "lock",
]);

function extensionOf(name: string): string {
  const lower = name.toLowerCase();
  const dot = lower.lastIndexOf(".");
  if (dot <= 0 || dot === lower.length - 1) return "";
  return lower.slice(dot + 1);
}

export function libraryEntryTypeBucket(
  entry: Pick<LibraryEntry, "name" | "kind">,
): Exclude<LibraryTypeFilter, "all"> {
  if (entry.kind === "directory") return "other";
  const ext = extensionOf(entry.name);
  if (IMAGE_EXTENSIONS.has(ext)) return "images";
  if (DOCUMENT_EXTENSIONS.has(ext)) return "documents";
  if (CODE_EXTENSIONS.has(ext)) return "code";
  return "other";
}

// Name/directory-first compare, mirroring the core listing order so an untouched
// column keeps directories above files.
export function compareLibraryEntries(
  a: LibraryEntry,
  b: LibraryEntry,
  sort: LibrarySortState,
): number {
  const direction = sort.direction === "asc" ? 1 : -1;
  const primary =
    sort.key === "name" ? a.name.localeCompare(b.name) : a.modifiedAt.localeCompare(b.modifiedAt);
  if (primary !== 0) return primary * direction;
  return a.name.localeCompare(b.name);
}

export function sortLibraryEntries(
  entries: readonly LibraryEntry[],
  sort: LibrarySortState,
): LibraryEntry[] {
  const directories = entries.filter((entry) => entry.kind === "directory");
  const files = entries.filter((entry) => entry.kind !== "directory");
  return [
    ...directories.slice().sort((a, b) => compareLibraryEntries(a, b, sort)),
    ...files.slice().sort((a, b) => compareLibraryEntries(a, b, sort)),
  ];
}

export function entryMatchesLibraryFilters(
  entry: LibraryEntry,
  filter: { readonly typeFilter: LibraryTypeFilter; readonly query: string },
): boolean {
  const query = filter.query.trim().toLowerCase();
  if (query.length > 0 && !entry.relativePath.toLowerCase().includes(query)) return false;
  if (filter.typeFilter !== "all" && entry.kind === "file") {
    if (libraryEntryTypeBucket(entry) !== filter.typeFilter) return false;
  }
  return true;
}

// Click-to-sort: same key flips direction, a new key starts ascending.
export function nextLibrarySort(current: LibrarySortState, key: LibrarySortKey): LibrarySortState {
  if (current.key !== key) return { key, direction: "asc" };
  return { key, direction: current.direction === "asc" ? "desc" : "asc" };
}

export function toggleLibraryDirectory(
  expanded: ReadonlySet<string>,
  relativePath: string,
): ReadonlySet<string> {
  const next = new Set(expanded);
  if (next.has(relativePath)) next.delete(relativePath);
  else next.add(relativePath);
  return next;
}

// Directory contents keyed by directory relative path ("" is the root).
export type LibraryEntriesByDirectory = ReadonlyMap<string, readonly LibraryEntry[]>;

type FlattenLibraryInput = {
  readonly entriesByDir: LibraryEntriesByDirectory;
  readonly expandedDirectories: ReadonlySet<string>;
  readonly sort: LibrarySortState;
  readonly typeFilter: LibraryTypeFilter;
  readonly query: string;
  /** Completed host search matches; unloaded ancestors are synthesized below. */
  readonly searchEntries?: readonly LibraryEntry[];
};

function parentDirectory(relativePath: string): string {
  const slash = relativePath.lastIndexOf("/");
  return slash === -1 ? "" : relativePath.slice(0, slash);
}

function searchTree(entries: readonly LibraryEntry[]): LibraryEntriesByDirectory {
  const byPath = new Map<string, LibraryEntry>();
  for (const entry of entries) {
    const segments = entry.relativePath.split("/");
    if (segments.some((segment) => segment.length === 0 || segment === "." || segment === "..")) {
      continue;
    }
    let path = "";
    for (const segment of segments.slice(0, -1)) {
      path = path ? `${path}/${segment}` : segment;
      if (!byPath.has(path)) {
        byPath.set(path, {
          name: segment,
          relativePath: path,
          kind: "directory",
          sizeBytes: 0,
          modifiedAt: "",
        });
      }
    }
    byPath.set(entry.relativePath, entry);
  }

  const tree = new Map<string, LibraryEntry[]>();
  for (const entry of byPath.values()) {
    const parent = parentDirectory(entry.relativePath);
    const siblings = tree.get(parent) ?? [];
    siblings.push(entry);
    tree.set(parent, siblings);
  }
  return tree;
}

function flattenInto(
  rows: LibraryRow[],
  dirPath: string,
  depth: number,
  input: FlattenLibraryInput,
): void {
  const entries = input.entriesByDir.get(dirPath);
  if (!entries) return;
  const searching = input.query.trim().length > 0;
  const filtering = input.typeFilter !== "all";
  for (const entry of sortLibraryEntries(entries, input.sort)) {
    if (entry.kind === "directory") {
      // Descend when expanded, or when a search/type filter is active so matching
      // (loaded) descendants still surface.
      const descend = searching || filtering || input.expandedDirectories.has(entry.relativePath);
      const childRows: LibraryRow[] = [];
      if (descend) flattenInto(childRows, entry.relativePath, depth + 1, input);
      // Under a type filter a directory is only a container: show it iff it yields
      // visible children. While searching, also keep directories whose name matches.
      const visible = filtering
        ? childRows.length > 0
        : searching
          ? entryMatchesLibraryFilters(entry, input) || childRows.length > 0
          : true;
      if (visible) {
        rows.push({ entry, depth });
        rows.push(...childRows);
      }
      continue;
    }
    if (entryMatchesLibraryFilters(entry, input)) rows.push({ entry, depth });
  }
}

// Flatten the loaded tree, or the completed on-demand host search when one is
// supplied for a non-empty query. Search matches can therefore include folders
// that have never been listed by the per-directory cache.
export function flattenLibraryRows(input: FlattenLibraryInput): LibraryRow[] {
  const rows: LibraryRow[] = [];
  const searching = input.query.trim().length > 0;
  const source =
    searching && input.searchEntries !== undefined
      ? searchTree(input.searchEntries)
      : input.entriesByDir;
  flattenInto(rows, "", 0, { ...input, entriesByDir: source });
  return rows;
}

// The seeded folder is expanded by default so first-open shows the structure.
export const DEFAULT_EXPANDED_DIRECTORIES: ReadonlySet<string> = new Set(["Artifacts"]);