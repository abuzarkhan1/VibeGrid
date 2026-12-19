import {
  Folder,
  FolderOpen,
  LoaderCircle,
  MessageSquare,
  PenLine,
  Search,
  X,
} from "../../../shared/ui/icons";
import { Modal } from "../../../shared/ui/Modal";
import { keybindingShortcutLabel } from "../../settings/model/settings";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { FileTypeIcon } from "../../files/ui/FileTypeIcon";
import { HarnessIcon } from "../../sessions/ui/HarnessIcon";
import { MatchText } from "../../../shared/ui/MatchText";
import { ProjectLogoIcon } from "../../projects/ui/ProjectLogoIcon";
import { useLockOverscroll } from "../../../shared/hooks/useLockOverscroll";
import {
  conversationRowsFrom,
  flattenGrouped,
  groupHits,
  hitsFromContentMatches,
  hitsFromFileRanks,
  hitsFromFileSearchResults,
  hitsFromSessionSearch,
  mergeHits,
  searchConversationTitles,
  searchRecentProjects,
  searchSessionMessages,
  type AppSearchHit,
  type SearchScope,
} from "../model/appSearch";
import {
  loadProjectFiles,
  peekProjectFiles,
  rankProjectFiles,
  recentOpenedFiles,
} from "../../files/model/fileIndex";
import { prettyCwd, projectName } from "../../../shared/lib/paths";
import { IS_MAC } from "../../../platform/tauri/platform";
import {
  isLocalProject,
  type RecentProject,
} from "../../projects/model/recents";
import {
  appendProjectSearchPage,
  cancelProjectSearch,
  projectSearchSummary,
  searchProject,
  type OpenFileFn,
  type ProjectSearchMode,
  type ProjectSearchResult,
} from "../model/search";
import { SearchModeSelector } from "./SearchModeSelector";
import {
  sessionDisplayTitle,
  type Session,
} from "../../sessions/model/session";
import {
  cancelSessionSearch,
  searchSessions,
  type SessionSummary,
} from "../../sessions/data/sessionStore";

type PaletteScope = SearchScope | "actions";

type ActionHit = {
  id: string;
  kind: "action";
  title: string;
  icon: typeof PenLine;
  shortcut?: string | null;
  run: () => void;
};

type PaletteHit = AppSearchHit | ActionHit;

const GROUP_LABELS: Record<PaletteHit["kind"], string> = {
  action: "Quick actions",
  conversation: "Sessions",
  message: "Messages",
  file: "Files",
  content: "File contents",
  project: "Projects",
};

const SCOPES: { id: PaletteScope; label: string }[] = [
  { id: "all", label: "All" },
  { id: "conversations", label: "Sessions" },
  { id: "actions", label: "Actions" },
  { id: "files", label: "Files" },
  { id: "projects", label: "Projects" },
];

type Props = {
  cwd: string;
  recents: RecentProject[];
  history: SessionSummary[];
  sessions: Session[];
  focusToken?: number;
  onClose: (restoreFocus?: boolean) => void;
  onNewSession: () => void;
  onPickProject: () => void;
  onOpenFile: OpenFileFn;
  onOpenSession: (sessionId: string, blockId?: string, query?: string) => void;
  onOpenProject: (path: string) => void;
};

