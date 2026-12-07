import { useEffect, useId, useRef, useState } from "react";
import { Popover, type PopoverDismissReason } from "../../../shared/ui/Popover";
import type { TaskListItem } from "../model/session";
import { taskListProgressLabel, taskProgressCounts } from "../model/taskList";
import { TaskStateMark } from "./TaskStateMark";

const PANEL_WIDTH = 380;
const PANEL_MAX_HEIGHT = 400;
const MAX_VISIBLE_TASKS = 100;

type Props = {
  listKey?: string;
  items: TaskListItem[];
  explanation?: string;
  /** Where the list came from; only the activity trail is inferred. */
  source?: "tool" | "markdown" | "activity";
  onSaveAsTask?: (item: TaskListItem) => void | Promise<void>;
  saveBlockedReason?: string;
};

export function TaskStrip({
  listKey,
  items,
  explanation,
  source = "tool",
  onSaveAsTask,
  saveBlockedReason,
}: Props) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [explanationExpanded, setExplanationExpanded] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const currentRow = useRef<HTMLLIElement | null>(null);
  const savingRef = useRef(false);
  const saveAttempt = useRef(0);
  const panelId = useId();
  const explanationId = useId();
  const blockedId = useId();
  const summaryId = useId();

  const { completed, actionable } = taskProgressCounts(items);
  const count = `${completed}/${items.length}`;
  const settled = completed === actionable;
  const current =
    items.find((item) => item.status === "in_progress") ??
    items.find((item) => item.status === "pending");
  const currentIndex = current
    ? items.findIndex((item) => item === current)
    : -1;
  const currentKey = current ? `${itemKey(current)}:${currentIndex}` : "";
  const progressLabel = taskListProgressLabel(items);
  const liveSummary = current
    ? `${progressLabel}. ${taskStatusLabel(current.status)}: ${current.text}`
    : progressLabel;
  const blocked = saveBlockedReason ?? saveError ?? undefined;
  const windowStart =
    !showAll && currentIndex >= MAX_VISIBLE_TASKS
      ? Math.max(
          0,
          Math.min(
            currentIndex - Math.floor(MAX_VISIBLE_TASKS / 2),
            items.length - MAX_VISIBLE_TASKS,
          ),
        )
      : 0;
  const windowEnd = showAll
    ? items.length
    : Math.min(items.length, windowStart + MAX_VISIBLE_TASKS);
  const visibleEntries = Array.from(
    { length: Math.max(0, windowEnd - windowStart) },
    (_, offset) => {
      const index = windowStart + offset;
      return { item: items[index], index };
    },
  );

  useEffect(() => {
    saveAttempt.current += 1;
    savingRef.current = false;
    setOpen(false);
    setSaving(false);
    setSaveError(null);
    setExplanationExpanded(false);
    setShowAll(false);
    setDismissed(false);
  }, [listKey]);

  useEffect(() => {
    setExplanationExpanded(false);
  }, [explanation]);

  useEffect(() => {
    saveAttempt.current += 1;
    savingRef.current = false;
    setSaving(false);
    setSaveError(null);
  }, [currentKey]);

  useEffect(
    () => () => {
      saveAttempt.current += 1;
    },
    [],
  );

  useEffect(() => {
    if (!settled) setDismissed(false);
  }, [settled]);

  useEffect(() => {
    if (items.length <= MAX_VISIBLE_TASKS) setShowAll(false);
  }, [items.length]);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const target = currentRow.current ?? panel.current;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView?.({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, currentKey, windowStart]);

  useEffect(() => {
    if (!open || !panel.current) return;
    const active = document.activeElement;
    if (active === document.body || !panel.current.contains(active)) {
      (currentRow.current ?? panel.current)?.focus({ preventScroll: true });
    }
  }, [open, items, saving, currentKey]);

  if (items.length === 0 || dismissed) return null;

  function dismiss(reason: PopoverDismissReason) {
    setOpen(false);
    if (reason !== "outside") trigger.current?.focus();
  }

  function dismissSummary() {
    const composer = trigger.current?.closest("[data-session-composer]");
    const input = composer?.querySelector<HTMLTextAreaElement>("textarea");
    (input ?? trigger.current)?.focus();
    setOpen(false);
    setDismissed(true);
  }

  async function saveCurrentTask() {
    if (!current || !onSaveAsTask || savingRef.current || saveBlockedReason)
      return;
    const attempt = ++saveAttempt.current;
    const savedKey = currentKey;
    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      await onSaveAsTask(current);
    } catch (cause) {
      if (attempt === saveAttempt.current && savedKey === currentKey) {
        setSaveError(saveFailureReason(cause));
      }
    } finally {
      if (attempt === saveAttempt.current) {
        savingRef.current = false;
        setSaving(false);
      }
    }
  }

  const showFooter =
    !!blocked ||
    !!(current && onSaveAsTask && !settled) ||
    settled;

  return (
    <section aria-label="Task progress" className="min-w-0">
      <button
        ref={trigger}
        type="button"
        aria-label="Tasks"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? panelId : undefined}
        aria-describedby={summaryId}
        onClick={() => setOpen((value) => !value)}
        className="grid min-h-7 min-w-12 place-items-center rounded-md border border-stroke px-2.5 font-medium tabular-nums text-content-muted hover:bg-content/5 hover:text-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-expanded:bg-content/8 aria-expanded:text-content"
      >
        <span className="text-[length:var(--app-font-size-ui-sm)]">{count}</span>
      </button>
      <span
        id={summaryId}
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {liveSummary}
      </span>
      {open ? (
        <Popover
          ref={panel}
          anchor={trigger}
          bare
          side="top"
          align="center"
          gap={8}
          width={PANEL_WIDTH}
          maxHeight={PANEL_MAX_HEIGHT}
          rounded="rounded-xl"
          onDismiss={dismiss}
          role="dialog"
          aria-label="Task steps"
          aria-describedby={blocked ? `${summaryId} ${blockedId}` : summaryId}
          id={panelId}
          tabIndex={-1}
          autoFocus={false}
          trapFocus
          className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-stroke bg-surface p-0 font-sans shadow-float"
        >
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-content/10 px-3 py-2">
            <span className="text-[length:var(--app-font-size-ui)] font-semibold text-content">
              {source === "activity" ? "Inferred tasks" : "Tasks"}
            </span>
            <span className="shrink-0 text-[length:var(--app-font-size-ui-sm)] tabular-nums text-content-muted" aria-hidden="true">
              {count}
            </span>
          </div>
          <div
            className="task-strip-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2"
            aria-label="Task list"
          >
            <ol start={windowStart + 1} className="flex flex-col gap-0.5">
              {visibleEntries.map(({ item, index }) => {
                const isCurrent = index === currentIndex;
                return (
                  <li
                    key={item.id ?? `${index}:${item.text}`}
                    ref={isCurrent ? currentRow : undefined}
                    tabIndex={-1}
                    aria-current={isCurrent ? "step" : undefined}
                    aria-setsize={items.length}
                    aria-posinset={index + 1}
                    className={`flex min-w-0 items-start gap-2.5 rounded-md px-2 py-1.5 ${
                      isCurrent
                        ? "bg-content/6 ring-1 ring-inset ring-content/10"
                        : ""
                    }`}
                  >
                    <TaskStateMark status={item.status} />
                    <span
                      className={`min-w-0 flex-1 break-words text-[length:var(--app-font-size-ui)] leading-5 ${rowTextClass(item.status)}`}
                    >
                      {item.text}
                    </span>
                  </li>
                );
              })}
            </ol>
            {windowEnd - windowStart < items.length ? (
              <button
                type="button"
                onClick={() => setShowAll((value) => !value)}
                className="mt-2 w-full rounded-lg border border-stroke px-3 py-2 text-[length:var(--app-font-size-ui-sm)] text-content/70 hover:bg-content/5 hover:text-content focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                {showAll
                  ? "Show first 100 tasks"
                  : `Showing tasks ${windowStart + 1}–${windowEnd} of ${items.length}. Show all`}
              </button>
            ) : null}
            {explanation ? (
              <div className="mt-2 border-t border-content/10 px-2 pt-2">
                <p
                  id={explanationId}
                  className={`text-[length:var(--app-font-size-ui-sm)] leading-5 text-content-muted ${explanationExpanded ? "" : "line-clamp-2"}`}
                >
                  {explanation}
                </p>
                <button
                  type="button"
                  aria-expanded={explanationExpanded}
                  aria-controls={explanationId}
                  onClick={() => setExplanationExpanded((value) => !value)}
                  className="mt-1 rounded text-[length:var(--app-font-size-ui-sm)] font-medium text-content/70 hover:text-content focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  {explanationExpanded ? "Show less" : "Show more"}
                </button>
              </div>
            ) : null}
          </div>
          {showFooter ? (
            <div className="flex shrink-0 flex-col gap-2 border-t border-content/10 px-3 py-3">
              {blocked ? (
                <p
                  id={blockedId}
                  role={saveError ? "alert" : undefined}
                  className="text-[length:var(--app-font-size-ui-sm)] leading-4 text-content/60"
                >
                  {blocked}
                </p>
              ) : null}
              <div className="flex items-center justify-end gap-2">
                {settled ? (
                  <button
                    type="button"
                    onClick={dismissSummary}
                    className="h-8 shrink-0 rounded-lg border border-stroke px-2.5 text-[length:var(--app-font-size-ui-sm)] text-content/70 hover:bg-content/8 hover:text-content focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                  >
                    Dismiss summary
                  </button>
                ) : null}
                {current && onSaveAsTask && !settled ? (
                  <button
                    type="button"
                    disabled={!!saveBlockedReason || saving}
                    aria-describedby={blocked ? blockedId : undefined}
                    onClick={() => void saveCurrentTask()}
                    className="h-8 shrink-0 rounded-lg border border-stroke px-2.5 text-[length:var(--app-font-size-ui-sm)] text-content/70 hover:bg-content/8 hover:text-content disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                  >
                    {saving ? "Saving…" : "Save as task"}
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
        </Popover>
      ) : null}
    </section>
  );
}

function itemKey(item: TaskListItem): string {
  return item.id ? `id:${item.id}` : `text:${item.text}`;
}

function taskStatusLabel(status: TaskListItem["status"]): string {
  if (status === "completed") return "Completed";
  if (status === "in_progress") return "In progress";
  if (status === "cancelled") return "Skipped";
  return "Up next";
}

function saveFailureReason(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause);
  return /already working on another task/i.test(message)
    ? "This chat already has an open task"
    : "Couldn't save the task";
}

function rowTextClass(status: TaskListItem["status"]): string {
  if (status === "completed") {
    return "text-content-muted line-through decoration-content/25";
  }
  if (status === "cancelled") {
    return "text-content-muted line-through decoration-content/20";
  }
  if (status === "in_progress") return "text-content/85";
  return "text-content/60";
}
