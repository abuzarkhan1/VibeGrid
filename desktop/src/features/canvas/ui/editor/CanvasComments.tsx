// Comment UI for the Design Canvas editor: world-space pins anchored to
// layers, a comments drawer with thread cards, a new-thread composer and
// reply/edit/delete/resolve/"Ask agent" actions.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  Bot,
  Check,
  ChevronLeft,
  ListFilter,
  MessageSquare,
  Search,
  Trash2,
  X,
} from "../../../../shared/ui/icons";
import { formatRelativeCompact } from "../../../../shared/lib/relativeTime";
import {
  buildCommentAgentPrompt,
  commentThreadCounts,
  lastCommentMessage,
  threadIsUnread,
  validateCommentText,
} from "../../model/canvasComments";
import { layerLabel, findLayer } from "../../model/canvasSelection";
import type {
  CanvasCommentMessage,
  CanvasCommentThread,
  CanvasPage,
  DesignFrame,
} from "../../model/types";
import {
  clampPointToFrame,
  commentPinAnchor,
  commentPinScale,
  commentPinWorldBox,
  commentPinWorldSize,
  type PinBox,
  type PinPoint,
} from "./canvasPinPlacement";

export interface CommentDraft {
  frameId: string;
  /** Frame-local coordinates. */
  x: number;
  y: number;
  layerId: string | null;
}

// ---------------------------------------------------------------------------
// Pins (rendered inside the transformed world element)
// ---------------------------------------------------------------------------

export interface CanvasCommentPinsProps {
  frames: readonly DesignFrame[];
  threads: readonly CanvasCommentThread[];
  layerBoxes: ReadonlyMap<string, PinBox | null | undefined>;
  zoom: number;
  activeThreadId: string | null;
  onSelect(threadId: string): void;
  onMove(threadId: string, point: PinPoint): void;
}

export function CanvasCommentPins({
  frames,
  threads,
  layerBoxes,
  zoom,
  activeThreadId,
  onSelect,
  onMove,
}: CanvasCommentPinsProps) {
  const safeZoom = Math.max(0.05, zoom);
  const frameById = new Map(frames.map((frame) => [frame.id, frame]));
  const visible: Array<{ frame: DesignFrame; thread: CanvasCommentThread }> = [];
  for (const thread of threads) {
    const frame = frameById.get(thread.frameId);
    if (!frame || frame.hidden) continue;
    if (thread.status === "resolved" && thread.id !== activeThreadId) continue;
    visible.push({ frame, thread });
  }
  return (
    <div
      data-canvas-comment-pins
      className="pointer-events-none absolute left-0 top-0"
      style={
        {
          "--canvas-pin-scale": String(commentPinScale(safeZoom)),
        } as CSSProperties
      }
    >
      {visible.map(({ frame, thread }) => (
        <CommentPin
          key={thread.id}
          frame={frame}
          thread={thread}
          layerBox={thread.layerId ? layerBoxes.get(thread.layerId) : null}
          zoom={safeZoom}
          active={thread.id === activeThreadId}
          onSelect={onSelect}
          onMove={onMove}
        />
      ))}
    </div>
  );
}

