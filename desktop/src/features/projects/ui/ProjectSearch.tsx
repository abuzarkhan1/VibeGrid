import {
  CaseSensitive,
  ChevronLeft,
  LoaderCircle,
  Regex,
  WholeWord,
} from "../../../shared/ui/icons";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import {
  appendProjectSearchPage,
  cancelProjectSearch,
  normalizeProjectSearchResult,
  projectSearchSummary,
  searchProject,
  type OpenFileFn,
  type ProjectSearchFile,
  type ProjectSearchFileCount,
  type ProjectSearchMatch,
  type ProjectSearchMode,
  type ProjectSearchOptions,
  type ProjectSearchResult,
} from "../../search/model/search";
import { SearchModeSelector } from "../../search/ui/SearchModeSelector";
import { FileTypeIcon } from "../../files/ui/FileTypeIcon";

type Props = {
  cwd: string;
  focusToken?: number;
  onClose: () => void;
  search?: (options: ProjectSearchOptions) => Promise<ProjectSearchResult>;
} & (
  | { onOpenFile: OpenFileFn; onOpenMatch?: never }
  | {
      onOpenFile?: never;
      onOpenMatch: (match: ProjectSearchMatch, pin: boolean) => void;
    }
);

type MatchGroup = {
  path: string;
  relative: string;
  name: string;
  matches: ProjectSearchMatch[];
};

