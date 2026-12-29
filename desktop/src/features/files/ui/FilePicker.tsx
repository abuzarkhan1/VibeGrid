import {
  AlertCircle,
  Code,
  CornerDownRight,
  FoldVertical,
  FolderOpen,
  Keyboard,
  Palette,
  PenLine,
  Plug,
  Terminal,
  RefreshCw,
  Replace,
  Search,
  UnfoldVertical,
} from "../../../shared/ui/icons";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  loadProjectFiles,
  peekProjectFiles,
  rankProjectFiles,
  recentOpenedFiles,
  rememberOpenedFile,
  type RankedFile,
} from "../model/fileIndex";
import { LAYER } from "../../../shared/lib/layers";
import { fuzzyMatch, type FuzzyHit } from "../../../shared/lib/fuzzy";
import { looksLikeProject } from "../../projects/model/recents";
import type { OpenFileFn } from "../../search/model/search";
import { useLockOverscroll } from "../../../shared/hooks/useLockOverscroll";
import { FileTypeIcon } from "./FileTypeIcon";
import { MatchText } from "../../../shared/ui/MatchText";
import { MOD, SHIFT } from "../../../platform/tauri/platform";
import {
  activeEditor,
  editorPaletteCommands,
  paletteModeFor,
  paletteQuery,
  parseGotoLine,
  subscribeActiveEditor,
  type EditorPaletteContext,
  type PaletteMode,
  type PaletteProblem,
  type PaletteSymbol,
  type PaletteWorkspaceSymbol,
} from "../model/editorPalette";

const workspaceIcons = { newSession: PenLine, project: FolderOpen, terminal: Terminal, appearance: Palette, providers: Plug, shortcuts: Keyboard };

type RowIcon =
  | keyof typeof workspaceIcons
  | "command"
  | "reload"
  | "line"
  | "search"
  | "replace"
  | "fold"
  | "unfold"
  | "symbol"
  | "problem";

type PaletteRow = {
  id: string;
  label: string;
  detail?: string;
  hint?: string;
  badge?: string;
  tone?: "danger" | "warning" | "info";
  icon: RowIcon;
  keepOpen?: boolean;
  run: () => void;
};

type RankedRow = PaletteRow & FuzzyHit;

type SymbolState =
  | { status: "ready"; rows: PaletteSymbol[] }
  | { status: "loading"; rows: [] }
  | { status: "error"; rows: [] };

type WorkspaceSymbolState =
  | { status: "ready"; rows: PaletteWorkspaceSymbol[] }
  | { status: "loading"; rows: [] }
  | { status: "error"; rows: [] };

export function reloadActionHint(mod = MOD, shift = SHIFT) {
  return `${mod}${shift}R`;
}

const DIALOG_LABELS: Record<PaletteMode, string> = {
  files: "Go to File",
  commands: "Command Palette",
  gotoLine: "Go to Line",
  symbols: "Go to Symbol",
  workspaceSymbols: "Go to Symbol in Workspace",
  problems: "Problems",
};

const PLACEHOLDERS: Record<PaletteMode, string> = {
  files: "Go to File (type > for commands)",
  commands: "Type a command",
  gotoLine: "Go to line number",
  symbols: "Search symbols in this file",
  workspaceSymbols: "Type a symbol name",
  problems: "Search problems in this file",
};

const LIST_LABELS: Record<PaletteMode, string> = {
  files: "Files",
  commands: "Commands",
  gotoLine: "Go to Line",
  symbols: "Symbols",
  workspaceSymbols: "Workspace Symbols",
  problems: "Problems",
};

type WorkspaceCommand = { label: string; description: string; run: () => void };

const commandDescriptions: Record<string, string> = {
  reload: "Reload the current window and restart the interface.",
  "editor.save": "Write the active file to disk.",
  "editor.gotoLine": "Enter a line number and an optional column.",
  "editor.symbols": "Jump to a definition in this file.",
  "editor.workspaceSymbols": "Search definitions across the project.",
  "editor.problems": "Jump to a diagnostic in the active file.",
  "editor.find": "Search inside the active file.",
  "editor.replace": "Find and replace text in the active file.",
  "editor.foldAll": "Collapse every foldable region in this file.",
  "editor.unfoldAll": "Expand all collapsed regions in this file.",
};

