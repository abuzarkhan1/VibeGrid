// FILE: DockBackgroundTasksPane.tsx
// Purpose: Workspace-dock list of the active session's background tasks,
//          opened from the Environment card's one-row summary. Running rows
//          lead newest-first with Stop on hover; settled rows show how each
//          one ended, capped behind "Show more". Two lines per task with a
//          static terminal glyph — no spinners — and one shared minute clock.
// Layer: App shell dock UI (A3)

import { useEffect, useRef, useState } from "react";
import { ChevronRight, Square, Terminal, X } from "../../shared/ui/icons";
import { formatRelativeAgo } from "../../shared/lib/relativeTime";
import {
  backgroundTaskTitle,
  describeBackgroundTaskStatus,
  formatClockDuration,
  normalizeBackgroundTasks,
  type BackgroundTaskInfo,
} from "../../features/sessions/model/backgroundTasks";
import { useSessionSnapshot } from "../../features/sessions/model/sessionStateStore";
import type { Session } from "../../features/sessions/model/session";
import { stopBackgroundTask } from "../../integrations/harness/providers/claude/claude";
import { stopSessionBackgroundTask } from "../../features/sessions/model/backgroundTaskStop";

/** Settled rows shown before "Show more"; running rows always render. */
export const FINISHED_VISIBLE_LIMIT = 10;
/** One clock for the whole pane, not a ticker per row. */
export const TIME_REFRESH_INTERVAL_MS = 60_000;

type Props = {
  /** The active session as the shell last saw it; hidden panes retain it. */
  session: Session | undefined;
  visible: boolean;
  onClosePane?: () => void;
};

/** The literal shell command, compacted to its first non-empty line. */
function literalCommand(task: BackgroundTaskInfo): string | null {
  if (!task.command) return null;
  const line = task.command
    .split("\n")
    .find((candidate) => candidate.trim())
    ?.trim();
  return line || null;
}

/**
 * Describe-style status plus the elapsed clock. `describeBackgroundTaskStatus`
 * already folds elapsed into `finished`; failed/stopped rows get it appended,
 * and running rows read a live elapsed beside the label.
 */
export function backgroundTaskStatusLine(
  task: BackgroundTaskInfo,
  now: number,
): string {
  const base = describeBackgroundTaskStatus(task, now);
  if (task.status === "running") {
    return task.startedAt > 0
      ? `running · ${formatClockDuration(now - task.startedAt)}`
      : "running";
  }
  if (
    (task.status === "failed" || task.status === "stopped") &&
    task.completedAt !== undefined
  ) {
    const elapsed = task.completedAt - task.startedAt;
    if (Number.isFinite(elapsed) && elapsed >= 0) {
      return `${base} · ${formatClockDuration(elapsed)}`;
    }
  }
  return base;
}

function BackgroundTaskRow({
  task,
  now,
  onStop,
}: {
  task: BackgroundTaskInfo;
  now: number;
  onStop: ((taskId: string) => void) | null;
}) {
  const running = task.status === "running";
  const title = backgroundTaskTitle(task);
  const command = literalCommand(task);
  const status = backgroundTaskStatusLine(task, now);
  const timeLabel = formatRelativeAgo(
    running ? task.startedAt : (task.completedAt ?? task.startedAt),
    now,
  );
  const showStop = running && onStop !== null;
  return (
    <div
      className="group/background-task relative"
      data-background-task-row={task.status}
    >
      <div
        className="flex w-full min-w-0 cursor-default items-start gap-2 rounded-lg px-2 py-1"
        title={[task.command, task.description].filter(Boolean).join("\n\n") || undefined}
      >
        <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
          <Terminal
            aria-hidden
            className={`size-4 ${running ? "text-content/70" : "text-content/40"}`}
            strokeWidth={1.75}
          />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-ui-sm text-content">
              {title}
            </span>
            <span
              className={`shrink-0 text-ui-xs text-content-muted ${
                showStop
                  ? "group-focus-within/background-task:hidden group-hover/background-task:hidden"
                  : ""
              }`}
            >
              {timeLabel}
            </span>
            {showStop ? (
              <span
                aria-hidden
                className="hidden w-6 shrink-0 group-focus-within/background-task:block group-hover/background-task:block"
              />
            ) : null}
          </span>
          <span className="truncate text-ui-xs text-content-muted">
            <span className={task.status === "failed" ? "text-state-danger" : undefined}>
              {status}
            </span>
            {command && command !== title ? ` · ${command}` : null}
          </span>
          {/* What the task last said, when the provider told us anything. */}
          {task.outputTail ? (
            <span
              data-background-task-tail
              className={`truncate text-ui-xs ${
                task.status === "failed"
                  ? "text-state-danger/80"
                  : "text-content-muted"
              }`}
            >
              {task.outputTail}
            </span>
          ) : null}
        </span>
      </div>
      {showStop ? (
        <div className="pointer-events-none absolute right-2 top-0.5 flex items-center opacity-0 transition-opacity group-focus-within/background-task:pointer-events-auto group-focus-within/background-task:opacity-100 group-hover/background-task:pointer-events-auto group-hover/background-task:opacity-100">
          <button
            type="button"
            aria-label={`Stop background task: ${title}`}
            title="Stop"
            onClick={() => onStop(task.id)}
            className="grid size-6 place-items-center rounded-md text-content/55 hover:bg-content/10 hover:text-content"
          >
            <Square className="size-3" strokeWidth={1.75} />
          </button>
        </div>
      ) : null}
    </div>
  );
}