function CommentPin({
  frame,
  thread,
  layerBox,
  zoom,
  active,
  onSelect,
  onMove,
}: {
  frame: DesignFrame;
  thread: CanvasCommentThread;
  layerBox: PinBox | null | undefined;
  zoom: number;
  active: boolean;
  onSelect(threadId: string): void;
  onMove(threadId: string, point: PinPoint): void;
}) {
  const size = commentPinWorldSize(zoom);
  const box = commentPinWorldBox(frame, thread, thread.layerId ? layerBox : null, size);
  const unread = threadIsUnread(thread);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    anchorLocal: PinPoint;
    moved: boolean;
  } | null>(null);

  const anchorLocal = commentPinAnchor(frame, thread, thread.layerId ? layerBox : null);

  return (
    <button
      type="button"
      data-canvas-comment-pin={thread.id}
      data-canvas-comment-frame={thread.frameId}
      data-canvas-comment-status={thread.status}
      data-canvas-comment-unread={unread ? "" : undefined}
      data-canvas-comment-active={active ? "" : undefined}
      aria-label={`Comment thread on ${frame.title || "frame"} (${thread.messages.length} ${
        thread.messages.length === 1 ? "message" : "messages"
      })`}
      aria-pressed={active}
      title={thread.messages[0]?.text ?? "Comment"}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        event.preventDefault();
        dragRef.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          anchorLocal,
          moved: false,
        };
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // ignore
        }
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        if (!drag.moved && Math.hypot(dx, dy) < 3) return;
        drag.moved = true;
        event.currentTarget.style.transform = `translate(${dx / zoom}px, ${dy / zoom}px)`;
      }}
      onPointerUp={(event) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        dragRef.current = null;
        event.currentTarget.style.transform = "";
        try {
          event.currentTarget.releasePointerCapture(event.pointerId);
        } catch {
          // ignore
        }
        if (!drag.moved) {
          onSelect(thread.id);
          return;
        }
        const dx = (event.clientX - drag.startX) / zoom;
        const dy = (event.clientY - drag.startY) / zoom;
        onMove(
          thread.id,
          clampPointToFrame(frame, {
            x: drag.anchorLocal.x + dx,
            y: drag.anchorLocal.y + dy,
          }),
        );
      }}
      onPointerCancel={(event) => {
        dragRef.current = null;
        event.currentTarget.style.transform = "";
      }}
      className={`pointer-events-auto absolute grid cursor-grab touch-none place-items-center rounded-full border text-[11px] font-semibold shadow-raised active:cursor-grabbing ${
        active
          ? "border-[color:var(--canvas-accent)] bg-surface text-[color:var(--canvas-accent)] ring-2 ring-[color:var(--canvas-hover)]"
          : thread.status === "resolved"
            ? "border-stroke bg-surface text-content-muted"
            : "border-[color:var(--canvas-accent)] bg-surface text-content hover:border-[color:var(--canvas-accent)]"
      }`}
      style={{
        left: box.x,
        top: box.y,
        width: size,
        height: size,
        fontSize: Math.max(9, 11 / zoom),
        lineHeight: 1,
        transformOrigin: "top left",
      }}
    >
      {thread.status === "resolved" ? (
        <Check className="size-3" strokeWidth={2} />
      ) : (
        thread.messages.length
      )}
      {unread ? (
        <span
          aria-hidden
          className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-[var(--canvas-accent)]"
          style={{ width: 6 / zoom, height: 6 / zoom }}
        />
      ) : null}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Comments panel
// ---------------------------------------------------------------------------

export interface CanvasCommentsPanelProps {
  workTitle: string;
  frames: readonly DesignFrame[];
  threads: readonly CanvasCommentThread[];
  activeThreadId: string | null;
  draft: CommentDraft | null;
  readOnly?: boolean;
  /** Every page of the work; the list spans pages. Defaults to the current page. */
  pages?: readonly CanvasPage[];
  /** Current page id, used by the "This page" filter and page labels. */
  pageId?: string;
  onClose(): void;
  onSelectThread(threadId: string | null): void;
  /** Opens a thread that lives on another page (the caller switches pages first). */
  onOpenPageThread?(pageId: string, threadId: string): void;
  onCreate(draft: CommentDraft, text: string): void;
  onCancelDraft(): void;
  onReply(threadId: string, text: string): void;
  onEditMessage(threadId: string, messageId: string, text: string): void;
  onDeleteMessage(threadId: string, messageId?: string): void;
  onResolve(threadId: string, resolved: boolean): void;
  onAskAgent(thread: CanvasCommentThread): void;
  /** Fills the parent side panel instead of floating as an overlay card. */
  embedded?: boolean;
}

type CommentSort = "newest" | "oldest" | "page";
type CommentAuthorFilter = "anyone" | "user" | "agent";
type CommentPageFilter = "any" | "current";

/** "Show resolved" is remembered across sessions. */
const SHOW_RESOLVED_KEY = "vibegrid:canvas-comments-show-resolved";

function readShowResolved(): boolean {
  try {
    return localStorage.getItem(SHOW_RESOLVED_KEY) !== "false";
  } catch {
    return true;
  }
}

function writeShowResolved(value: boolean): void {
  try {
    localStorage.setItem(SHOW_RESOLVED_KEY, String(value));
  } catch {
    // Remembering the toggle is a convenience only.
  }
}

interface PageThreads {
  id: string;
  title: string;
  frames: readonly DesignFrame[];
  comments: readonly CanvasCommentThread[];
}