type Props = {
  commands?: Record<string, WorkspaceCommand>;
  open: boolean;
  cwd: string;
  openPaths?: string[];
  initialQuery?: string;
  onOpenFile: OpenFileFn;
  onRunAction: (id: string) => void;
  onClose: () => void;
};

const NO_PROBLEMS: PaletteProblem[] = [];
const noProblems = () => NO_PROBLEMS;
const noProblemsSubscribe = () => () => {};

export function FilePicker({
  commands,
  open,
  cwd,
  openPaths = [],
  initialQuery = "",
  onOpenFile,
  onRunAction,
  onClose,
}: Props) {
  const peekFiles = () => peekProjectFiles(cwd);
  const search = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(0);
  const [files, setFiles] = useState(() => peekFiles() ?? []);
  const [loading, setLoading] = useState(() => peekFiles() == null);
  const [error, setError] = useState<string | null>(null);
  const [symbols, setSymbols] = useState<SymbolState>({
    status: "ready",
    rows: [],
  });
  const [workspaceSymbols, setWorkspaceSymbols] =
    useState<WorkspaceSymbolState>({ status: "ready", rows: [] });

  const editor = useSyncExternalStore(
    subscribeActiveEditor,
    activeEditor,
    activeEditor,
  );
  const problems = useSyncExternalStore(
    editor ? editor.subscribeProblems : noProblemsSubscribe,
    editor ? editor.problems : noProblems,
    editor ? editor.problems : noProblems,
  );
  const mode = paletteModeFor(query);
  const modeQuery = paletteQuery(query, mode);

  const recents = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const path of [...recentOpenedFiles(cwd), ...openPaths]) {
      if (seen.has(path)) continue;
      seen.add(path);
      out.push(path);
    }
    return out;
  }, [cwd, openPaths, open]);

  const results = useMemo(
    () => (mode === "files" ? rankProjectFiles(files, query, recents) : []),
    [files, mode, query, recents],
  );

  useEffect(() => {
    if (mode !== "symbols" || !editor) return;
    let cancelled = false;
    setSymbols({ status: "loading", rows: [] });
    void editor.symbols().then(
      (rows) => {
        if (!cancelled) setSymbols({ status: "ready", rows });
      },
      () => {
        if (!cancelled) setSymbols({ status: "error", rows: [] });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [mode, editor]);

  useEffect(() => {
    if (mode !== "workspaceSymbols" || !editor) return;
    const term = modeQuery.trim();
    if (!term) {
      setWorkspaceSymbols({ status: "ready", rows: [] });
      return;
    }
    let cancelled = false;
    setWorkspaceSymbols({ status: "loading", rows: [] });
    void editor.workspaceSymbols(term).then(
      (rows) => {
        if (!cancelled) setWorkspaceSymbols({ status: "ready", rows });
      },
      () => {
        if (!cancelled) setWorkspaceSymbols({ status: "error", rows: [] });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [mode, modeQuery, editor]);

  const rows = useMemo((): RankedRow[] => {
    if (mode === "commands") {
      const catalog: PaletteRow[] = editor
        ? editorPaletteCommands.map((command) => ({
            id: command.id,
            label: command.label,
            hint: command.hint,
            icon: commandIcon(command.id),
            keepOpen:
              command.id === "editor.gotoLine" ||
              command.id === "editor.symbols" ||
              command.id === "editor.workspaceSymbols" ||
              command.id === "editor.problems",
            run: () => {
              if (command.id === "editor.gotoLine") {
                setQuery(":");
                return;
              }
              if (command.id === "editor.symbols") {
                setQuery("@");
                return;
              }
              if (command.id === "editor.workspaceSymbols") {
                setQuery("#");
                return;
              }
              if (command.id === "editor.problems") {
                setQuery("!");
                return;
              }
              runEditorCommand(command.id, editor);
            },
          }))
        : [];
      for (const [id, command] of Object.entries(commands ?? {})) {
        catalog.push({ id, label: command.label, icon: Object.prototype.hasOwnProperty.call(workspaceIcons, id) ? id as keyof typeof workspaceIcons : "command", run: command.run });
      }
      catalog.push({
        id: "reload",
        label: "Reload VibeGrid",
        hint: reloadActionHint(),
        icon: "reload",
        run: () => onRunAction("reload"),
      });
      return rankRows(catalog, modeQuery);
    }

    if (mode === "gotoLine" && editor) {
      const target = parseGotoLine(modeQuery);
      if (!target) return [];
      return [
        {
          id: "goto-line",
          label: `Go to line ${target.line}`,
          detail:
            target.column > 1
              ? `Column ${target.column}`
              : `${editor.lineCount()} lines`,
          icon: "line",
          score: 0,
          positions: [],
          run: () => editor.revealLine(target.line, target.column),
        },
      ];
    }

    if (mode === "symbols") {
      return rankRows(
        symbols.rows.map(
          (symbol): PaletteRow => ({
            id: `symbol:${symbol.from}:${symbol.to}`,
            label: symbol.name,
            detail: `Ln ${symbol.line}`,
            badge: symbol.kind,
            icon: "symbol",
            run: () => editor?.revealOffset(symbol.from, symbol.to),
          }),
        ),
        modeQuery,
      );
    }

    if (mode === "workspaceSymbols") {
      return workspaceSymbols.rows.map(
        (symbol, index): RankedRow => ({
          id: `workspace-symbol:${index}:${symbol.path}:${symbol.line}`,
          label: symbol.name,
          detail: `${relativeTo(cwd, symbol.path)}:${symbol.line}`,
          badge: symbol.kind,
          icon: "symbol",
          score: 0,
          positions: [],
          run: () =>
            onOpenFile(symbol.path, {
              line: symbol.line,
              column: symbol.column,
            }),
        }),
      );
    }

    if (mode === "problems" && editor) {
      return rankRows(
        problems.map(
          (problem, index): PaletteRow => ({
            id: `problem:${index}:${problem.from}`,
            label: problem.message,
            detail: `Ln ${problem.line}`,
            badge:
              problem.severity === "error"
                ? "Error"
                : problem.severity === "warning"
                  ? "Warning"
                  : "Info",
            tone:
              problem.severity === "error"
                ? "danger"
                : problem.severity === "warning"
                  ? "warning"
                  : "info",
            icon: "problem",
            run: () => editor.revealOffset(problem.from, problem.to),
          }),
        ),
        modeQuery,
      );
    }

    return [];
  }, [
    cwd,
    editor,
    mode,
    modeQuery,
    onOpenFile,
    onRunAction,
    commands,
    problems,
    symbols.rows,
    workspaceSymbols.rows,
  ]);

  const optionCount = mode === "files" ? results.length : rows.length;

  useEffect(() => {
    setQuery(initialQuery);
    setActive(0);
    setError(null);
    const searchable = looksLikeProject(cwd);
    const cached = peekFiles();
    if (cached) {
      setFiles(cached);
      setLoading(false);
    } else {
      setFiles([]);
      setLoading(searchable);
    }
    if (!searchable) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    void loadProjectFiles(cwd, true)
      .then((next) => {
        if (cancelled) return;
        setFiles(next);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, cwd, initialQuery]);

  useEffect(() => {
    setActive((index) =>
      optionCount === 0 ? 0 : Math.min(index, optionCount - 1),
    );
  }, [optionCount]);

  useEffect(() => {
    setActive(0);
  }, [mode]);

  useEffect(() => {
    if (!open) return;
    search.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onCloseRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  if (!open) return null;

  const pick = (file: RankedFile) => {
    rememberOpenedFile(cwd, file.path);
    onOpenFile(file.path, undefined, { exact: true });
    onClose();
  };
  const runRow = (row: RankedRow) => {
    row.run();
    if (!row.keepOpen) onClose();
  };

  const onSearchKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "PageUp" || e.key === "PageDown") {
      e.preventDefault();
      if (optionCount) setActive((i) => Math.max(0, Math.min(optionCount - 1, i + (e.key === "PageUp" ? -8 : 8))));
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (optionCount === 0) return;
      setActive((index) => (index + 1) % optionCount);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (optionCount === 0) return;
      setActive((index) => (index - 1 + optionCount) % optionCount);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (mode === "files") {
        const file = results[active];
        if (file) pick(file);
      } else {
        const row = rows[active];
        if (row) runRow(row);
      }
      return;
    }
    if (e.key === "Tab") e.preventDefault();
  };

  const empty = emptyLabel({
    mode,
    cwd,
    query: modeQuery,
    rawQuery: query,
    loading,
    error,
    fileCount: files.length,
    matchCount: results.length,
    rowCount: rows.length,
    editorOpen: editor !== null,
    symbolStatus: symbols.status,
    workspaceSymbolStatus: workspaceSymbols.status,
  });

  return createPortal(
    <div className="fixed inset-0" style={{ zIndex: LAYER.dialog }}>
      <div className={mode === "commands" ? "absolute inset-0 bg-black/15 backdrop-blur-[3px]" : "absolute inset-0"} onMouseDown={onClose} />
      <div
        role="dialog"
        aria-label={DIALOG_LABELS[mode]}
        data-palette-mode={mode}
        data-file-picker
        onMouseDown={(e) => e.stopPropagation()}
        className="absolute left-1/2 top-[12%] flex w-[min(560px,calc(100vw-24px))] -translate-x-1/2 flex-col overflow-hidden rounded-lg border border-content/10 bg-surface"
      >
        <div className="pb-1.5">
          <label className="flex items-center gap-2 border-b border-stroke px-2 py-2.5 text-content-muted">
            <Search className="size-3.5 shrink-0" strokeWidth={1.75} />
            <input
              ref={search}
              type="text"
              value={query}
              placeholder={PLACEHOLDERS[mode]}
              aria-label={DIALOG_LABELS[mode]}
              spellCheck={false}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-content outline-none placeholder:text-content-muted"
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onSearchKey}
            />
          </label>
        </div>
        {empty ? (
          <p className="px-3 pb-3 pt-1 text-[12px] text-content-muted">{empty}</p>
        ) : mode === "files" ? (
          <FileList
            files={results}
            active={active}
            query={query}
            onActive={setActive}
            onPick={pick}
          />
        ) : (
          <PaletteList
            rows={rows}
            active={active}
            label={LIST_LABELS[mode]}
            query={modeQuery}
            onActive={setActive}
            onRun={runRow}
          />
        )}
        {mode === "commands" && rows[active] && (
          <div className="palette-preview">
            <div aria-live="polite" className="min-w-0">
              <strong className="block truncate text-content">{rows[active].label}</strong>
              {commands?.[rows[active].id]?.description ?? commandDescriptions[rows[active].id]}
            </div>
            <span className="shrink-0"><kbd>↑</kbd> <kbd>↓</kbd> Navigate　<kbd>↵</kbd> Run</span>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

function relativeTo(cwd: string, path: string): string {
  const base = cwd.endsWith("/") ? cwd : `${cwd}/`;
  return path.startsWith(base) ? path.slice(base.length) : path;
}

function rankRows<Row extends { label: string }>(
  rows: Row[],
  query: string,
): Array<Row & FuzzyHit> {  const trimmed = query.trim();
  if (!trimmed) {
    return rows.map((row) => ({ ...row, score: 0, positions: [] }));
  }
  return rows
    .flatMap((row) => {
      const hit = fuzzyMatch(trimmed, row.label);
      return hit ? [{ ...row, ...hit }] : [];
    })
    .sort((a, b) => b.score - a.score);
}

function commandIcon(id: string): RowIcon {
  switch (id) {
    case "editor.gotoLine":
      return "line";
    case "editor.symbols":
    case "editor.workspaceSymbols":
      return "symbol";
    case "editor.problems":
      return "problem";
    case "editor.find":
      return "search";
    case "editor.replace":
      return "replace";
    case "editor.foldAll":
      return "fold";
    case "editor.unfoldAll":
      return "unfold";
    default:
      return "command";
  }
}

function runEditorCommand(id: string, editor: EditorPaletteContext) {
  switch (id) {
    case "editor.save":
      editor.save();
      return;
    case "editor.find":
      editor.find();
      return;
    case "editor.replace":
      editor.replace();
      return;
    case "editor.foldAll":
      editor.foldAll();
      return;
    case "editor.unfoldAll":
      editor.unfoldAll();
      return;
  }
}

function emptyLabel({
  mode,
  cwd,
  query,
  rawQuery,
  loading,
  error,
  fileCount,
  matchCount,
  rowCount,
  editorOpen,
  symbolStatus,
  workspaceSymbolStatus,
}: {
  mode: PaletteMode;
  cwd: string;
  query: string;
  rawQuery: string;
  loading: boolean;
  error: string | null;
  fileCount: number;
  matchCount: number;
  rowCount: number;
  editorOpen: boolean;
  symbolStatus: SymbolState["status"];
  workspaceSymbolStatus: WorkspaceSymbolState["status"];
}): string | null {
  if (mode === "commands") {
    return rowCount === 0 ? "No matching commands" : null;
  }
  if (mode === "gotoLine") {
    if (!editorOpen) return "No editor is open";
    return parseGotoLine(query) ? null : "Type a line number";
  }
  if (mode === "symbols") {
    if (!editorOpen) return "No editor is open";
    if (symbolStatus === "loading") return "Loading symbols…";
    if (symbolStatus === "error") return "Could not read symbols";
    if (rowCount > 0) return null;
    return query ? "No matching symbols" : "No symbols in this file";
  }
  if (mode === "workspaceSymbols") {
    if (!editorOpen) return "No editor is open";
    if (!query) return "Type a symbol name";
    if (workspaceSymbolStatus === "loading") return "Searching workspace…";
    if (workspaceSymbolStatus === "error") {
      return "Could not search the workspace";
    }
    if (rowCount > 0) return null;
    return "No matching symbols";
  }
  if (mode === "problems") {
    if (!editorOpen) return "No editor is open";
    if (rowCount > 0) return null;
    return query ? "No matching problems" : "No problems in this file";
  }
  if (error && fileCount === 0) return error;
  if (!looksLikeProject(cwd)) return "Open a project to search files";
  if (loading && fileCount === 0) return "Indexing files…";
  if (fileCount === 0) return "No files found";
  if (matchCount === 0) {
    return rawQuery.trim()
      ? "No matching files"
      : "Type a file name to search";
  }
  return null;
}

function RowGlyph({ icon }: { icon: RowIcon }) {
  const className = "size-3.5 shrink-0 text-content/50";
  if (icon in workspaceIcons) {
    const Glyph = workspaceIcons[icon as keyof typeof workspaceIcons];
    return <Glyph className={className} strokeWidth={1.75} />;
  }
  switch (icon) {
    case "reload":
      return <RefreshCw className={className} strokeWidth={1.75} />;
    case "line":
      return <CornerDownRight className={className} strokeWidth={1.75} />;
    case "search":
      return <Search className={className} strokeWidth={1.75} />;
    case "replace":
      return <Replace className={className} strokeWidth={1.75} />;
    case "fold":
      return <FoldVertical className={className} strokeWidth={1.75} />;
    case "unfold":
      return <UnfoldVertical className={className} strokeWidth={1.75} />;
    case "problem":
      return <AlertCircle className={className} strokeWidth={1.75} />;
    case "symbol":
      return <Code className={className} strokeWidth={1.75} />;
    default:
      return <Code className={className} strokeWidth={1.75} />;
  }
}

function badgeClass(tone: PaletteRow["tone"]): string {
  switch (tone) {
    case "danger":
      return "bg-state-danger/10 text-state-danger";
    case "warning":
      return "bg-state-modified/15 text-state-modified";
    default:
      return "bg-content/8 text-content/50";
  }
}

function PaletteList({
  rows,
  active,
  label,
  query,
  onActive,
  onRun,
}: {
  rows: RankedRow[];
  active: number;
  label: string;
  query: string;
  onActive: (index: number) => void;
  onRun: (row: RankedRow) => void;
}) {
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();
  const activeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <div
      ref={lockOverscroll}
      role="listbox"
      aria-label={label}
      className="max-h-[min(380px,50vh)] overflow-y-auto overscroll-none px-1.5 pb-1.5"
    >
      {rows.map((row, index) => {
        const highlighted = index === active;
        return (
          <button
            key={row.id}
            ref={highlighted ? activeRef : undefined}
            type="button"
            role="option"
            aria-selected={highlighted}
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => onActive(index)}
            onClick={() => onRun(row)}
            className={`flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] leading-none ${
              highlighted ? "bg-selection text-content" : "text-content"
            }`}
          >
            <RowGlyph icon={row.icon} />
            <span className="min-w-0 flex-1 truncate">
              <MatchText
                text={row.label}
                positions={row.positions}
                active={Boolean(query.trim())}
              />
            </span>
            {row.detail ? (
              <span className="shrink-0 font-mono text-[10.5px] text-content-muted">
                {row.detail}
              </span>
            ) : null}
            {row.badge ? (
              <span
                className={`shrink-0 rounded px-1 py-0.5 font-mono text-[9.5px] uppercase tracking-wide ${badgeClass(row.tone)}`}
              >
                {row.badge}
              </span>
            ) : null}
            {row.hint ? (
              <kbd className="shrink-0 rounded border border-content/10 bg-content/5 px-1.5 py-0.5 font-mono text-[10px] text-content-muted">
                {row.hint}
              </kbd>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

function FileList({
  files,
  active,
  query,
  onActive,
  onPick,
}: {
  files: RankedFile[];
  active: number;
  query: string;
  onActive: (index: number) => void;
  onPick: (file: RankedFile) => void;
}) {
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();
  const activeRef = useRef<HTMLButtonElement>(null);
  const pointer = useRef({ x: Number.NaN, y: Number.NaN, allow: false });
  const fromPointer = useRef(false);

  useEffect(() => {
    pointer.current.allow = false;
  }, [files]);

  useEffect(() => {
    if (fromPointer.current) {
      fromPointer.current = false;
      return;
    }
    pointer.current.allow = false;
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const onListMouseMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.clientX === pointer.current.x && e.clientY === pointer.current.y) {
      return;
    }
    pointer.current = { x: e.clientX, y: e.clientY, allow: true };
  };

  const onRowEnter = (index: number) => {
    if (!pointer.current.allow) return;
    fromPointer.current = true;
    onActive(index);
  };

  return (
    <div
      ref={lockOverscroll}
      role="listbox"
      aria-label="Files"
      onMouseMove={onListMouseMove}
      className="max-h-[min(380px,50vh)] overflow-y-auto overscroll-none px-1.5 pb-1.5"
    >
      {files.map((file, index) => {
        const highlighted = index === active;
        const slash = file.relative.lastIndexOf("/");
        const dir = slash === -1 ? "" : file.relative.slice(0, slash);
        const nameOffset = slash === -1 ? 0 : slash + 1;
        return (
          <button
            key={file.path}
            ref={highlighted ? activeRef : undefined}
            type="button"
            role="option"
            aria-selected={highlighted}
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => onRowEnter(index)}
            onClick={() => onPick(file)}
            className={`flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm leading-none ${
              highlighted ? "bg-selection text-content" : "text-content"
            }`}
          >
            <span className="shrink-0">
              <FileTypeIcon name={file.name} isDir={false} />
            </span>
            <span className="min-w-0 flex-1 truncate">
              <MatchText
                text={file.name}
                positions={file.positions
                  .filter((pos) => pos >= nameOffset)
                  .map((pos) => pos - nameOffset)}
                active={Boolean(query.trim())}
              />
            </span>
            {dir ? (
              <span className="min-w-0 max-w-[45%] truncate font-mono text-[11px] text-content/40">
                <MatchText
                  text={dir}
                  positions={file.positions.filter((pos) => pos < slash)}
                  active={Boolean(query.trim())}
                />
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
