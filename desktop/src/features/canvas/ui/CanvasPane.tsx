import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Archive,
  ArrowLeft,
  Check,
  ChevronDown,
  Copy,
  FileImport,
  Folder,
  LoaderCircle,
  MoreHorizontal,
  Palette,
  RotateCcw,
} from "../../../shared/ui/icons";
import { formatRelativeCompact } from "../../../shared/lib/relativeTime";
import {
  canvasDuplicate,
  canvasList,
  canvasUpdate,
} from "../model/canvasApi";
import { canvasPageList } from "../model/canvasPages";
import { newCanvasId } from "../model/canvasIds";
import { applyCanvasWorkSnapshot, ensureCanvasWork, useCanvasWork } from "../model/canvasStore";
import {
  canvasErrorMessage,
  type CanvasEntryPayload,
  type CanvasFolderSummary,
  type CanvasWork,
  type DesignFrame,
} from "../model/types";
import { CanvasFramePreview } from "./CanvasFramePreview";
import { CanvasPageGlyph } from "./canvasPageIcons";
import { CanvasWorkEditor } from "./editor/CanvasWorkEditor";

interface CanvasPaneProps {
  workId: string | null;
  pageId?: string;
  onSelectWork?: (workId: string | null) => void;
  onRefreshLibrary?: () => void | Promise<void>;
  onClose?: () => void;
  onImport?: () => void;
  className?: string;
  askAgentSessionId?: string | null;
  onAskAgentPrompt?: (prompt: string) => void;
}

export function CanvasPane({
  workId,
  pageId: initialPageId,
  onSelectWork,
  onRefreshLibrary,
  onClose,
  onImport,
  className,
  askAgentSessionId = null,
  onAskAgentPrompt,
}: CanvasPaneProps) {
  const entry = useCanvasWork(workId);

  useEffect(() => {
    if (workId) void ensureCanvasWork(workId);
  }, [workId]);

  if (!workId) {
    return (
      <div
        data-canvas-pane
        data-canvas-pane-empty
        className={`flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center px-6 text-center ${className ?? ""}`}
      >
        <Palette className="mb-3 size-6 text-content-muted" strokeWidth={1.75} />
        <p className="text-[13px] text-content-muted">Select a canvas</p>
      </div>
    );
  }

  const work = entry?.work;
  if (!work) {
    if (entry?.status === "error") {
      return (
        <div
          data-canvas-pane
          role="alert"
          className={`flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center ${className ?? ""}`}
        >
          <p className="text-[13px] text-content-muted">
            {entry.error ?? "Could not open this canvas"}
          </p>
          <button
            type="button"
            onClick={() => void ensureCanvasWork(workId, true)}
            className="rounded-md bg-content/8 px-2.5 py-1 text-[12px] text-content hover:bg-content/12"
          >
            Retry
          </button>
        </div>
      );
    }
    return (
      <div
        data-canvas-pane
        aria-busy
        className={`flex min-h-0 min-w-0 flex-1 items-center justify-center text-content-muted ${className ?? ""}`}
      >
        <span role="status" className="flex items-center gap-2 text-ui-sm">
          <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" strokeWidth={1.75} />
          Loading canvas…
        </span>
      </div>
    );
  }

  return (
    <WorkPane
      key={work.id}
      work={work}
      pageId={initialPageId}
      readOnly={entry?.readOnly ?? false}
      onSelectWork={onSelectWork}
      onRefreshLibrary={onRefreshLibrary}
      onClose={onClose}
      onImport={onImport}
      className={className}
      askAgentSessionId={askAgentSessionId}
      onAskAgentPrompt={onAskAgentPrompt}
    />
  );
}