interface PageThreadEntry {
  thread: CanvasCommentThread;
  owner: PageThreads;
  order: number;
}

function commentTargetLabel(frame: DesignFrame | null, thread: CanvasCommentThread): string {
  const frameTitle = frame?.title || "frame";
  if (frame && thread.layerId) {
    return layerLabelFor(frame, thread.layerId) ?? frameTitle;
  }
  return frameTitle;
}

function FilterGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="py-0.5">
      <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wide text-content-muted">
        {label}
      </div>
      {children}
    </div>
  );
}

function FilterRadio({
  checked,
  onSelect,
  dataAttr,
  children,
}: {
  checked: boolean;
  onSelect(): void;
  dataAttr: Record<string, string>;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      {...dataAttr}
      onClick={onSelect}
      className="flex h-7 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-[12px] text-content hover:bg-content/8 focus-visible:bg-content/8 focus-visible:outline-none"
    >
      <span className="min-w-0 truncate">{children}</span>
      {checked ? <Check className="size-3 shrink-0 text-accent" strokeWidth={2} /> : null}
    </button>
  );
}

export function CanvasCommentsPanel({
  workTitle,
  frames,
  threads,
  activeThreadId,
  draft,
  readOnly = false,
  pages,
  pageId,
  onClose,
  onSelectThread,
  onOpenPageThread,
  onCreate,
  onCancelDraft,
  onReply,
  onEditMessage,
  onDeleteMessage,
  onResolve,
  onAskAgent,
  embedded = false,
}: CanvasCommentsPanelProps) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<CommentSort>("newest");
  const [author, setAuthor] = useState<CommentAuthorFilter>("anyone");
  const [pageFilter, setPageFilter] = useState<CommentPageFilter>("any");
  const [showResolved, setShowResolved] = useState<boolean>(readShowResolved);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const panelRef = useRef<HTMLElement>(null);

  const toggleResolved = (value: boolean) => {
    setShowResolved(value);
    writeShowResolved(value);
  };

  useEffect(() => {
    if (!filtersOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const root = panelRef.current;
      if (root && event.target instanceof Node && root.contains(event.target)) {
        const target = event.target as HTMLElement;
        if (
          target.closest?.("[data-comment-filter-menu], [data-comment-filters]")
        )
          return;
      }
      setFiltersOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setFiltersOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [filtersOpen]);

  const pageList = useMemo<PageThreads[]>(() => {
    if (pages && pages.length > 0) {
      return pages.map((page) => ({
        id: page.id,
        title: page.title || "Untitled page",
        frames: page.frames,
        comments: page.comments,
      }));
    }
    return [
      {
        id: pageId ?? "current",
        title: "",
        frames,
        comments: threads,
      },
    ];
  }, [pages, pageId, frames, threads]);
  const currentPageId = pageId ?? pageList[0]?.id ?? "current";
  const all = useMemo<PageThreadEntry[]>(
    () =>
      pageList.flatMap((owner, order) =>
        owner.comments.map((thread) => ({ thread, owner, order })),
      ),
    [pageList],
  );
  const counts = commentThreadCounts(all.map((entry) => entry.thread));
  const needle = query.trim().toLowerCase();
  const shown = all
    .filter(({ thread, owner }) => {
      if (!showResolved && thread.status === "resolved") return false;
      if (pageFilter === "current" && owner.id !== currentPageId) return false;
      if (author !== "anyone" && thread.messages[0]?.author !== author) return false;
      if (!needle) return true;
      return thread.messages.some((message) =>
        message.text.toLowerCase().includes(needle),
      );
    })
    .sort((a, b) => {
      const aTime = lastCommentMessage(a.thread)?.createdAt ?? a.thread.updatedAt;
      const bTime = lastCommentMessage(b.thread)?.createdAt ?? b.thread.updatedAt;
      const byTime = aTime - bTime;
      if (sort === "page") {
        const byPage = a.order - b.order;
        if (byPage !== 0) return byPage;
        return byTime;
      }
      return sort === "oldest" ? byTime : -byTime;
    });
  const openList = shown.filter(({ thread }) => thread.status === "open");
  const resolvedList = shown.filter(({ thread }) => thread.status === "resolved");
  const activeThread =
    threads.find((thread) => thread.id === activeThreadId) ?? null;
  const frameById = new Map(frames.map((frame) => [frame.id, frame]));
  const draftFrame = draft ? frameById.get(draft.frameId) : undefined;

  const renderRow = ({ thread, owner }: PageThreadEntry) => {
    const frame = owner.frames.find((item) => item.id === thread.frameId) ?? null;
    const title = commentTargetLabel(frame, thread);
    const pageTitle =
      sort === "page" || pageFilter === "any" ? owner.title : null;
    return (
      <ThreadRow
        key={thread.id}
        thread={thread}
        title={title}
        pageTitle={pageTitle && pageTitle !== title ? pageTitle : null}
        active={thread.id === activeThreadId}
        onSelect={() => {
          if (owner.id === currentPageId) onSelectThread(thread.id);
          else onOpenPageThread?.(owner.id, thread.id);
        }}
        onReopen={
          thread.status === "resolved" && owner.id === currentPageId && !readOnly
            ? () => onResolve(thread.id, false)
            : null
        }
      />
    );
  };

  return (
    <aside
      ref={panelRef}
      data-canvas-comments-panel
      aria-label="Comments"
      title={workTitle ? `Comments — ${workTitle}` : "Comments"}
      className={
        embedded
          ? "relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface text-content"
          : "absolute bottom-2 right-2 top-2 z-20 flex w-72 flex-col overflow-hidden rounded-xl border border-stroke bg-surface text-content shadow-raised"
      }
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-stroke px-3 py-2">
        <MessageSquare className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
        <span className="text-[12px] font-medium text-content">Comments</span>
        <span
          data-comment-counts
          className="min-w-0 flex-1 truncate text-[11px] text-content-muted"
        >
          {counts.open} open · {counts.resolved} resolved
          {counts.unread > 0 ? ` · ${counts.unread} unread` : ""}
        </span>
        <button
          type="button"
          data-comment-close
          title="Close comments"
          aria-label="Close comments"
          onClick={onClose}
          className="grid size-6 shrink-0 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content"
        >
          <X className="size-3.5" strokeWidth={1.75} />
        </button>
      </header>

      {draft ? (
        <NewThreadComposer
          key={`${draft.frameId}:${draft.x}:${draft.y}:${draft.layerId ?? ""}`}
          frameTitle={draftFrame?.title || "Untitled frame"}
          layerName={
            draft.layerId && draftFrame
              ? layerLabelFor(draftFrame, draft.layerId)
              : null
          }
          disabled={readOnly}
          onCancel={onCancelDraft}
          onSubmit={(text) => onCreate(draft, text)}
        />
      ) : activeThread ? (
        <ThreadCard
          key={activeThread.id}
          thread={activeThread}
          frame={frameById.get(activeThread.frameId) ?? null}
          readOnly={readOnly}
          onBack={() => onSelectThread(null)}
          onReply={(text) => onReply(activeThread.id, text)}
          onEditMessage={(messageId, text) =>
            onEditMessage(activeThread.id, messageId, text)
          }
          onDeleteMessage={(messageId) =>
            onDeleteMessage(activeThread.id, messageId)
          }
          onDeleteThread={() => onDeleteMessage(activeThread.id)}
          onResolve={(resolved) => onResolve(activeThread.id, resolved)}
          onAskAgent={() => onAskAgent(activeThread)}
        />
      ) : all.length === 0 ? (
        <p
          data-comment-empty
          className="px-4 py-6 text-center text-[12px] text-content-muted"
        >
          No comments yet. Press C to pin one on the canvas.
        </p>
      ) : (
        <>
          <div className="flex shrink-0 items-center gap-1 px-2 pb-1 pt-2">
            <div className="relative min-w-0 flex-1">
              <Search
                aria-hidden
                className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-content-muted"
                strokeWidth={1.75}
              />
              <input
                data-comment-search
                type="search"
                value={query}
                placeholder="Search comments"
                aria-label="Search comments"
                onChange={(event) => setQuery(event.target.value)}
                className="h-7 w-full rounded-md border border-stroke bg-transparent pl-7 pr-2 text-[12px] text-content outline-none placeholder:text-content-muted focus-visible:border-accent"
              />
            </div>
            <button
              type="button"
              data-comment-filters
              title="Sort and filter"
              aria-label="Sort and filter"
              aria-haspopup="menu"
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen((open) => !open)}
              className={`grid size-7 shrink-0 place-items-center rounded-md ${
                filtersOpen
                  ? "bg-accent/15 text-accent"
                  : "text-content-muted hover:bg-content/10 hover:text-content"
              }`}
            >
              <ListFilter className="size-3.5" strokeWidth={1.75} />
            </button>
          </div>
          {filtersOpen ? (
            <div
              data-comment-filter-menu
              role="menu"
              aria-label="Sort and filter"
              className="absolute right-2 top-11 z-30 w-52 rounded-xl border border-stroke bg-surface p-1 shadow-raised"
            >
              <FilterGroup label="Sort">
                <FilterRadio
                  checked={sort === "newest"}
                  dataAttr={{ "data-comment-sort": "newest" }}
                  onSelect={() => setSort("newest")}
                >
                  Newest first
                </FilterRadio>
                <FilterRadio
                  checked={sort === "oldest"}
                  dataAttr={{ "data-comment-sort": "oldest" }}
                  onSelect={() => setSort("oldest")}
                >
                  Oldest first
                </FilterRadio>
                <FilterRadio
                  checked={sort === "page"}
                  dataAttr={{ "data-comment-sort": "page" }}
                  onSelect={() => setSort("page")}
                >
                  By page
                </FilterRadio>
              </FilterGroup>
              <div role="separator" className="my-1 h-px bg-stroke" />
              <FilterGroup label="Author">
                <FilterRadio
                  checked={author === "anyone"}
                  dataAttr={{ "data-comment-author": "anyone" }}
                  onSelect={() => setAuthor("anyone")}
                >
                  Anyone
                </FilterRadio>
                <FilterRadio
                  checked={author === "user"}
                  dataAttr={{ "data-comment-author": "user" }}
                  onSelect={() => setAuthor("user")}
                >
                  You
                </FilterRadio>
                <FilterRadio
                  checked={author === "agent"}
                  dataAttr={{ "data-comment-author": "agent" }}
                  onSelect={() => setAuthor("agent")}
                >
                  Agent
                </FilterRadio>
              </FilterGroup>
              <div role="separator" className="my-1 h-px bg-stroke" />
              <FilterGroup label="Page">
                <FilterRadio
                  checked={pageFilter === "any"}
                  dataAttr={{ "data-comment-page": "any" }}
                  onSelect={() => setPageFilter("any")}
                >
                  Any page
                </FilterRadio>
                <FilterRadio
                  checked={pageFilter === "current"}
                  dataAttr={{ "data-comment-page": "current" }}
                  onSelect={() => setPageFilter("current")}
                >
                  This page
                </FilterRadio>
              </FilterGroup>
              <div role="separator" className="my-1 h-px bg-stroke" />
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={showResolved}
                data-comment-show-resolved
                onClick={() => toggleResolved(!showResolved)}
                className="flex h-7 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-[12px] text-content hover:bg-content/8 focus-visible:bg-content/8 focus-visible:outline-none"
              >
                <span className="min-w-0 truncate">Show resolved</span>
                {showResolved ? (
                  <Check className="size-3 shrink-0 text-accent" strokeWidth={2} />
                ) : null}
              </button>
            </div>
          ) : null}
          <div className="min-h-0 flex-1 overflow-y-auto pb-2">
            {shown.length === 0 ? (
              <p className="px-4 py-6 text-center text-[12px] text-content-muted">
                No comments match your filters
              </p>
            ) : (
              <>
                <div
                  data-comment-open-count
                  className="flex items-center justify-between gap-2 px-3.5 pb-1 pt-1 text-[10px] text-content-muted"
                >
                  <span className="shrink-0">Open · {openList.length}</span>
                </div>
                <div className="flex flex-col gap-px px-1.5">
                  {openList.map(renderRow)}
                </div>
                {resolvedList.length > 0 ? (
                  <div className="flex flex-col gap-px px-1.5 pt-2.5">
                    <span
                      data-comment-resolved-count
                      className="px-2 py-1 text-[10px] text-content-muted"
                    >
                      Resolved · {resolvedList.length}
                    </span>
                    {resolvedList.map(renderRow)}
                  </div>
                ) : null}
              </>
            )}
          </div>
        </>
      )}
    </aside>
  );
}

