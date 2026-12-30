import { useEffect, useState, type DragEvent } from "react";
import { OverlayNav } from "../../../app/shell/TitleBar";
import { WindowControls } from "../../../app/shell/WindowControls";
import { IS_MAC } from "../../../platform/tauri/platform";
import { DashboardSquare, GitPullRequest } from "../../../shared/ui/icons";
import { Segmented } from "../../../shared/ui/Segmented";
import { formatRelativeAgo } from "../../../shared/lib/relativeTime";
import { HarnessIcon } from "../../sessions/ui/HarnessIcon";
import { HARNESS_TITLE } from "../../sessions/model/session";
import { useThreadPullRequests } from "../../sessions/model/pullRequestLedger";
import {
  BOARD_ATTENTION_LABELS,
  BOARD_COLUMN_LABELS,
  BOARD_COLUMN_ORDER,
  attentionCards,
  type BoardAttentionFlag,
  type BoardCard,
  type BoardColumnKey,
} from "../model/board";
import {
  applyCardOrder,
  loadColumnOrder,
  moveWithinColumn,
  saveColumnOrder,
  type ColumnOrder,
} from "../model/boardOrder";

import type { Filters } from "../model/workflow";
export type Surface = {
  filters: Filters;
  update: (patch: Filters) => void;
  columns: BoardColumnKey[];
  toolbar: React.ReactNode;
  empty: React.ReactNode;
  move: (card: BoardCard, to: BoardColumnKey) => void;
};
type Props = {
  surface?: Surface;
  tabbed?: boolean;
  besideRail?: boolean;
  compactRail?: boolean;
  cwd: string;
  cards: BoardCard[];
  onClose: () => void;
  onToggleSidebar?: () => void;
  onOpenSession: (sessionId: string) => void;
  onOpenTodo?: (todoId: string) => void;
};

type BoardMode = "classic" | "attention" | "workflow";

const MODE_OPTIONS = [
  { value: "classic", label: "Classic" },
  { value: "attention", label: "Attention" },
] as const;

const STATUS_DOT: Record<BoardColumnKey, string> = {
  ready: "bg-accent",
  draft: "bg-content/35",
  inProgress: "bg-state-working",
  awaitingYou: "bg-state-waiting-fg",
  done: "bg-state-success",
};

const FLAG_CLASS: Record<BoardAttentionFlag, string> = {
  failed: "text-state-danger",
  stuck: "text-state-waiting-fg",
  "awaiting-approval": "text-state-waiting-fg",
  "awaiting-input": "text-state-waiting-fg",
  "needs-review": "text-state-working",
};

function initialOrder(
  cwd: string,
  columns: readonly BoardColumnKey[],
): ColumnOrder {
  const order: ColumnOrder = {};
  for (const key of columns) {
    const ids = loadColumnOrder(cwd, key);
    if (ids.length > 0) order[key] = ids;
  }
  return order;
}