function Heading({ label, count }: { label: string; count: number }) {
  return (
    <p className="px-2 pb-1 pt-3 text-ui-sm text-content-muted first:pt-0">
      {label} · {count}
    </p>
  );
}

export function DockBackgroundTasksPane({ session, visible, onClosePane }: Props) {
  // Hidden panes keep their last render and read the latest snapshot on reveal.
  const live = useSessionSnapshot(session, visible);
  const tasks = normalizeBackgroundTasks(live?.backgroundTaskInfos);
  const hasTasks = tasks.length > 0;
  const [now, setNow] = useState(() => Date.now());
  const [showAll, setShowAll] = useState(false);
  /** Why a Stop did not land; cleared by the next successful one. */
  const [stopError, setStopError] = useState<string | null>(null);
  const liveId = live?.id;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // A refusal describes the session it happened in, so it must not follow the
  // reader into a different conversation.
  useEffect(() => {
    setStopError(null);
  }, [liveId]);

  // One interval for the whole pane; it pauses while hidden or empty.
  useEffect(() => {
    if (!visible || !hasTasks) return;
    setNow(Date.now());
    const timer = window.setInterval(
      () => setNow(Date.now()),
      TIME_REFRESH_INTERVAL_MS,
    );
    return () => window.clearInterval(timer);
  }, [visible, hasTasks]);

  // Newest first in both sections; ties keep the newer insertion ahead.
  const running = tasks
    .filter((task) => task.status === "running")
    .reverse()
    .sort((a, b) => b.startedAt - a.startedAt);
  const settled = tasks
    .filter((task) => task.status !== "running")
    .reverse()
    .sort(
      (a, b) => (b.completedAt ?? b.startedAt) - (a.completedAt ?? a.startedAt),
    );
  const hiddenCount = showAll ? 0 : Math.max(0, settled.length - FINISHED_VISIBLE_LIMIT);
  const onStop =
    live != null
      ? (taskId: string) => {
          // A remote session's task runs on its host, so the stop goes there;
          // either way a refused stop says why instead of disappearing.
          void stopSessionBackgroundTask(live, taskId, stopBackgroundTask).then(
            (result) => {
              // The pane may have closed (and its session changed) while the
              // stop was in flight.
              if (!mounted.current) return;
              setStopError(
                result.stopped ? null : (result.reason ?? "Stop failed"),
              );
            },
          );
        }
      : null;

  return (
    <div
      data-background-tasks-pane
      className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden"
    >
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-stroke px-3">
        <p className="min-w-0 flex-1 truncate text-ui-sm text-content-muted">
          Background tasks
        </p>
        {onClosePane ? (
          <button
            type="button"
            aria-label="Close Background tasks pane"
            title="Close pane"
            onClick={onClosePane}
            className="grid size-6 shrink-0 place-items-center rounded-md text-content/45 hover:bg-content/8 hover:text-content"
          >
            <X className="size-3.5" strokeWidth={1.75} />
          </button>
        ) : null}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-3 py-4">
        {!hasTasks ? (
          <p className="px-2 py-1 text-ui-sm text-content-muted">
            No background tasks in this session yet
          </p>
        ) : null}
        {stopError ? (
          <p
            data-background-task-stop-error
            role="status"
            className="px-2 py-1 text-ui-sm text-state-danger"
          >
            Could not stop that task: {stopError}
          </p>
        ) : null}
        {running.length > 0 ? (
          <>
            <Heading label="Running" count={running.length} />
            {running.map((task) => (
              <BackgroundTaskRow key={task.id} task={task} now={now} onStop={onStop} />
            ))}
          </>
        ) : null}
        {settled.length > 0 ? (
          <>
            <Heading label="Done" count={settled.length} />
            {settled.slice(0, FINISHED_VISIBLE_LIMIT).map((task) => (
              <BackgroundTaskRow key={task.id} task={task} now={now} onStop={null} />
            ))}
            {showAll
              ? settled.slice(FINISHED_VISIBLE_LIMIT).map((task) => (
                  <BackgroundTaskRow key={task.id} task={task} now={now} onStop={null} />
                ))
              : null}
            {settled.length > FINISHED_VISIBLE_LIMIT ? (
              <button
                type="button"
                aria-expanded={hiddenCount === 0}
                onClick={() => setShowAll((value) => !value)}
                className="flex w-full min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-left text-ui-sm text-content/45 hover:bg-content/8"
              >
                <ChevronRight
                  className={`size-3.5 shrink-0 transition-transform ${showAll ? "rotate-90" : ""}`}
                  strokeWidth={1.75}
                />
                {hiddenCount > 0 ? `Show ${hiddenCount} more` : "Show less"}
              </button>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}