function layerLabelFor(frame: DesignFrame, layerId: string): string | null {
  const layer = findLayer(frame.layers, layerId);
  return layer ? layerLabel(layer) : null;
}

function ThreadRow({
  thread,
  title,
  pageTitle,
  active,
  onSelect,
  onReopen,
}: {
  thread: CanvasCommentThread;
  title: string;
  /** The thread's page, when the list spans pages. */
  pageTitle: string | null;
  active: boolean;
  onSelect(): void;
  onReopen: (() => void) | null;
}) {
  const resolved = thread.status === "resolved";
  const unread = !resolved && threadIsUnread(thread);
  const first = thread.messages[0];
  const replies = thread.messages.filter((message) => message.author === "agent");
  const lastReply = replies[replies.length - 1];
  const lastActivity = lastCommentMessage(thread)?.createdAt ?? thread.updatedAt;
  const time = formatRelativeCompact(lastActivity, Date.now());
  const agentAuthor = first?.author === "agent";
  return (
    <div
      data-canvas-thread={thread.id}
      data-canvas-thread-status={thread.status}
      className={`group relative flex items-stretch rounded-md ${
        active ? "bg-content/10" : "hover:bg-content/8"
      } ${resolved && onReopen ? "pe-16" : ""}`}
    >
      <button
        type="button"
        data-canvas-thread-row
        onClick={onSelect}
        className="flex min-w-0 flex-1 items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-1 focus-visible:ring-accent"
      >
        <span
          aria-hidden
          className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-semibold ${
            resolved
              ? "bg-content-muted/45 text-white"
              : agentAuthor
                ? "border border-stroke bg-surface text-content-muted"
                : "bg-accent text-white"
          }`}
        >
          {resolved ? (
            <Check className="size-2.5" strokeWidth={3} />
          ) : agentAuthor ? (
            <Bot className="size-3" strokeWidth={2} />
          ) : (
            "Y"
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-px">
          <span className="flex items-baseline justify-between gap-2">
            <span
              className={`min-w-0 truncate text-[11px] font-medium ${
                resolved ? "text-content-muted" : "text-content"
              }`}
            >
              {title}
              {pageTitle ? (
                <span className="font-normal text-content-muted">{` · ${pageTitle}`}</span>
              ) : null}
            </span>
            {!resolved ? (
              <span className="flex shrink-0 items-center gap-1 text-[10px] text-content-muted">
                {unread ? (
                  <span
                    data-canvas-thread-unread
                    role="img"
                    aria-label="Unread"
                    className="size-1.5 rounded-full bg-accent"
                  />
                ) : null}
                {time}
              </span>
            ) : null}
          </span>
          <span
            className={`line-clamp-2 break-words text-[12px] ${
              resolved ? "text-content-muted" : "text-content"
            }`}
          >
            {first?.text ?? "No messages"}
          </span>
          {lastReply && !resolved ? (
            <span className="flex items-center gap-1 pt-0.5 text-[10px] text-content-muted">
              <Bot aria-hidden className="size-2.5" strokeWidth={2} />
              {`Agent replied · ${replies.length}`}
            </span>
          ) : null}
        </span>
      </button>
      {resolved && onReopen ? (
        <button
          type="button"
          data-comment-reopen={thread.id}
          onClick={(event) => {
            event.stopPropagation();
            onReopen();
          }}
          className="absolute right-2 top-1/2 h-6 -translate-y-1/2 rounded-md border border-stroke px-2 text-[11px] text-content hover:bg-content/10"
        >
          Reopen
        </button>
      ) : null}
    </div>
  );
}

function NewThreadComposer({
  frameTitle,
  layerName,
  disabled,
  onCancel,
  onSubmit,
}: {
  frameTitle: string;
  layerName: string | null;
  disabled: boolean;
  onCancel(): void;
  onSubmit(text: string): void;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    const validation = validateCommentText(text);
    if (!validation.ok) {
      setError(validation.error);
      return;
    }
    setError(null);
    onSubmit(validation.text);
  };
  return (
    <div data-comment-composer className="flex min-h-0 flex-1 flex-col gap-2 p-3">
      <div className="text-[11px] text-content-muted">
        New comment on <span className="text-content">{frameTitle}</span>
        {layerName ? <> · {layerName}</> : null}
      </div>
      <textarea
        data-comment-new-input
        aria-label="New comment"
        value={text}
        disabled={disabled}
        placeholder="What should change here?"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            submit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          }
        }}
        className="min-h-20 flex-1 resize-none rounded-lg border border-stroke bg-transparent p-2 text-[12px] text-content outline-none placeholder:text-content-muted focus-visible:border-accent"
      />
      {error ? (
        <p role="alert" className="text-[11px] text-state-danger">
          {error}
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-1.5">
        <button
          type="button"
          data-comment-new-cancel
          onClick={onCancel}
          className="h-7 rounded-md px-2.5 text-[12px] text-content-muted hover:bg-content/10 hover:text-content"
        >
          Cancel
        </button>
        <button
          type="button"
          data-comment-new-submit
          disabled={disabled}
          onClick={submit}
          className="h-7 rounded-md bg-accent/15 px-2.5 text-[12px] font-medium text-accent hover:bg-accent/25 disabled:opacity-40"
        >
          Comment
        </button>
      </div>
    </div>
  );
}

function ThreadCard({
  thread,
  frame,
  readOnly,
  onBack,
  onReply,
  onEditMessage,
  onDeleteMessage,
  onDeleteThread,
  onResolve,
  onAskAgent,
}: {
  thread: CanvasCommentThread;
  frame: DesignFrame | null;
  readOnly: boolean;
  onBack(): void;
  onReply(text: string): void;
  onEditMessage(messageId: string, text: string): void;
  onDeleteMessage(messageId: string): void;
  onDeleteThread(): void;
  onResolve(resolved: boolean): void;
  onAskAgent(): void;
}) {
  const [reply, setReply] = useState("");
  const [replyError, setReplyError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const resolved = thread.status === "resolved";

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [thread.messages.length]);

  const submitReply = () => {
    const validation = validateCommentText(reply);
    if (!validation.ok) {
      setReplyError(validation.error);
      return;
    }
    setReplyError(null);
    setReply("");
    onReply(validation.text);
  };

  const startEdit = (message: CanvasCommentMessage) => {
    setEditingId(message.id);
    setEditText(message.text);
    setEditError(null);
  };

  const submitEdit = () => {
    if (!editingId) return;
    const validation = validateCommentText(editText);
    if (!validation.ok) {
      setEditError(validation.error);
      return;
    }
    setEditError(null);
    onEditMessage(editingId, validation.text);
    setEditingId(null);
  };

  const layerName =
    thread.layerId && frame ? layerLabelFor(frame, thread.layerId) : null;

  return (
    <div data-canvas-thread-card={thread.id} className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-stroke px-2 py-1.5">
        <button
          type="button"
          data-comment-back
          title="Back to comments"
          aria-label="Back to comments"
          onClick={onBack}
          className="grid size-6 shrink-0 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content"
        >
          <ChevronLeft className="size-3.5" strokeWidth={1.75} />
        </button>
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-content">
          {frame?.title || "Untitled frame"}
          {layerName ? <span className="text-content-muted"> · {layerName}</span> : null}
        </span>
        <span
          data-canvas-thread-status
          className={`shrink-0 rounded-full px-1.5 text-[10px] leading-4 ${
            resolved
              ? "bg-content/10 text-content-muted"
              : "bg-accent/15 text-accent"
          }`}
        >
          {resolved ? "Resolved" : "Open"}
        </span>
      </div>

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-3">
        <div className="flex flex-col gap-2.5">
          {thread.messages.map((message) => {
            const own = message.author === "user";
            const editing = editingId === message.id;
            return (
              <article
                key={message.id}
                data-canvas-comment-message={message.id}
                data-comment-author={message.author}
                className={`rounded-lg border px-2.5 py-2 text-[12px] ${
                  own
                    ? "border-stroke bg-content/[.03] text-content"
                    : "border-accent/30 bg-accent/[.06] text-content"
                }`}
              >
                <header className="mb-1 flex items-center gap-1.5 text-[10px] text-content-muted">
                  {own ? null : (
                    <Bot className="size-3 shrink-0 text-accent" strokeWidth={1.75} />
                  )}
                  <span className="font-medium">
                    {own ? "You" : "Agent"}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    {formatCommentTime(message.createdAt)}
                  </span>
                  {own && !readOnly && !editing ? (
                    <>
                      <button
                        type="button"
                        data-comment-edit-message={message.id}
                        onClick={() => startEdit(message)}
                        className="rounded px-1 text-[10px] text-content-muted hover:bg-content/10 hover:text-content"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        data-comment-delete-message={message.id}
                        title="Delete message"
                        aria-label="Delete message"
                        onClick={() => onDeleteMessage(message.id)}
                        className="grid size-4 place-items-center rounded text-content-muted hover:bg-content/10 hover:text-state-danger"
                      >
                        <Trash2 className="size-3" strokeWidth={1.75} />
                      </button>
                    </>
                  ) : null}
                </header>
                {editing ? (
                  <div className="flex flex-col gap-1.5">
                    <textarea
                      data-comment-edit-input
                      aria-label="Edit message"
                      value={editText}
                      onChange={(event) => setEditText(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                          event.preventDefault();
                          submitEdit();
                        } else if (event.key === "Escape") {
                          event.preventDefault();
                          setEditingId(null);
                        }
                      }}
                      className="min-h-16 resize-none rounded-md border border-stroke bg-transparent p-1.5 text-[12px] text-content outline-none focus-visible:border-accent"
                    />
                    {editError ? (
                      <p role="alert" className="text-[11px] text-state-danger">
                        {editError}
                      </p>
                    ) : null}
                    <div className="flex justify-end gap-1">
                      <button
                        type="button"
                        data-comment-edit-cancel
                        onClick={() => setEditingId(null)}
                        className="h-6 rounded-md px-2 text-[11px] text-content-muted hover:bg-content/10 hover:text-content"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        data-comment-edit-save
                        onClick={submitEdit}
                        className="h-6 rounded-md bg-accent/15 px-2 text-[11px] font-medium text-accent hover:bg-accent/25"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="whitespace-pre-wrap break-words">{message.text}</p>
                )}
              </article>
            );
          })}
        </div>
      </div>

      <div className="flex shrink-0 flex-col gap-1.5 border-t border-stroke p-2.5">
        {readOnly ? null : (
          <>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-comment-ask-agent
                title="Ask the agent to address this thread"
                onClick={onAskAgent}
                className="flex h-7 items-center gap-1 rounded-md border border-stroke px-2 text-[11px] font-medium text-content hover:bg-content/10"
              >
                <Bot className="size-3" strokeWidth={1.75} />
                Ask agent
              </button>
              <span className="flex-1" />
              <button
                type="button"
                data-comment-resolve
                onClick={() => onResolve(!resolved)}
                className="h-7 rounded-md border border-stroke px-2 text-[11px] font-medium text-content hover:bg-content/10"
              >
                {resolved ? "Reopen" : "Resolve"}
              </button>
              <button
                type="button"
                data-comment-delete-thread
                title="Delete thread"
                aria-label="Delete thread"
                onClick={onDeleteThread}
                className="grid h-7 w-7 place-items-center rounded-md border border-stroke text-content-muted hover:bg-content/10 hover:text-state-danger"
              >
                <Trash2 className="size-3" strokeWidth={1.75} />
              </button>
            </div>
            <textarea
              data-comment-reply-input
              aria-label="Reply"
              value={reply}
              placeholder="Reply…"
              onChange={(event) => setReply(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  submitReply();
                }
              }}
              className="min-h-14 resize-none rounded-lg border border-stroke bg-transparent p-2 text-[12px] text-content outline-none placeholder:text-content-muted focus-visible:border-accent"
            />
            {replyError ? (
              <p role="alert" className="text-[11px] text-state-danger">
                {replyError}
              </p>
            ) : null}
            <div className="flex justify-end">
              <button
                type="button"
                data-comment-reply-submit
                onClick={submitReply}
                className="h-7 rounded-md bg-accent/15 px-2.5 text-[12px] font-medium text-accent hover:bg-accent/25"
              >
                Reply
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function formatCommentTime(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return "";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function commentAgentPromptFor(
  thread: CanvasCommentThread,
  workTitle: string,
  frame: DesignFrame | null,
): string {
  const layerName =
    thread.layerId && frame ? layerLabelFor(frame, thread.layerId) : null;
  return buildCommentAgentPrompt(thread, {
    workTitle,
    frameTitle: frame?.title,
    layerLabel: layerName ?? undefined,
  });
}