export function BoardView({
  surface,
  tabbed = false,
  besideRail = false,
  compactRail = false,
  cwd,
  cards,
  onClose,
  onToggleSidebar,
  onOpenSession,
  onOpenTodo,
}: Props) {
  const [localQuery, setQuery] = useState("");
  const [localStatus, setStatus] = useState<BoardColumnKey | "all">("all");
  const [announcement, setAnnouncement] = useState("");
  const [now, setNow] = useState(Date.now);
  const [localMode, setMode] = useState<BoardMode>("classic");
  const filters = surface?.filters;
  const mode = filters?.mode ?? (surface ? "workflow" : localMode);
  const columns =
    mode === "classic"
      ? BOARD_COLUMN_ORDER
      : (surface?.columns ?? BOARD_COLUMN_ORDER);
  const status = filters?.status ?? localStatus;
  const query = filters?.query ?? localQuery;
  const label = (key: BoardColumnKey) =>
    key.startsWith("custom:")
      ? key.slice(7)
      : mode === "workflow" && key === "draft"
        ? "Backlog"
        : BOARD_COLUMN_LABELS[key];
  const crossDrop = (to: BoardColumnKey) => {
    const card = cards.find((c) => c.id === drag?.id);
    if (card && card.column !== to) surface?.move(card, to);
    setDrag(null);
  };
  const [order, setOrder] = useState<ColumnOrder>(() =>
    initialOrder(cwd, columns),
  );
  const [drag, setDrag] = useState<{
    id: string;
    column: BoardColumnKey;
  } | null>(null);

  useEffect(() => {
    setOrder(initialOrder(cwd, columns));
  }, [cwd, columns]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const normalizedQuery = query.trim().toLocaleLowerCase();
  const matches = (card: BoardCard) =>
    (!normalizedQuery ||
      [
        card.title,
        ...(card.details ?? []),
        card.latestReplyPreview ?? "",
        card.harness ? HARNESS_TITLE[card.harness] : "Task",
      ].some((value) => value.toLocaleLowerCase().includes(normalizedQuery))) &&
    (mode === "attention" && surface
      ? !filters?.reason || card.flags.some((flag) => flag === filters.reason)
      : status === "all" || card.column === status);

  function orderedCards(column: BoardColumnKey): BoardCard[] {
    return applyCardOrder(
      cards.filter((card) => card.column === column),
      order[column],
    );
  }

  function persist(column: BoardColumnKey, ids: string[]) {
    setOrder((prev) => ({ ...prev, [column]: ids }));
    saveColumnOrder(cwd, column, ids);
  }

  function dropOnCard(target: BoardCard) {
    if (!drag || drag.column !== target.column) {
      crossDrop(target.column);
      return;
    }
    const ids = orderedCards(target.column).map((card) => card.id);
    persist(
      target.column,
      moveWithinColumn(ids, drag.id, ids.indexOf(target.id)),
    );
    setDrag(null);
  }

  function dropOnColumn(column: BoardColumnKey) {
    if (!drag || drag.column !== column) {
      crossDrop(column);
      return;
    }
    const ids = orderedCards(column).map((card) => card.id);
    persist(column, moveWithinColumn(ids, drag.id, ids.length));
    setDrag(null);
  }

  const attention =
    mode === "attention"
      ? attentionCards(cards.filter(matches), !!surface)
      : [];

  function moveCard(card: BoardCard, direction: -1 | 1) {
    const all = orderedCards(card.column);
    const visible = all.filter(matches);
    const index = visible.findIndex((item) => item.id === card.id);
    const target = visible[index + direction];
    if (!target) return;
    const ids = all.map((item) => item.id);
    persist(
      card.column,
      moveWithinColumn(ids, card.id, ids.indexOf(target.id)),
    );
    setAnnouncement(
      `${card.title} moved to position ${index + direction + 1} of ${visible.length} in ${label(card.column)}.`,
    );
  }

  return (
    <div
      role="region"
      aria-label="Board"
      data-app-board
      className="flex min-h-0 min-w-0 flex-1 flex-col text-content"
    >
      {!tabbed ? (
        <div
          data-app-view-header
          className="flex h-9 shrink-0 select-none items-center border-b border-stroke"
          data-tauri-drag-region="deep"
        >
          {IS_MAC && compactRail ? <div className="w-4 shrink-0" /> : null}
          {IS_MAC && !besideRail ? <div className="w-[78px] shrink-0" /> : null}
          {besideRail ? null : (
            <OverlayNav onBack={onClose} onToggleSidebar={onToggleSidebar} />
          )}
          <div className="flex min-w-0 flex-1 items-center gap-2 px-3 text-[13px]">
            <DashboardSquare
              className="size-3.5 shrink-0 text-content/45"
              strokeWidth={1.75}
            />
            <span className="min-w-0 truncate text-content">Board</span>
          </div>
          <div className="mr-2 shrink-0">
            <Segmented<BoardMode>
              label="Board mode"
              value={mode}
              options={
                surface
                  ? [{ value: "workflow", label: "Workflow" }, ...MODE_OPTIONS]
                  : MODE_OPTIONS
              }
              onChange={(mode) =>
                surface ? surface.update({ mode }) : setMode(mode)
              }
              fitContent
            />
          </div>
          {IS_MAC ? null : <WindowControls />}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 border-b border-stroke px-3 py-2">
        <input
          type="search"
          aria-label="Search board"
          placeholder={
            surface ? "Search tasks, chats and labels" : "Search chats"
          }
          value={query}
          onChange={(event) =>
            surface
              ? surface.update({ query: event.target.value })
              : setQuery(event.target.value)
          }
          className="h-8 min-w-0 flex-1 rounded-md border border-stroke bg-transparent px-2 text-xs"
        />
        {surface && mode === "attention" ? (
          <select
            className="h-8 rounded border border-stroke bg-background-base px-2 text-xs"
            aria-label="Attention reason"
            value={filters?.reason ?? ""}
            onChange={(e) => surface.update({ reason: e.target.value })}
          >
            <option value="">All reasons</option>
            {Object.entries(BOARD_ATTENTION_LABELS).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </select>
        ) : (
          <select
            aria-label="Filter board by status"
            value={status}
            onChange={(event) =>
              surface
                ? surface.update({ status: event.target.value })
                : setStatus(event.target.value as BoardColumnKey | "all")
            }
            className="h-8 rounded-md border border-stroke bg-background-base px-2 text-xs"
          >
            <option value="all">All statuses</option>
            {columns.map((key) => (
              <option key={key} value={key}>
                {label(key)}
              </option>
            ))}
          </select>
        )}
        {surface?.toolbar}
      </div>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      {cards.length === 0 ? (
        <div
          data-board-empty
          className="flex flex-1 items-center justify-center text-[12px] text-content-muted"
        >
          {surface?.empty ?? "No chats in this project"}
        </div>
      ) : mode === "attention" ? (
        <div className="flex min-h-0 flex-1 justify-center overflow-y-auto p-3">
          {attention.length === 0 ? (
            <div
              data-board-empty
              className="flex flex-1 items-center justify-center text-[12px] text-content/40"
            >
              {query || filters?.reason || status !== "all"
                ? "No chats match these filters"
                : "Nothing needs you right now"}
            </div>
          ) : (
            <div className="flex w-full max-w-xl flex-col gap-2">
              {attention.map((card) => (
                <BoardCardView
                  key={card.id}
                  card={card}
                  columnLabel={label(card.column)}
                  draggable={false}
                  dragging={false}
                  onOpen={onOpenSession}
                  onOpenTodo={onOpenTodo}
                  now={now}
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 min-w-0 flex-1 items-stretch gap-3 overflow-x-auto overflow-y-hidden p-3">
          {columns.map((key) => {
            const columnCards = orderedCards(key).filter(matches);
            return (
              <section
                key={key}
                data-board-column={key}
                aria-label={label(key)}
                className="flex min-h-0 min-w-60 flex-1 basis-60 flex-col rounded-lg border border-content/10 bg-content/3"
                onDragOver={(event) => {
                  if (drag && (surface || drag.column === key))
                    event.preventDefault();
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  dropOnColumn(key);
                }}
              >
                <div className="flex h-11 shrink-0 items-center gap-2 px-3 text-[11px] font-medium text-content/70">
                  <span
                    aria-hidden
                    className={`size-1.5 shrink-0 rounded-full ${STATUS_DOT[key] ?? "bg-accent"}`}
                  />
                  <span className="min-w-0 flex-1 truncate">{label(key)}</span>
                  <span className="rounded-md bg-content/8 px-1.5 py-0.5 tabular-nums text-content-muted">
                    {columnCards.length}
                  </span>
                </div>
                <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
                  {columnCards.length === 0 ? (
                    <p className="px-1 py-2 text-xs text-content/40">
                      {query || status !== "all"
                        ? "No matching cards"
                        : "No cards yet"}
                    </p>
                  ) : null}
                  {columnCards.map((card) => (
                    <BoardCardView
                      key={card.id}
                      card={card}
                      columnLabel={label(card.column)}
                      draggable
                      dragging={drag?.id === card.id}
                      onOpen={onOpenSession}
                      onOpenTodo={onOpenTodo}
                      now={now}
                      onMove={(direction) => moveCard(card, direction)}
                      onDragStart={(event) => {
                        setDrag({ id: card.id, column: card.column });
                        event.dataTransfer?.setData("text/plain", card.id);
                        if (event.dataTransfer)
                          event.dataTransfer.effectAllowed = "move";
                      }}
                      onDragOver={(event) => {
                        if (drag && (surface || drag.column === card.column))
                          event.preventDefault();
                      }}
                      onDrop={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        dropOnCard(card);
                      }}
                      onDragEnd={() => setDrag(null)}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

type CardProps = {
  columnLabel: string;
  card: BoardCard;
  draggable: boolean;
  dragging: boolean;
  onOpen: (sessionId: string) => void;
  onOpenTodo?: (todoId: string) => void;
  now: number;
  onMove?: (direction: -1 | 1) => void;
  onDragStart?: (event: DragEvent<HTMLButtonElement>) => void;
  onDragOver?: (event: DragEvent<HTMLButtonElement>) => void;
  onDrop?: (event: DragEvent<HTMLButtonElement>) => void;
  onDragEnd?: () => void;
};

function BoardCardView({
  columnLabel,
  card,
  draggable,
  dragging,
  onOpen,
  onOpenTodo,
  now,
  onMove,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: CardProps) {
  const pullRequests = useThreadPullRequests(card.sessionId ?? card.id);
  return (
    <button
      type="button"
      data-board-card-id={card.id}
      draggable={draggable}
      aria-label={card.title}
      onClick={() =>
        card.todoId ? onOpenTodo?.(card.todoId) : onOpen(card.id)
      }
      aria-keyshortcuts={draggable ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
      title={
        draggable ? "Alt + Up or Down to reorder within this column" : undefined
      }
      onKeyDown={(event) => {
        if (
          !event.altKey ||
          (event.key !== "ArrowUp" && event.key !== "ArrowDown")
        )
          return;
        event.preventDefault();
        onMove?.(event.key === "ArrowUp" ? -1 : 1);
      }}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      className={`flex w-full shrink-0 flex-col gap-3 rounded-lg border border-content/10 bg-content/5 p-3 text-left transition-colors duration-150 ease-out hover:border-content/25 hover:bg-content/8 focus-visible:outline-2 focus-visible:outline-ring ${
        dragging ? "opacity-40" : ""
      } ${draggable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"}`}
    >
      <div className="flex w-full items-start justify-between gap-2">
        <span className="min-w-0 flex-1 break-words text-[13px] font-medium leading-snug text-content">
          {card.pinned ? "★ " : ""}
          {card.title}
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-content/8 px-2 py-1 text-[10px] font-medium leading-none text-content/65">
          <span
            aria-hidden
            className={`size-1.5 rounded-full ${STATUS_DOT[card.column]}`}
          />
          {columnLabel}
        </span>
      </div>
      {card.details && card.details.length > 0 && (
        <span className="flex flex-wrap gap-1 text-[10px] text-content-muted">
          {card.details.map((detail, index) => (
            <span
              key={index}
              className="max-w-full truncate rounded bg-content/5 px-1.5 py-0.5"
            >
              {detail}
            </span>
          ))}
        </span>
      )}
      {card.latestReplyPreview ? (
        <p
          data-board-preview
          className="line-clamp-2 break-words text-[11px] leading-snug text-content-muted"
        >
          {card.latestReplyPreview}
        </p>
      ) : null}
      {pullRequests.count > 0 ? (
        <span
          data-board-pull-requests
          className="flex items-center gap-0.5 text-[10px] text-accent"
          title={
            pullRequests.count === 1
              ? "1 pull request in this thread"
              : `${pullRequests.count} pull requests in this thread`
          }
        >
          <GitPullRequest className="size-3" strokeWidth={1.75} />
          {pullRequests.count}
        </span>
      ) : null}
      {card.flags.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {card.flags.map((flag) => (
            <span
              key={flag}
              className={`rounded-sm bg-content/8 px-1.5 py-0.5 text-[10px] ${FLAG_CLASS[flag]}`}
            >
              {BOARD_ATTENTION_LABELS[flag]}
            </span>
          ))}
        </div>
      ) : null}
      <div className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-content/8 pt-2.5 text-[11px] text-content-muted">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-content/65">
          {card.harness ? (
            <>
              <HarnessIcon harness={card.harness} className="size-4 shrink-0" />
              <span className="truncate">{HARNESS_TITLE[card.harness]}</span>
            </>
          ) : (
            <span className="truncate">Task</span>
          )}
        </span>
        {card.lastActivityAt != null &&
        formatRelativeAgo(card.lastActivityAt, now) ? (
          <span title={new Date(card.lastActivityAt).toLocaleString()}>
            Active {formatRelativeAgo(card.lastActivityAt, now)}
          </span>
        ) : (
          <span>No activity yet</span>
        )}
      </div>
    </button>
  );
}