function downloadWorkJson(work: CanvasWork) {
  const blob = new Blob([JSON.stringify(work, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${(work.title || "canvas")
    .replace(/[^\w.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase() || "canvas"}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function WorkPane({
  work,
  pageId: initialPageId,
  readOnly,
  onSelectWork,
  onRefreshLibrary,
  onClose,
  onImport,
  className,
  askAgentSessionId = null,
  onAskAgentPrompt,
}: {
  work: CanvasWork;
  pageId?: string;
  readOnly: boolean;
  onSelectWork?: (workId: string | null) => void;
  onRefreshLibrary?: () => void | Promise<void>;
  onClose?: () => void;
  onImport?: () => void;
  className?: string;
  askAgentSessionId?: string | null;
  onAskAgentPrompt?: (prompt: string) => void;
}) {
  const [pageId, setPageId] = useState<string | null>(
    () =>
      work.pages.find((item) => item.id === initialPageId)?.id ??
      work.cover?.pageId ??
      work.pages[0]?.id ??
      null,
  );
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [folders, setFolders] = useState<CanvasFolderSummary[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<(() => void) | null>(null);
  const registerExport = useCallback((fn: (() => void) | null) => {
    exportRef.current = fn;
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const menu = menuRef.current;
      if (menu && event.target instanceof Node && menu.contains(event.target)) return;
      setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [menuOpen]);

  useEffect(() => {
    let cancelled = false;
    void canvasList({ archived: false })
      .then((result) => {
        if (!cancelled) setFolders(result.folders);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [work.folderId]);

  const applyEntry = useCallback(
    (payload: CanvasEntryPayload) => {
      if (payload.work) {
        applyCanvasWorkSnapshot(payload.work.id, payload.work, {
          revision: payload.revision,
          readOnly: payload.readOnly,
        });
      }
      return payload;
    },
    [],
  );

  const run = async (key: string, action: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setError(null);
    try {
      await action();
    } catch (err: unknown) {
      setError(canvasErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const commitTitle = () => {
    const next = (titleDraft ?? work.title).trim();
    setTitleDraft(null);
    if (!next || next === work.title) return;
    void run("title", async () => {
      const payload = await canvasUpdate({ id: work.id, title: next });
      applyEntry(payload);
      await onRefreshLibrary?.();
    });
  };

  const onDuplicate = () => {
    setMenuOpen(false);
    void run("duplicate", async () => {
      const result = await canvasDuplicate({
        id: work.id,
        newId: newCanvasId(),
      });
      if (result.work) {
        applyCanvasWorkSnapshot(result.work.id, result.work, {
          revision: result.revision,
        });
        onSelectWork?.(result.work.id);
      }
      await onRefreshLibrary?.();
    });
  };

  const archived = work.archivedAt != null;
  const onToggleArchive = () => {
    setMenuOpen(false);
    void run("archive", async () => {
      const payload = await canvasUpdate({ id: work.id, archived: !archived });
      applyEntry(payload);
      await onRefreshLibrary?.();
      onSelectWork?.(null);
    });
  };

  const onMove = (value: string) => {
    const nextFolderId = value || null;
    if (nextFolderId === (work.folderId ?? null)) return;
    void run("move", async () => {
      const payload = await canvasUpdate({ id: work.id, folderId: nextFolderId });
      applyEntry(payload);
      await onRefreshLibrary?.();
    });
  };

  const onSetCover = (targetPageId: string, frameId: string | null) => {
    void run("cover", async () => {
      const payload = await canvasUpdate({
        id: work.id,
        cover: frameId ? { pageId: targetPageId, frameId } : null,
      });
      applyEntry(payload);
      await onRefreshLibrary?.();
    });
  };

  const page = work.pages.find((item) => item.id === pageId) ?? work.pages[0];
  const editable = !readOnly && work.archivedAt == null;
  const frameCount = work.pages.reduce(
    (total, item) => total + item.frames.length,
    0,
  );
  const updated = formatRelativeCompact(work.updatedAt, Date.now());

  return (
    <section
      data-canvas-pane
      data-canvas-work-id={work.id}
      aria-label={work.title || "Canvas"}
      className={`flex min-h-0 min-w-0 flex-1 flex-col text-content ${className ?? ""}`}
    >
      <header className="relative z-30 flex h-11 shrink-0 items-center gap-1.5 border-b border-stroke bg-[var(--canvas-chrome-bg)] px-2.5">
        {onClose ? (
          <button
            type="button"
            data-canvas-back-to-library
            title="All canvases"
            aria-label="All canvases"
            onClick={onClose}
            className="grid size-7 shrink-0 place-items-center rounded-lg text-content-muted transition-colors hover:bg-content/10 hover:text-content"
          >
            <ArrowLeft className="size-4" strokeWidth={1.75} />
          </button>
        ) : null}
        <input
          value={titleDraft ?? work.title}
          disabled={readOnly || busy === "title"}
          onChange={(event) => setTitleDraft(event.target.value)}
          onBlur={commitTitle}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
          aria-label="Canvas title"
          placeholder="Untitled canvas"
          spellCheck={false}
          autoComplete="off"
          className="h-7 min-w-0 max-w-72 flex-1 rounded-lg border border-transparent bg-transparent px-2 text-[13px] font-medium leading-tight text-content outline-none transition-colors placeholder:text-content-muted hover:border-stroke focus:border-[color:var(--canvas-accent)] disabled:cursor-default"
        />
        {archived ? (
          <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-stroke bg-content/5 px-2 py-0.5 text-[11px] text-content-muted">
            <span aria-hidden className="size-1.5 rounded-full bg-content/40" />
            Archived
          </span>
        ) : null}
        {readOnly ? (
          <span
            data-canvas-readonly
            className="flex shrink-0 items-center gap-1.5 rounded-full border border-stroke bg-content/5 px-2 py-0.5 text-[11px] text-content-muted"
          >
            <span aria-hidden className="size-1.5 rounded-full bg-content/40" />
            Read-only
          </span>
        ) : null}
        <span className="min-w-0 flex-1" />
        <span className="hidden min-w-0 items-center gap-2 whitespace-nowrap rounded-full border border-stroke bg-content/[0.03] px-2.5 py-1 text-[11px] tabular-nums text-content-muted lg:flex">
          <span
            aria-hidden
            className="size-1.5 shrink-0 rounded-full bg-[var(--canvas-accent)]/75"
          />
          <span>
            {work.pages.length} {work.pages.length === 1 ? "page" : "pages"}
          </span>
          <span aria-hidden className="size-0.5 rounded-full bg-content/35" />
          <span>
            {frameCount} {frameCount === 1 ? "frame" : "frames"}
          </span>
          {updated ? (
            <>
              <span aria-hidden className="size-0.5 rounded-full bg-content/35" />
              <span>Updated {updated}</span>
            </>
          ) : null}
        </span>
        <label className="hidden shrink-0 items-center gap-1 xl:flex">
          <Folder className="size-3 shrink-0 text-content-muted" strokeWidth={1.75} />
          <span className="sr-only">Folder</span>
          <select
            value={work.folderId ?? ""}
            disabled={readOnly || busy === "move"}
            onChange={(event) => onMove(event.target.value)}
            aria-label="Move to folder"
            className="h-7 max-w-32 rounded-md border border-stroke bg-transparent px-1 text-[12px] text-content outline-none disabled:opacity-60"
          >
            <option value="">No folder</option>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.title}
              </option>
            ))}
          </select>
        </label>
        {editable && work.pages.length > 1 ? (
          <PageSwitcher
            work={work}
            pageId={page?.id ?? null}
            onSelect={(next) => setPageId(next)}
          />
        ) : null}
        {onImport ? (
          <button
            type="button"
            title="Import HTML or JSX"
            aria-label="Import HTML or JSX"
            onClick={onImport}
            className="grid size-7 shrink-0 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content"
          >
            <FileImport className="size-4" strokeWidth={1.75} />
          </button>
        ) : null}
        <PaneButton
          label="Duplicate canvas"
          icon={Copy}
          busy={busy === "duplicate"}
          onClick={onDuplicate}
        />
        {archived ? (
          <PaneButton
            label="Restore canvas"
            icon={RotateCcw}
            busy={busy === "archive"}
            onClick={onToggleArchive}
          />
        ) : (
          <PaneButton
            label="Archive canvas"
            icon={Archive}
            busy={busy === "archive"}
            disabled={readOnly}
            onClick={onToggleArchive}
          />
        )}
        <div ref={menuRef} className="relative shrink-0">
          <button
            type="button"
            data-canvas-work-actions
            title="Canvas actions"
            aria-label="Canvas actions"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
            className="grid size-7 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content"
          >
            <MoreHorizontal className="size-4" strokeWidth={1.75} />
          </button>
          {menuOpen ? (
            <div
              role="menu"
              aria-label="Canvas actions"
              data-canvas-work-actions-menu
              className="absolute right-0 top-full z-40 mt-1.5 min-w-52 rounded-2xl border border-[color:var(--canvas-chrome-border)] bg-[var(--canvas-chrome-bg)] p-1.5 shadow-[var(--canvas-chrome-shadow)] backdrop-blur-md"
            >
              <MenuButton
                label="Duplicate"
                icon={<Copy className="size-3.5" strokeWidth={1.75} />}
                onClick={onDuplicate}
              />
              <MenuButton
                label={archived ? "Restore" : "Archive"}
                icon={
                  archived ? (
                    <RotateCcw className="size-3.5" strokeWidth={1.75} />
                  ) : (
                    <Archive className="size-3.5" strokeWidth={1.75} />
                  )
                }
                disabled={!archived && readOnly}
                onClick={onToggleArchive}
              />
              <div role="separator" className="my-1 h-px bg-stroke" />
              <MenuButton
                label="Export PNG or PDF…"
                onClick={() => {
                  setMenuOpen(false);
                  exportRef.current?.();
                }}
                disabled={!editable}
              />
              <MenuButton
                label="Export JSON"
                onClick={() => {
                  setMenuOpen(false);
                  downloadWorkJson(work);
                }}
              />
            </div>
          ) : null}
        </div>
      </header>

      {error ? (
        <div
          role="alert"
          className="shrink-0 border-b border-stroke px-3 py-1.5 text-[12px] text-state-danger"
        >
          {error}
        </div>
      ) : null}

      {!editable && work.pages.length > 1 ? (
        <div
          role="tablist"
          aria-label="Canvas pages"
          className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-stroke px-3 py-1.5"
        >
          {work.pages.map((item) => {
            const selected = item.id === page?.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setPageId(item.id)}
                className={`h-6.5 shrink-0 rounded-sm px-2.5 text-[12px] font-medium leading-none ${
                  selected
                    ? "bg-content/[.045] text-content shadow-raised"
                    : "text-content-muted hover:text-content"
                }`}
              >
                {item.title || "Untitled page"}
              </button>
            );
          })}
        </div>
      ) : null}

      <div
        className={`min-h-0 flex-1 ${
          editable && page
            ? "flex flex-col overflow-hidden"
            : "overflow-y-auto overscroll-none"
        }`}
      >
        {!page ? (
          <p className="px-4 py-6 text-[12px] text-content-muted">
            This canvas has no pages.
          </p>
        ) : editable ? (
          <CanvasWorkEditor
            work={work}
            page={page}
            onError={setError}
            className="min-h-0 flex-1"
            askAgentSessionId={askAgentSessionId}
            onAskAgentPrompt={onAskAgentPrompt}
            registerExport={registerExport}
            onSelectPage={(next) => setPageId(next)}
            onSetCover={(frameId) => onSetCover(page.id, frameId)}
            onOpenLibrary={onClose}
          />
        ) : page.frames.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-6 py-12 text-center">
            <Palette className="mb-3 size-6 text-content-muted" strokeWidth={1.75} />
            <p className="text-[13px] text-content-muted">No frames yet</p>
            <p className="mt-1 max-w-xs text-[12px] text-content-muted">
              Frames appear here as soon as they are added to this page.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-4 px-4 py-4">
            {page.frames.map((frame) => {
              const isCover =
                work.cover?.pageId === page.id &&
                work.cover.frameId === frame.id;
              return (
                <FrameCard
                  key={frame.id}
                  frame={frame}
                  workId={work.id}
                  readOnly={readOnly}
                  cover={isCover}
                  busy={busy === "cover"}
                  onSetCover={() => onSetCover(page.id, frame.id)}
                  onClearCover={() => onSetCover(page.id, null)}
                />
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

function PageSwitcher({
  work,
  pageId,
  onSelect,
}: {
  work: CanvasWork;
  pageId: string | null;
  onSelect(pageId: string): void;
}) {
  const pages = work.pages;
  const items = canvasPageList(work);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const menu = ref.current;
      if (menu && event.target instanceof Node && menu.contains(event.target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);
  const current = pages.find((item) => item.id === pageId) ?? pages[0];
  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        data-canvas-page-switcher
        title="Switch page"
        aria-label={`Switch page (${current?.title || "Untitled page"})`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex h-7 max-w-44 items-center gap-1.5 rounded-lg border border-stroke bg-content/[0.025] px-2 text-[12px] text-content transition-colors hover:bg-content/8"
      >
        {current ? (
          <span className="flex size-4 shrink-0 items-center justify-center">
            <CanvasPageGlyph icon={current.icon} className="size-3.5 text-content-muted" />
          </span>
        ) : null}
        {current?.color ? (
          <span
            aria-hidden
            data-canvas-page-switcher-color={current.color}
            className="size-2 shrink-0 rounded-full border border-stroke"
            style={{ backgroundColor: current.color }}
          />
        ) : null}
        <span className="min-w-0 truncate">
          {current?.title || "Untitled page"}
        </span>
        <ChevronDown
          className="size-3.5 shrink-0 text-content-muted"
          strokeWidth={1.75}
        />
      </button>
      {open ? (
        <div
          role="menu"
          aria-label="Pages"
          data-canvas-page-switcher-menu
          className="absolute right-0 top-full z-40 mt-1.5 min-w-48 rounded-2xl border border-[color:var(--canvas-chrome-border)] bg-[var(--canvas-chrome-bg)] p-1.5 shadow-[var(--canvas-chrome-shadow)] backdrop-blur-md"
        >
          {items.map((entry) => {
            if (entry.kind === "divider") {
              return (
                <div
                  key={`divider-${entry.id}`}
                  role="separator"
                  data-canvas-page-switcher-divider={entry.id}
                  className="my-1 h-px bg-stroke"
                />
              );
            }
            const item = entry.page;
            const selected = item.id === current?.id;
            return (
              <button
                key={item.id}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                data-canvas-page-option={item.id}
                onClick={() => {
                  setOpen(false);
                  onSelect(item.id);
                }}
                className="flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12px] text-content hover:bg-content/8"
              >
                <span className="flex size-4 shrink-0 items-center justify-center">
                  <CanvasPageGlyph
                    icon={item.icon}
                    className="size-3.5 text-content-muted"
                  />
                </span>
                {item.color ? (
                  <span
                    aria-hidden
                    data-canvas-page-option-color={item.color}
                    className="size-2 shrink-0 rounded-full border border-stroke"
                    style={{ backgroundColor: item.color }}
                  />
                ) : null}
                <span className="min-w-0 flex-1 truncate">
                  {item.title || "Untitled page"}
                </span>
                {selected ? (
                  <Check className="size-3.5 shrink-0" strokeWidth={1.75} />
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function MenuButton({
  label,
  icon,
  disabled = false,
  onClick,
}: {
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  onClick(): void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className="flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12px] text-content hover:bg-content/8 disabled:opacity-40"
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
}

function FrameCard({
  frame,
  workId,
  readOnly,
  cover,
  busy,
  onSetCover,
  onClearCover,
}: {
  frame: DesignFrame;
  workId: string;
  readOnly: boolean;
  cover: boolean;
  busy: boolean;
  onSetCover: () => void;
  onClearCover: () => void;
}) {
  return (
    <article
      data-canvas-frame-card={frame.id}
      className="overflow-hidden rounded-lg border border-stroke bg-content/[.02]"
    >
      <div className="flex min-w-0 items-center gap-2 border-b border-stroke px-3 py-1.5 text-[12px]">
        <span className="min-w-0 truncate font-medium text-content">
          {frame.title || "Untitled frame"}
        </span>
        <span className="shrink-0 tabular-nums text-content-muted">
          {Math.round(frame.width)}×{Math.round(frame.height)}
        </span>
        {frame.hidden ? (
          <span className="shrink-0 rounded bg-content/8 px-1.5 text-[10px] leading-4 text-content-muted">
            Hidden
          </span>
        ) : null}
        {frame.locked ? (
          <span className="shrink-0 rounded bg-content/8 px-1.5 text-[10px] leading-4 text-content-muted">
            Locked
          </span>
        ) : null}
        {cover ? (
          <span className="shrink-0 rounded bg-accent/15 px-1.5 text-[10px] leading-4 text-accent">
            Cover
          </span>
        ) : null}
        <span className="min-w-0 flex-1" />
        {!readOnly ? (
          <button
            type="button"
            disabled={busy}
            onClick={cover ? onClearCover : onSetCover}
            className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-40"
          >
            {cover ? "Clear cover" : "Set cover"}
          </button>
        ) : null}
      </div>
      <div className="bg-content/[.03] p-3">
        <CanvasFramePreview
          frame={frame}
          workId={workId}
          fitHeight={720}
          className="rounded-md border border-stroke"
        />
      </div>
    </article>
  );
}

function PaneButton({
  label,
  icon: Icon,
  busy = false,
  disabled = false,
  onClick,
}: {
  label: string;
  icon: typeof Palette;
  busy?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled || busy}
      onClick={onClick}
      className="grid size-7 shrink-0 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content disabled:cursor-default disabled:opacity-35"
    >
      {busy ? (
        <LoaderCircle className="size-3.5 animate-spin" strokeWidth={1.75} />
      ) : (
        <Icon className="size-3.5" strokeWidth={1.75} />
      )}
    </button>
  );
}
