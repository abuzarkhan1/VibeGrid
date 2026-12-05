import {
  ChevronDown,
  ChevronRight,
  Clock,
  CloudUpload,
  FilePlus,
  FolderPlus,
  ListBullet,
  DashboardSquare,
  LoaderCircle,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "../../../shared/ui/icons";
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { FileTypeIcon } from "../../files/ui/FileTypeIcon";
import {
  DEFAULT_EXPANDED_DIRECTORIES,
  DEFAULT_LIBRARY_SORT,
  flattenLibraryRows,
  librarySyncState,
  nextLibrarySort,
  pushRetryPending,
  toggleLibraryDirectory,
  type LibraryCommit,
  type LibrarySortKey,
  type LibraryTypeFilter,
  type LibraryViewMode,
} from "../model/library";
import { useLibrary } from "../model/useLibrary";

const TYPE_FILTERS: { value: LibraryTypeFilter; label: string }[] = [
  { value: "all", label: "All types" },
  { value: "documents", label: "Documents" },
  { value: "images", label: "Images" },
  { value: "code", label: "Code" },
  { value: "other", label: "Other" },
];

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatModified(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function parentOf(relativePath: string): string {
  const slash = relativePath.lastIndexOf("/");
  return slash === -1 ? "" : relativePath.slice(0, slash);
}

const iconButton =
  "flex h-6 w-6 items-center justify-center rounded-md text-content/60 hover:bg-content/10 hover:text-content";

export function LibraryPanel({ cwd }: { cwd: string }) {
  const [query, setQuery] = useState("");
  const library = useLibrary(cwd, true, query);
  const [viewMode, setViewMode] = useState<LibraryViewMode>("list");
  const [sort, setSort] = useState(DEFAULT_LIBRARY_SORT);
  const [typeFilter, setTypeFilter] = useState<LibraryTypeFilter>("all");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(DEFAULT_EXPANDED_DIRECTORIES);
  const [historyTarget, setHistoryTarget] = useState<string | null>(null);
  const [commits, setCommits] = useState<readonly LibraryCommit[]>([]);
  const [renaming, setRenaming] = useState<{ path: string; value: string } | null>(null);
  const [creating, setCreating] = useState<{ kind: "file" | "folder"; value: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [editingRemote, setEditingRemote] = useState<string | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);

  const rows = useMemo(
    () =>
      flattenLibraryRows({
        entriesByDir: library.entriesByDir,
        expandedDirectories: expanded,
        sort,
        typeFilter,
        query,
        searchEntries: library.searchEntries,
      }),
    [library.entriesByDir, library.searchEntries, expanded, sort, typeFilter, query],
  );

  const syncState = librarySyncState(library.status);
  const retryPending = pushRetryPending(library.status, Date.now());
  const pushError = library.status?.lastPushError ?? null;
  const retryLabel = library.status?.retryAt
    ? new Date(library.status.retryAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : "";
  const detail =
    pushError ?? (retryPending ? `Retry at ${retryLabel}` : (library.status?.remoteUrl ?? library.status?.root ?? ""));

  const toggleDir = async (relativePath: string) => {    const isOpen = expanded.has(relativePath);
    setExpanded((current) => toggleLibraryDirectory(current, relativePath));
    if (!isOpen && !library.entriesByDir.has(relativePath)) {
      await library.loadDirectory(relativePath);
    }
  };

  const openHistory = async (relativePath: string) => {
    setHistoryTarget(relativePath);
    setCommits(await library.history(relativePath));
  };

  const submitRename = async () => {
    if (!renaming) return;
    const name = renaming.value.trim();
    const target = renaming.path;
    setRenaming(null);
    if (!name || name === target.slice(parentOf(target) ? parentOf(target).length + 1 : 0)) return;
    const parent = parentOf(target);
    const to = parent ? `${parent}/${name}` : name;
    if (to !== target) await library.rename(target, to);
  };

  const submitCreate = async () => {
    if (!creating) return;
    const name = creating.value.trim();
    const kind = creating.kind;
    setCreating(null);
    if (!name) return;
    if (kind === "folder") await library.mkdir(name);
    else await library.writeFile(name, []);
  };

  const onUpload = async (files: FileList | null) => {
    if (!files) return;
    for (const file of Array.from(files)) {
      const buffer = await file.arrayBuffer();
      await library.writeFile(file.name, Array.from(new Uint8Array(buffer)));
    }
    if (uploadRef.current) uploadRef.current.value = "";
  };

  const submitRemote = async () => {
    if (editingRemote === null) return;
    const url = editingRemote.trim();
    if (!url) return;
    if (await library.setRemote(url)) setEditingRemote(null);
  };

  const sortButton = (key: LibrarySortKey, label: string) => (
    <button
      type="button"
      onClick={() => setSort((current) => nextLibrarySort(current, key))}
      className={`flex h-6 items-center gap-1 rounded-md px-2 text-[11px] ${
        sort.key === key ? "bg-content/10 text-content" : "text-content/60 hover:text-content"
      }`}
    >
      {label}
      {sort.key === key ? (
        <span aria-hidden className="text-[9px]">{sort.direction === "asc" ? "▲" : "▼"}</span>
      ) : null}
    </button>
  );

  return (
    <div className="flex h-full min-h-0 flex-col text-[12px] text-content">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-stroke px-3 py-2">
        <div className="flex h-7 min-w-[160px] flex-1 items-center gap-2 rounded-md border border-stroke bg-content/5 px-2">
          <Search size={13} className="shrink-0 text-content/50" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search library"
            aria-label="Search library"
            className="h-full w-full bg-transparent text-[12px] text-content outline-none placeholder:text-content-muted"
          />
          {query ? (
            <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className={iconButton}>
              <X size={12} />
            </button>
          ) : null}
        </div>
        <select
          value={typeFilter}
          onChange={(event) => setTypeFilter(event.target.value as LibraryTypeFilter)}
          aria-label="Filter by type"
          className="h-7 rounded-md border border-stroke bg-content/5 px-2 text-[11px] text-content outline-none"
        >
          {TYPE_FILTERS.map((filter) => (
            <option key={filter.value} value={filter.value}>
              {filter.label}
            </option>
          ))}
        </select>
        <div className="flex items-center gap-1">
          {sortButton("name", "Name")}
          {sortButton("modifiedAt", "Modified")}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="List view"
            aria-pressed={viewMode === "list"}
            onClick={() => setViewMode("list")}
            className={`${iconButton} ${viewMode === "list" ? "bg-content/10 text-content" : ""}`}
          >
            <ListBullet size={14} />
          </button>
          <button
            type="button"
            aria-label="Grid view"
            aria-pressed={viewMode === "grid"}
            onClick={() => setViewMode("grid")}
            className={`${iconButton} ${viewMode === "grid" ? "bg-content/10 text-content" : ""}`}
          >
            <DashboardSquare size={14} />
          </button>
        </div>
        <div className="ml-auto flex items-center gap-1">
          <button type="button" aria-label="New folder" title="New folder" onClick={() => setCreating({ kind: "folder", value: "" })} className={iconButton}>
            <FolderPlus size={14} />
          </button>
          <button type="button" aria-label="New file" title="New file" onClick={() => setCreating({ kind: "file", value: "" })} className={iconButton}>
            <FilePlus size={14} />
          </button>
          <button type="button" aria-label="Upload files" title="Upload files" onClick={() => uploadRef.current?.click()} className={iconButton}>
            <CloudUpload size={14} />
          </button>
          <button type="button" aria-label="Refresh" title="Refresh" onClick={() => library.load()} className={iconButton}>
            {library.busy ? <LoaderCircle size={14} className="animate-spin" /> : <RefreshCw size={14} />}
          </button>
          <input
            ref={uploadRef}
            type="file"
            multiple
            className="hidden"
            aria-label="Upload files"
            onChange={(event) => void onUpload(event.target.files)}
          />
        </div>
      </div>

      {library.error ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-stroke bg-red-500/10 px-3 py-1.5 text-[11px] text-red-400">
          <span className="flex-1">{library.error}</span>
          <button type="button" aria-label="Dismiss error" onClick={() => library.setError(null)} className={iconButton}>
            <X size={12} />
          </button>
        </div>
      ) : null}

      {library.searchTruncated ? (
        <div
          role="status"
          className="shrink-0 border-b border-stroke bg-content/5 px-3 py-1.5 text-[11px] text-content/60"
        >
          Search results are limited. Refine the query to see more.
        </div>
      ) : null}

      {creating ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-stroke px-3 py-1.5">
          <span className="text-content/60">{creating.kind === "folder" ? "New folder" : "New file"}</span>
          <input
            autoFocus
            value={creating.value}
            onChange={(event) => setCreating({ ...creating, value: event.target.value })}
            onKeyDown={(event: KeyboardEvent) => {
              if (event.key === "Enter") void submitCreate();
              if (event.key === "Escape") setCreating(null);
            }}
            aria-label={creating.kind === "folder" ? "New folder name" : "New file name"}
            className="h-6 flex-1 rounded-md border border-stroke bg-content/5 px-2 text-[12px] outline-none"
          />
          <button type="button" onClick={() => void submitCreate()} className="h-6 rounded-md bg-content/10 px-2 text-[11px] hover:bg-content/20">
            Create
          </button>
          <button type="button" aria-label="Cancel create" onClick={() => setCreating(null)} className={iconButton}>
            <X size={12} />
          </button>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1">
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {rows.length === 0 ? (
            <div className="flex h-full items-center justify-center text-content/40">
              {library.searchBusy
                ? "Searching…"
                : query
                  ? "No matches"
                  : library.busy
                    ? "Loading…"
                    : "Empty library"}
            </div>
          ) : viewMode === "list" ? (
            <ul className="flex flex-col">
              {rows.map(({ entry, depth }) => {
                const isDir = entry.kind === "directory";
                const isOpen = expanded.has(entry.relativePath);
                const isRenaming = renaming?.path === entry.relativePath;
                const isConfirming = confirmDelete === entry.relativePath;
                return (
                  <li key={entry.relativePath}>
                    <div
                      className="group flex h-7 items-center gap-1.5 rounded-md px-1.5 hover:bg-content/5"
                      style={{ paddingLeft: `${depth * 16 + 6}px` }}
                    >
                      {isDir ? (
                        <button
                          type="button"
                          aria-label={isOpen ? `Collapse ${entry.name}` : `Expand ${entry.name}`}
                          onClick={() => void toggleDir(entry.relativePath)}
                          className="flex h-4 w-4 shrink-0 items-center justify-center text-content/50"
                        >
                          {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        </button>
                      ) : (
                        <span className="w-4 shrink-0" />
                      )}
                      <FileTypeIcon name={entry.name} isDir={isDir} isOpen={isOpen} size={15} />
                      {isRenaming ? (
                        <input
                          autoFocus
                          value={renaming.value}
                          onChange={(event) => setRenaming({ path: entry.relativePath, value: event.target.value })}
                          onKeyDown={(event: KeyboardEvent) => {
                            if (event.key === "Enter") void submitRename();
                            if (event.key === "Escape") setRenaming(null);
                          }}
                          onBlur={() => void submitRename()}
                          aria-label={`Rename ${entry.name}`}
                          className="h-5 flex-1 rounded border border-stroke bg-content/5 px-1 text-[12px] outline-none"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => (isDir ? void toggleDir(entry.relativePath) : void openHistory(entry.relativePath))}
                          className="flex-1 truncate text-left text-[12px] text-content"
                        >
                          {entry.name}
                        </button>
                      )}
                      {!isDir && !isRenaming ? (
                        <span className="shrink-0 text-[10px] text-content-muted">{formatSize(entry.sizeBytes)}</span>
                      ) : null}
                      {!isRenaming ? (
                        <span className="hidden shrink-0 text-[10px] text-content-muted sm:block">
                          {formatModified(entry.modifiedAt)}
                        </span>
                      ) : null}
                      {isConfirming ? (
                        <span className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            aria-label={`Confirm delete ${entry.name}`}
                            onClick={() => {
                              setConfirmDelete(null);
                              void library.deleteEntry(entry.relativePath);
                            }}
                            className="h-5 rounded bg-red-500/20 px-1.5 text-[10px] text-red-400"
                          >
                            Delete
                          </button>
                          <button type="button" aria-label="Cancel delete" onClick={() => setConfirmDelete(null)} className={iconButton}>
                            <X size={11} />
                          </button>
                        </span>
                      ) : (
                        <span className="flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100">
                          <button type="button" aria-label={`History of ${entry.name}`} title="History" onClick={() => void openHistory(entry.relativePath)} className={iconButton}>
                            <Clock size={12} />
                          </button>
                          <button
                            type="button"
                            aria-label={`Rename ${entry.name}`}
                            title="Rename"
                            onClick={() => setRenaming({ path: entry.relativePath, value: entry.name })}
                            className={iconButton}
                          >
                            <Pencil size={12} />
                          </button>
                          <button type="button" aria-label={`Delete ${entry.name}`} title="Delete" onClick={() => setConfirmDelete(entry.relativePath)} className={iconButton}>
                            <Trash2 size={12} />
                          </button>
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2">
              {rows.map(({ entry }) => {
                const isDir = entry.kind === "directory";
                return (
                  <button
                    key={entry.relativePath}
                    type="button"
                    onClick={() => (isDir ? void toggleDir(entry.relativePath) : void openHistory(entry.relativePath))}
                    className="flex flex-col items-center gap-1.5 rounded-md border border-stroke p-3 hover:bg-content/5"
                  >
                    <FileTypeIcon name={entry.name} isDir={isDir} isOpen={expanded.has(entry.relativePath)} size={28} />
                    <span className="w-full truncate text-center text-[11px] text-content">{entry.name}</span>
                    {!isDir ? <span className="text-[10px] text-content-muted">{formatSize(entry.sizeBytes)}</span> : null}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {historyTarget !== null ? (
          <div className="flex w-[280px] shrink-0 flex-col border-l border-stroke">
            <div className="flex h-8 shrink-0 items-center gap-2 border-b border-stroke px-3">
              <Clock size={13} className="text-content/60" />
              <span className="flex-1 truncate text-[12px] font-medium">{historyTarget}</span>
              <button type="button" aria-label="Close history" onClick={() => setHistoryTarget(null)} className={iconButton}>
                <X size={13} />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {commits.length === 0 ? (
                <div className="px-1 py-2 text-content-muted">No history</div>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {commits.map((commit) => (
                    <li key={commit.sha} className="rounded-md border border-stroke p-2">
                      <div className="flex items-center gap-2">
                        <code className="shrink-0 text-[10px] text-content-muted">{commit.sha.slice(0, 7)}</code>
                        <span className="flex-1 truncate text-[11px] text-content">{commit.message}</span>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[10px] text-content-muted">
                        <span className="flex-1 truncate">{commit.author}</span>
                        <span className="shrink-0">{formatModified(commit.at)}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void library.restore(historyTarget, commit.sha).then(() => openHistory(historyTarget))}
                        className="mt-1.5 h-6 rounded-md bg-content/10 px-2 text-[10px] text-content hover:bg-content/20"
                      >
                        Restore this version
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : null}
      </div>

      {editingRemote !== null ? (
        <div className="flex shrink-0 items-center gap-2 border-t border-stroke px-3 py-1.5">
          <span className="text-content/60">Remote</span>
          <input
            autoFocus
            value={editingRemote}
            onChange={(event) => setEditingRemote(event.target.value)}
            onKeyDown={(event: KeyboardEvent) => {
              if (event.key === "Enter") void submitRemote();
              if (event.key === "Escape") setEditingRemote(null);
            }}
            placeholder={library.status?.remoteUrl ?? "https:// or git@host:path"}
            aria-label="Library remote URL"
            className="h-6 flex-1 rounded-md border border-stroke bg-content/5 px-2 text-[12px] outline-none placeholder:text-content-muted"
          />
          <button
            type="button"
            onClick={() => void submitRemote()}
            className="h-6 rounded-md bg-content/10 px-2 text-[11px] hover:bg-content/20"
          >
            Save
          </button>
          <button type="button" aria-label="Cancel remote" onClick={() => setEditingRemote(null)} className={iconButton}>
            <X size={12} />
          </button>
        </div>
      ) : null}

      <div className="flex h-7 shrink-0 items-center gap-2 border-t border-stroke px-3 text-[10px] text-content-muted">
        <span
          aria-hidden
          className={`h-1.5 w-1.5 rounded-full ${
            syncState === "failed"
              ? "bg-red-400"
              : syncState === "synced"
                ? "bg-emerald-400"
                : "bg-content/30"
          }`}
        />
        <span className={syncState === "failed" ? "shrink-0 text-red-400" : "shrink-0"}>
          {syncState === "failed"
            ? "Push failed"
            : syncState === "synced"
              ? "Remote configured"
              : "Local library"}
        </span>
        <span
          title={detail}
          className={`min-w-0 flex-1 truncate text-right ${
            pushError ? "text-red-400/80" : "text-content-muted"
          }`}
        >
          {detail}
        </span>
        <button
          type="button"
          onClick={() => setEditingRemote("")}
          className="h-5 shrink-0 rounded px-1.5 text-[10px] text-content/60 hover:bg-content/10 hover:text-content"
        >
          Remote…
        </button>
        <button
          type="button"
          onClick={() => void library.push()}
          disabled={!library.status?.remoteConfigured || library.busy || retryPending}
          title={retryPending ? `Retry available at ${retryLabel}` : "Push to the remote"}
          className="h-5 shrink-0 rounded bg-content/10 px-1.5 text-[10px] text-content hover:bg-content/20 disabled:opacity-40"
        >
          Push Now
        </button>
      </div>
    </div>
  );
}