export function SearchView({
  cwd,
  recents,
  history,
  sessions,
  focusToken = 0,
  onClose,
  onNewSession,
  onPickProject,
  onOpenFile,
  onOpenSession,
  onOpenProject,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const activeProjectSearchId = useRef<string | null>(null);
  const activeSessionOwner = useRef<string | null>(null);
  const requestSeq = useRef(0);
  const projectSeq = useRef(0);
  const resultsId = useId();
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<PaletteScope>("all");
  const [fileMode, setFileMode] = useState<ProjectSearchMode>("content");
  const [active, setActive] = useState(0);
  const [files, setFiles] = useState(() => peekProjectFiles(cwd) ?? []);
  const [projectResult, setProjectResult] = useState<ProjectSearchResult | null>(
    null,
  );
  const [paging, setPaging] = useState(false);
  const [remoteHits, setRemoteHits] = useState<AppSearchHit[]>([]);
  const [sessionTruncated, setSessionTruncated] = useState(false);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [projectLoading, setProjectLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loading = sessionLoading || projectLoading;

  const trimmed = query.trim();
  const truncated = sessionTruncated;

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [focusToken]);

  useEffect(() => {
    if (!isLocalProject(cwd)) {
      setFiles([]);
      return;
    }
    const cached = peekProjectFiles(cwd);
    if (cached) setFiles(cached);
    let cancelled = false;
    void loadProjectFiles(cwd).then((next) => {
      if (!cancelled) setFiles(next);
    });
    return () => {
      cancelled = true;
    };
  }, [cwd]);

  const conversationRows = useMemo(
    () => conversationRowsFrom(history, sessions),
    [history, sessions],
  );
  const fileHits = useMemo(
    () =>
      trimmed && isLocalProject(cwd)
        ? hitsFromFileRanks(
            rankProjectFiles(files, trimmed, recentOpenedFiles(cwd), 40),
          )
        : [],
    [cwd, files, trimmed],
  );
  const titleHits = useMemo(
    () => (trimmed ? searchConversationTitles(conversationRows, trimmed) : []),
    [conversationRows, trimmed],
  );
  const liveMessageHits = useMemo(
    () =>
      trimmed
        ? searchSessionMessages(
            sessions.map((session) => ({
              id: session.id,
              cwd: session.cwd,
              harness: session.harness,
              title: session.title,
              updatedAt: Date.now(),
              blocks: session.blocks,
            })),
            trimmed,
          )
        : [],
    [sessions, trimmed],
  );
  const projectHits = useMemo(
    () => (trimmed ? searchRecentProjects(recents, trimmed) : []),
    [recents, trimmed],
  );

  useEffect(() => {
    const sequence = ++requestSeq.current;
    const wantSessions = scope === "all" || scope === "conversations";
    if (!trimmed || scope === "actions" || !wantSessions) {
      setRemoteHits([]);
      setSessionTruncated(false);
      setSessionLoading(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const searchOwner = crypto.randomUUID();
      activeSessionOwner.current = searchOwner;
      setSessionLoading(true);
      void searchSessions({ query: trimmed, searchOwner })
        .then((result) => {
          if (cancelled || sequence !== requestSeq.current) return;
          setRemoteHits(hitsFromSessionSearch(result.hits));
          setSessionTruncated(result.truncated);
        })
        .catch(() => {
          if (cancelled || sequence !== requestSeq.current) return;
          setRemoteHits([]);
          setSessionTruncated(false);
        })
        .finally(() => {
          if (activeSessionOwner.current === searchOwner) {
            activeSessionOwner.current = null;
          }
          if (!cancelled && sequence === requestSeq.current) {
            setSessionLoading(false);
          }
        });
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      requestSeq.current += 1;
      const searchOwner = activeSessionOwner.current;
      activeSessionOwner.current = null;
      if (searchOwner) {
        void cancelSessionSearch(searchOwner).catch(() => undefined);
      }
    };
  }, [scope, trimmed]);

  useEffect(() => {
    const projectSequence = ++projectSeq.current;
    setProjectResult(null);
    setPaging(false);
    setError(null);
    const wantFiles = scope === "all" || scope === "files";
    if (!trimmed || !wantFiles || !isLocalProject(cwd)) {
      setProjectLoading(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const searchId = crypto.randomUUID();
      activeProjectSearchId.current = searchId;
      setProjectLoading(true);
      void searchProject({
        cwd,
        query: trimmed,
        searchId,
        mode: fileMode,
      })
        .then((result) => {
          if (cancelled || projectSequence !== projectSeq.current) return;
          setProjectResult(result);
          setError(null);
        })
        .catch((err: unknown) => {
          if (cancelled || projectSequence !== projectSeq.current) return;
          setProjectResult(null);
          setError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (activeProjectSearchId.current === searchId) {
            activeProjectSearchId.current = null;
          }
          if (!cancelled && projectSequence === projectSeq.current) {
            setProjectLoading(false);
          }
        });
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      projectSeq.current += 1;
      const searchId = activeProjectSearchId.current;
      activeProjectSearchId.current = null;
      if (searchId && isLocalProject(cwd)) {
        void cancelProjectSearch(cwd, searchId).catch(() => undefined);
      }
    };
  }, [cwd, fileMode, scope, trimmed]);

  const loadMoreProjectSearch = () => {
    if (
      !projectResult ||
      !projectResult.hasMore ||
      projectResult.nextOffset == null ||
      paging ||
      !trimmed ||
      !isLocalProject(cwd)
    ) {
      return;
    }
    const searchId = crypto.randomUUID();
    activeProjectSearchId.current = searchId;
    const sequence = ++projectSeq.current;
    setPaging(true);
    setError(null);
    void searchProject({
      cwd,
      query: trimmed,
      searchId,
      mode: fileMode,
      offset: projectResult.nextOffset,
    })
      .then((next) => {
        if (sequence !== projectSeq.current) return;
        setProjectResult((current) =>
          current ? appendProjectSearchPage(current, next, fileMode) : next,
        );
        setPaging(false);
      })
      .catch((err: unknown) => {
        if (sequence !== projectSeq.current) return;
        setError(err instanceof Error ? err.message : String(err));
        setPaging(false);
      })
      .finally(() => {
        if (activeProjectSearchId.current === searchId) {
          activeProjectSearchId.current = null;
        }
      });
  };

  const contentHits = useMemo<AppSearchHit[]>(() => {
    if (!projectResult) return [];
    if (fileMode === "content") {
      return hitsFromContentMatches(projectResult.matches);
    }
    if (fileMode === "files_with_matches") {
      return hitsFromFileSearchResults(projectResult.files);
    }
    return hitsFromFileSearchResults([], projectResult.counts);
  }, [fileMode, projectResult]);

  const hits = useMemo(() => {
    if (scope === "actions") return [];
    if (!trimmed) {
      if (scope !== "all" && scope !== "conversations") return [];
      return [...conversationRows]
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 5)
        .map((row): AppSearchHit => ({
          ...row,
          id: `conversation:${row.id}`,
          kind: "conversation",
          sessionId: row.id,
          title: sessionDisplayTitle(row.title, row.harness),
          positions: [],
          score: 0,
        }));
    }
    return flattenGrouped(
      groupHits(
        mergeHits(
          titleHits,
          liveMessageHits,
          remoteHits,
          fileHits,
          contentHits,
          projectHits,
        ),
        scope,
      ),
    );
  }, [
    conversationRows,
    contentHits,
    fileHits,
    liveMessageHits,
    projectHits,
    remoteHits,
    scope,
    titleHits,
    trimmed,
  ]);

  const actions = useMemo<ActionHit[]>(
    () => [
      {
        id: "action:new",
        kind: "action",
        title: "New session",
        icon: PenLine,
        run: onNewSession,
      },
      {
        id: "action:folder",
        kind: "action",
        title: "Open folder",
        icon: FolderOpen,
        shortcut: keybindingShortcutLabel(
          "App: Open Project",
          IS_MAC ? "⌘O" : "Ctrl+O",
        ),
        run: onPickProject,
      },
    ],
    [onNewSession, onPickProject],
  );
  const rows = useMemo<PaletteHit[]>(
    () => [
      ...(scope === "all" || scope === "actions"
        ? actions.filter((action) =>
            action.title.toLowerCase().includes(trimmed.toLowerCase()),
          )
        : []),
      ...hits,
    ],
    [actions, hits, scope, trimmed],
  );
  const activeHit = rows[active] ?? rows[0];
  const showProjectSearch =
    trimmed !== "" &&
    isLocalProject(cwd) &&
    (scope === "all" || scope === "files") &&
    projectResult != null;
  const showProjectSummary =
    showProjectSearch &&
    projectResult != null &&
    (projectResult.total > 0 || rows.length > 0);

  useEffect(() => {
    setActive(0);
  }, [trimmed, scope, fileMode]);

  useEffect(() => {
    if (active >= rows.length) setActive(0);
  }, [active, rows.length]);

  const openHit = (hit: PaletteHit | undefined) => {
    if (!hit) return;
    if (hit.kind === "action") {
      onClose(false);
      hit.run();
      return;
    }
    if (hit.kind === "file") {
      onOpenFile(hit.path, undefined, { exact: true });
    } else if (hit.kind === "content") {
      onOpenFile(
        hit.path,
        { line: hit.line, column: hit.column },
        { exact: true },
      );
    } else if (hit.kind === "conversation") {
      onOpenSession(hit.sessionId);
    } else if (hit.kind === "message") {
      onOpenSession(hit.sessionId, hit.blockId, trimmed);
    } else onOpenProject(hit.path);
    onClose(false);
  };

  const onQueryKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || rows.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const offset = event.key === "ArrowDown" ? 1 : -1;
      setActive((index) => (index + offset + rows.length) % rows.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      openHit(activeHit);
    }
  };

  return (
    <Modal
      title="Search sessions"
      onClose={() => onClose()}
      minimalHeader
      hideClose
      fitViewport
    >
      <div
        data-app-search
        className="flex max-h-[min(480px,calc(100dvh-36px))] min-h-0 flex-col text-content"
      >
        <div className="flex shrink-0 items-center gap-3 border-b border-stroke px-4 py-3">
          <Search
            aria-hidden="true"
            className="size-4 shrink-0 text-content-muted"
            strokeWidth={1.75}
          />
          <input
            ref={inputRef}
            role="combobox"
            aria-label="Search"
            aria-autocomplete="list"
            aria-controls={resultsId}
            aria-expanded={rows.length > 0}
            aria-activedescendant={
              activeHit ? `${resultsId}-${activeHit.id}` : undefined
            }
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onQueryKeyDown}
            placeholder="Search VibeGrid"
            spellCheck={false}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            className="h-7 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-content-muted"
          />
          {loading ? (
            <LoaderCircle
              aria-hidden="true"
              className="size-4 shrink-0 text-content-muted motion-safe:animate-spin"
              strokeWidth={1.75}
            />
          ) : null}
          <button
            type="button"
            aria-label="Close search"
            onClick={() => onClose()}
            className="grid size-7 shrink-0 place-items-center rounded-md text-content-muted hover:bg-content/8 hover:text-content"
          >
            <X className="size-3.5" strokeWidth={1.75} />
          </button>
        </div>

        <div
          ref={lockOverscroll}
          className="min-h-0 overflow-y-auto overscroll-none px-2 py-2"
        >
          {rows.length === 0 ? (
            <p
              role="status"
              className="px-2 py-3 text-ui-sm text-content-muted"
            >
              {loading
                ? "Searching…"
                : error ||
                  (trimmed
                    ? "No results"
                    : scope === "conversations"
                      ? "No recent sessions"
                      : "Enter a search term")}
            </p>
          ) : null}
          {error && rows.length > 0 ? (
            <p
              role="alert"
              className="px-2 py-1 text-ui-sm text-state-danger"
            >
              {error}
            </p>
          ) : null}
          <ResultList
            id={resultsId}
            hits={rows}
            active={active}
            query={trimmed}
            onActive={setActive}
            onOpen={openHit}
          />
          {showProjectSummary && projectResult ? (
            <p
              role="status"
              data-search-summary
              className="px-2 py-1 text-ui-sm text-content-muted"
            >
              {projectSearchSummary(projectResult, fileMode)}
            </p>
          ) : null}
          {showProjectSearch &&
          projectResult?.hasMore &&
          projectResult.nextOffset != null ? (
            <div className="px-2 pb-1">
              <button
                type="button"
                aria-label="Load more file results"
                aria-busy={paging}
                disabled={paging}
                onClick={loadMoreProjectSearch}
                className="rounded-md border border-content/15 px-2.5 py-1 text-ui-sm text-content hover:bg-content/5 disabled:opacity-60"
              >
                {paging ? "Loading…" : "Load more"}
              </button>
            </div>
          ) : null}
          {truncated ? (
            <p className="px-2 py-1 text-ui-sm text-content-muted">
              Results limited to the first matches
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-stroke px-3 py-2">
          <div
            role="group"
            aria-label="Search scope"
            className="flex flex-wrap items-center gap-1"
          >
            {SCOPES.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={scope === item.id}
                onClick={() => {
                  setScope(item.id);
                  inputRef.current?.focus();
                }}
                className={`rounded-md px-2.5 py-1 text-ui-sm ${
                  scope === item.id
                    ? "bg-selection text-content"
                    : "text-content-muted hover:bg-content/5 hover:text-content"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <SearchModeSelector
            mode={fileMode}
            onChange={setFileMode}
            className="ml-auto"
          />
        </div>
      </div>
    </Modal>
  );
}

function ResultList({
  id,
  hits,
  active,
  query,
  onActive,
  onOpen,
}: {
  id: string;
  hits: PaletteHit[];
  active: number;
  query: string;
  onActive: (index: number) => void;
  onOpen: (hit: PaletteHit) => void;
}) {
  const activeRef = useRef<HTMLButtonElement>(null);
  const pointer = useRef({ x: Number.NaN, y: Number.NaN, allow: false });
  const fromPointer = useRef(false);

  useEffect(() => {
    pointer.current.allow = false;
  }, [hits]);

  useEffect(() => {
    if (fromPointer.current) {
      fromPointer.current = false;
      return;
    }
    pointer.current.allow = false;
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const onListMouseMove = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (
      event.clientX === pointer.current.x &&
      event.clientY === pointer.current.y
    ) {
      return;
    }
    pointer.current = { x: event.clientX, y: event.clientY, allow: true };
  };

  const onRowEnter = (index: number) => {
    if (!pointer.current.allow) return;
    fromPointer.current = true;
    onActive(index);
  };

  return (
    <div
      id={id}
      role="listbox"
      aria-label="Search results"
      onMouseMove={onListMouseMove}
    >
      {hits.map((hit, index) => {
        const highlighted = index === active;
        const startsGroup = hit.kind !== hits[index - 1]?.kind;
        const row = rowCopy(hit, query);
        return (
          <div key={hit.id} role="presentation">
            {startsGroup ? (
              <div
                aria-hidden="true"
                className="px-2.5 pb-1 pt-2 text-ui-sm font-medium text-content-muted"
              >
                {GROUP_LABELS[hit.kind]}
              </div>
            ) : null}
            <button
              id={`${id}-${hit.id}`}
              ref={highlighted ? activeRef : undefined}
              tabIndex={-1}
              type="button"
              role="option"
              aria-selected={highlighted}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => onRowEnter(index)}
              onClick={() => onOpen(hit)}
              className={`flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm leading-none ${
                highlighted ? "bg-selection text-content" : "text-content"
              }`}
            >
              <span className="grid size-4 shrink-0 place-items-center">
                {row.icon}
              </span>
              <span className="min-w-0 flex-1 truncate">{row.title}</span>
              {row.meta ? (
                <span className="min-w-0 max-w-[45%] truncate text-ui-sm text-content-muted">
                  {hit.kind === "action" ? (
                    <kbd className="font-sans">{row.meta}</kbd>
                  ) : (
                    row.meta
                  )}
                </span>
              ) : null}
            </button>
          </div>
        );
      })}
    </div>
  );
}

function rowCopy(
  hit: PaletteHit,
  query: string,
): { icon: ReactNode; title: ReactNode; meta: ReactNode } {
  if (hit.kind === "action") {
    const Icon = hit.icon;
    return {
      icon: <Icon className="size-4" strokeWidth={1.75} />,
      title: hit.title,
      meta: hit.shortcut ?? "",
    };
  }
  if (hit.kind === "conversation") {
    return {
      icon: <HarnessIcon harness={hit.harness} className="size-3.5" />,
      title: <MatchText text={hit.title} positions={hit.positions} active />,
      meta: projectName(hit.cwd),
    };
  }
  if (hit.kind === "message") {
    return {
      icon: (
        <MessageSquare
          className="size-3.5 text-content/55"
          strokeWidth={1.75}
        />
      ),
      title: <Highlight text={hit.preview || hit.title} query={query} />,
      meta: hit.title,
    };
  }
  if (hit.kind === "file") {
    if (hit.matchCount != null) {
      return {
        icon: <FileTypeIcon name={hit.name} isDir={false} size={16} />,
        title: <span className="truncate">{hit.relative}</span>,
        meta: (
          <span className="rounded-full bg-accent/20 px-1.5 py-0.5 text-[10px] tabular-nums text-accent">
            {hit.matchCount}
          </span>
        ),
      };
    }
    return {
      icon: <FileTypeIcon name={hit.name} isDir={false} size={16} />,
      title: (
        <MatchText text={hit.name} positions={namePositions(hit)} active />
      ),
      meta: hit.relative,
    };
  }
  if (hit.kind === "content") {
    return {
      icon: <FileTypeIcon name={hit.name} isDir={false} size={16} />,
      title: <Highlight text={hit.preview} query={query} />,
      meta: `${hit.relative}:${hit.line}`,
    };
  }
  return {
    icon: (
      <ProjectLogoIcon
        path={hit.path}
        className="size-3.5 rounded-sm"
        fallback={Folder}
      />
    ),
    title: <MatchText text={hit.name} positions={hit.positions} active />,
    meta: prettyCwd(hit.path),
  };
}

function Highlight({ text, query }: { text: string; query: string }) {
  const needle = query.trim();
  if (!needle) return <>{text}</>;
  // EXTERNAL(Unicode): Lowercasing characters whose Unicode case folding changes string length
  // (such as "İ") shifts UTF-16 slice indices, so case-insensitive matching must run on the
  // original text.
  let match: RegExpExecArray | null;
  try {
    match = new RegExp(
      needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      "i",
    ).exec(text);
  } catch {
    return <>{text}</>;
  }
  if (!match || match.index == null) return <>{text}</>;
  const index = match.index;
  const end = index + match[0].length;
  return (
    <>
      {text.slice(0, index)}
      <span className="text-accent">{text.slice(index, end)}</span>
      {text.slice(end)}
    </>
  );
}

function namePositions(hit: {
  name: string;
  relative: string;
  positions: number[];
}) {
  const offset = Math.max(0, hit.relative.length - hit.name.length);
  return hit.positions
    .map((index) => index - offset)
    .filter((index) => index >= 0 && index < hit.name.length);
}