export function ProjectSearch({
  cwd,
  focusToken = 0,
  onOpenFile,
  onOpenMatch,
  onClose,
  search = searchProject,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [query, setQuery] = useState("");
  const [include, setInclude] = useState("");
  const [exclude, setExclude] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [regex, setRegex] = useState(false);
  const [mode, setMode] = useState<ProjectSearchMode>("content");
  const [loading, setLoading] = useState(false);
  const [paging, setPaging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ProjectSearchResult | null>(null);
  const activeSearchId = useRef<string | null>(null);
  const requestSeq = useRef(0);

  useEffect(() => {
    if (!focusToken) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusToken]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    const sequence = ++requestSeq.current;
    setResult(null);
    setPaging(false);
    if (!trimmed || !cwd || cwd === "~") {
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      const searchId = crypto.randomUUID();
      activeSearchId.current = searchId;
      setLoading(true);
      setError(null);
      const options: ProjectSearchOptions = {
        cwd,
        query: trimmed,
        searchId,
        caseSensitive,
        wholeWord,
        regex,
        include: include.trim() || undefined,
        exclude: exclude.trim() || undefined,
        mode,
      };
      void search(options)
        .then((raw) => {
          if (cancelled || sequence !== requestSeq.current) return;
          setResult(normalizeProjectSearchResult(raw, mode));
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (cancelled || sequence !== requestSeq.current) return;
          setResult(null);
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        })
        .finally(() => {
          if (activeSearchId.current === searchId) activeSearchId.current = null;
        });
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      requestSeq.current += 1;
      const searchId = activeSearchId.current;
      activeSearchId.current = null;
      if (searchId) {
        void cancelProjectSearch(cwd, searchId).catch(() => undefined);
      }
    };
  }, [caseSensitive, cwd, exclude, include, mode, query, regex, search, wholeWord]);

  const loadMore = () => {
    if (!result || !result.hasMore || result.nextOffset == null || paging) {
      return;
    }
    const trimmed = query.trim();
    if (!trimmed || !cwd || cwd === "~") return;
    const searchId = crypto.randomUUID();
    activeSearchId.current = searchId;
    const sequence = ++requestSeq.current;
    setPaging(true);
    setError(null);
    const options: ProjectSearchOptions = {
      cwd,
      query: trimmed,
      searchId,
      caseSensitive,
      wholeWord,
      regex,
      include: include.trim() || undefined,
      exclude: exclude.trim() || undefined,
      mode,
      offset: result.nextOffset,
    };
    void search(options)
      .then((raw) => {
        if (sequence !== requestSeq.current) return;
        const next = normalizeProjectSearchResult(raw, mode);
        setResult((current) =>
          current ? appendProjectSearchPage(current, next, mode) : next,
        );
        setPaging(false);
      })
      .catch((err: unknown) => {
        if (sequence !== requestSeq.current) return;
        setError(err instanceof Error ? err.message : String(err));
        setPaging(false);
      })
      .finally(() => {
        if (activeSearchId.current === searchId) activeSearchId.current = null;
      });
  };

  const matches = useMemo(() => result?.matches ?? [], [result]);
  const groups = useMemo(() => groupMatches(matches), [matches]);
  const files = result?.files ?? [];
  const counts = result?.counts ?? [];

  const openMatch = (match: ProjectSearchMatch, pin = false) => {
    if (onOpenMatch) onOpenMatch(match, pin);
    else
      onOpenFile?.(
        match.path,
        { line: match.line, column: match.column },
        { exact: true, pin },
      );
  };

  const openFileEntry = (
    entry: ProjectSearchFile | ProjectSearchFileCount,
    pin = false,
  ) => {
    if (onOpenMatch) {
      onOpenMatch(
        {
          path: entry.path,
          relative: entry.relative,
          line: 1,
          column: 1,
          preview: "",
        },
        pin,
      );
    } else {
      onOpenFile?.(entry.path, undefined, { exact: true, pin });
    }
  };

  const openFirst = () => {
    if (mode === "content") {
      const first = matches[0];
      if (first) openMatch(first);
    } else if (mode === "files_with_matches") {
      const first = files[0];
      if (first) openFileEntry(first);
    } else {
      const first = counts[0];
      if (first) openFileEntry(first);
    }
  };

  const onQueryKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "Enter") {
      const hasResult =
        mode === "content"
          ? matches.length > 0
          : mode === "files_with_matches"
            ? files.length > 0
            : counts.length > 0;
      if (hasResult) {
        event.preventDefault();
        openFirst();
      }
    }
  };

  if (!cwd || cwd === "~") {
    return (
      <p className="px-3 py-2 text-[12px] text-content-muted">No project folder</p>
    );
  }

  const summary = result
    ? projectSearchSummary(result, mode)
    : query.trim()
      ? "Searching…"
      : "Type to search across the project";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-stroke px-1.5 py-1">
        <button
          type="button"
          onClick={onClose}
          title="Back to files"
          aria-label="Back to files"
          className="grid size-7 shrink-0 place-items-center rounded-md text-content/50 hover:bg-content/10 hover:text-content"
        >
          <ChevronLeft className="size-4" strokeWidth={1.75} />
        </button>
        <span className="min-w-0 flex-1 truncate text-[12px] text-content-muted">
          Search in files
        </span>
      </div>
      <div className="shrink-0 border-b border-stroke px-2 py-1">
        <SearchModeSelector mode={mode} onChange={setMode} />
      </div>
      <div className="shrink-0 space-y-2 border-b border-stroke p-2">
        <div className="flex items-center gap-1 rounded-md border border-content/10 bg-content/5 px-2 pr-1">
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onQueryKeyDown}
            placeholder="Search"
            aria-label="Search"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent py-1.5 text-[12px] text-content outline-none placeholder:text-content-muted"
          />
          <Toggle
            label="Match case"
            active={caseSensitive}
            onClick={() => setCaseSensitive((value) => !value)}
          >
            <CaseSensitive className="size-3.5" strokeWidth={1.75} />
          </Toggle>
          <Toggle
            label="Match whole word"
            active={wholeWord}
            onClick={() => setWholeWord((value) => !value)}
          >
            <WholeWord className="size-3.5" strokeWidth={1.75} />
          </Toggle>
          <Toggle
            label="Use regular expression"
            active={regex}
            onClick={() => setRegex((value) => !value)}
          >
            <Regex className="size-3.5" strokeWidth={1.75} />
          </Toggle>
        </div>
        <input
          value={include}
          onChange={(event) => setInclude(event.target.value)}
          placeholder="files to include"
          aria-label="files to include"
          spellCheck={false}
          className="w-full rounded-md border border-content/10 bg-content/5 px-2 py-1.5 text-[11px] text-content outline-none placeholder:text-content-muted"
        />
        <input
          value={exclude}
          onChange={(event) => setExclude(event.target.value)}
          placeholder="files to exclude"
          aria-label="files to exclude"
          spellCheck={false}
          className="w-full rounded-md border border-content/10 bg-content/5 px-2 py-1.5 text-[11px] text-content outline-none placeholder:text-content-muted"
        />
      </div>

      <div className="flex min-h-8 shrink-0 items-center gap-2 px-3 py-1.5 text-[11px] text-content-muted">
        {loading ? (
          <>
            <LoaderCircle className="size-3 animate-spin" strokeWidth={1.75} />
            <span>Searching…</span>
          </>
        ) : error ? (
          <span className="text-state-danger">{error}</span>
        ) : (
          <span>{summary}</span>
        )}
      </div>

      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-none"
        aria-busy={loading || paging}
      >
        {mode === "content"
          ? groups.map((group) => (
              <section key={group.path} className="border-b border-stroke">
                <div className="flex items-center gap-1.5 px-2 py-1.5">
                  <FileTypeIcon name={group.name} isDir={false} size={16} />
                  <span className="min-w-0 flex-1 truncate text-[12px] text-content">
                    {group.name}
                  </span>
                  <span className="rounded-full bg-accent/20 px-1.5 py-0.5 text-[10px] tabular-nums text-accent">
                    {group.matches.length}
                  </span>
                </div>
                <p
                  className="truncate px-2 pb-1 text-[10px] text-content-muted"
                  title={group.relative}
                >
                  {group.relative}
                </p>
                <ul>
                  {group.matches.map((match) => (
                    <li key={`${match.path}:${match.line}:${match.column}`}>
                      <button
                        type="button"
                        onClick={() => openMatch(match)}
                        onDoubleClick={() => openMatch(match, true)}
                        className="flex w-full items-start gap-2 px-2 py-1 text-left hover:bg-content/5"
                      >
                        <span className="w-7 shrink-0 pt-px text-right font-mono text-[11px] text-content-muted tabular-nums">
                          {match.line}
                        </span>
                        <span className="min-w-0 flex-1 truncate font-mono text-[11px] leading-5 text-content/80">
                          <MatchPreview
                            preview={match.preview.trimEnd()}
                            query={query.trim()}
                            caseSensitive={caseSensitive}
                            regex={regex}
                          />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          : null}
        {mode === "files_with_matches" ? (
          <ul>
            {files.map((file) => {
              const name = file.relative.split("/").pop() ?? file.relative;
              return (
                <li key={file.path}>
                  <button
                    type="button"
                    onClick={() => openFileEntry(file)}
                    onDoubleClick={() => openFileEntry(file, true)}
                    className="flex w-full items-center gap-2 px-2 py-1.5 text-left hover:bg-content/5"
                  >
                    <FileTypeIcon name={name} isDir={false} size={16} />
                    <span
                      className="min-w-0 flex-1 truncate text-[12px] text-content"
                      title={file.relative}
                    >
                      {file.relative}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
        {mode === "count" ? (
          <ul>
            {counts.map((entry) => {
              const name = entry.relative.split("/").pop() ?? entry.relative;
              return (
                <li key={entry.path}>
                  <button
                    type="button"
                    onClick={() => openFileEntry(entry)}
                    onDoubleClick={() => openFileEntry(entry, true)}
                    className="flex w-full items-center gap-2 px-2 py-1.5 text-left hover:bg-content/5"
                  >
                    <FileTypeIcon name={name} isDir={false} size={16} />
                    <span
                      className="min-w-0 flex-1 truncate text-[12px] text-content"
                      title={entry.relative}
                    >
                      {entry.relative}
                    </span>
                    <span className="rounded-full bg-accent/20 px-1.5 py-0.5 text-[10px] tabular-nums text-accent">
                      {entry.count}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
        {result && result.hasMore && result.nextOffset != null ? (
          <div className="flex justify-center p-2">
            <button
              type="button"
              aria-label="Load more results"
              aria-busy={paging}
              disabled={paging}
              onClick={loadMore}
              className="rounded-md border border-content/15 px-3 py-1 text-[11px] text-content hover:bg-content/5 disabled:opacity-60"
            >
              {paging ? "Loading…" : "Load more"}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Toggle({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={`grid size-6 place-items-center rounded-sm ${
        active
          ? "bg-selection-hover text-content"
          : "text-content-muted hover:bg-content/10 hover:text-content/70"
      }`}
    >
      {children}
    </button>
  );
}

function groupMatches(matches: ProjectSearchMatch[]): MatchGroup[] {
  const byPath = new Map<string, MatchGroup>();
  for (const match of matches) {
    const existing = byPath.get(match.path);
    if (existing) {
      existing.matches.push(match);
      continue;
    }
    byPath.set(match.path, {
      path: match.path,
      relative: match.relative,
      name: match.relative.split("/").pop() ?? match.relative,
      matches: [match],
    });
  }
  return [...byPath.values()];
}

function MatchPreview({
  preview,
  query,
  caseSensitive,
  regex,
}: {
  preview: string;
  query: string;
  caseSensitive: boolean;
  regex: boolean;
}) {
  if (!query) return <>{preview}</>;
  if (regex) {
    try {
      const pattern = new RegExp(query, caseSensitive ? "" : "i");
      const match = preview.match(pattern);
      if (!match || match.index == null) return <>{preview}</>;
      const start = match.index;
      const end = start + match[0].length;
      return (
        <>
          {preview.slice(0, start)}
          <mark className="rounded-sm bg-accent/35 text-content">
            {preview.slice(start, end)}
          </mark>
          {preview.slice(end)}
        </>
      );
    } catch {
      return <>{preview}</>;
    }
  }

  const source = caseSensitive ? preview : preview.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const index = source.indexOf(needle);
  if (index < 0) return <>{preview}</>;
  const end = index + needle.length;
  return (
    <>
      {preview.slice(0, index)}
      <mark className="rounded-sm bg-accent/35 text-content">
        {preview.slice(index, end)}
      </mark>
      {preview.slice(end)}
    </>
  );
}
