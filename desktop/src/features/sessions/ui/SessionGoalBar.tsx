import { useEffect, useState } from "react";
import { CircleDot, Pause, Pencil, Play, X } from "../../../shared/ui/icons";
import {
  goalElapsedLabel,
  goalInputError,
  activeSessionGoal,
} from "../model/sessionGoal";
import {
  clearSessionGoal,
  saveSessionGoal,
  setSessionGoalPaused,
  useSessionGoal,
} from "../model/sessionGoalStore";

export function SessionGoalBar({
  sessionId,
  onDropContinuations,
}: {
  sessionId: string;
  /** Remove queued goal continuations so a pause stops the loop at once. */
  onDropContinuations?: () => void;
}) {
  const goal = useSessionGoal(sessionId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [, setTick] = useState(0);
  const running = activeSessionGoal(goal) !== null;

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setTick((tick) => tick + 1), 60_000);
    return () => window.clearInterval(timer);
  }, [running]);

  const openEditor = () => {
    setDraft(goal?.goal ?? "");
    setError(null);
    setEditing(true);
  };

  const save = async () => {
    const problem = goalInputError(draft);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await saveSessionGoal(sessionId, draft.trim());
      setEditing(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  };

  const setPaused = async (paused: boolean) => {
    setError(null);
    try {
      await setSessionGoalPaused(sessionId, paused);
      if (paused) onDropContinuations?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const clear = async () => {
    setError(null);
    try {
      await clearSessionGoal(sessionId);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  if (editing) {
    const canSave = goalInputError(draft) === null && !saving;
    return (
      <form
        data-session-goal
        className="mx-auto mb-1 w-full max-w-[var(--chat-column-max-width)] px-2"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="rounded-lg border border-content/10 bg-content/3 px-2.5 py-2">
          <textarea
            aria-label="Session goal"
            autoFocus
            rows={2}
            value={draft}
            placeholder="What should this session keep working toward?"
            className="w-full resize-none bg-transparent text-[12px] text-content outline-none placeholder:text-content-muted"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setEditing(false);
              }
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void save();
              }
            }}
          />
          <div className="flex min-h-6 items-center gap-2">
            <span
              role={error ? "alert" : undefined}
              className="min-w-0 flex-1 truncate text-[11px] text-warn-fg"
            >
              {error}
            </span>
            <button
              type="button"
              aria-label="Cancel goal"
              className="h-6 rounded-md px-2 text-[11px] text-content/60 hover:bg-content/10 hover:text-content"
              onClick={() => setEditing(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              aria-label="Save goal"
              disabled={!canSave}
              className="h-6 rounded-md bg-content/10 px-2 text-[11px] text-content hover:bg-content/15 disabled:opacity-40"
              onClick={() => void save()}
            >
              Save
            </button>
          </div>
        </div>
      </form>
    );
  }

  if (!goal) {
    return (
      <div
        data-session-goal
        className="mx-auto mb-1 flex w-full max-w-[var(--chat-column-max-width)] justify-end px-2"
      >
        <button
          type="button"
          aria-label="Set goal"
          className="flex h-6 items-center gap-1.5 rounded-md px-1.5 text-[11px] text-content-muted hover:bg-content/10 hover:text-content"
          onClick={openEditor}
        >
          <CircleDot className="size-3.5" />
          Goal
        </button>
      </div>
    );
  }

  const paused = goal.pausedAt != null;
  const terminal = goal.outcome === "achieved" || goal.outcome === "blocked";
  return (
    <div
      data-session-goal
      className="mx-auto mb-1 w-full max-w-[var(--chat-column-max-width)] px-2"
    >
      <div className="flex min-h-7 items-center gap-2 rounded-lg border border-content/10 bg-content/3 px-2.5 text-[11px] text-content/60">
        <CircleDot className="size-3.5 shrink-0 text-content/40" />
        <span className="shrink-0 text-content-muted">Goal</span>
        <span
          className="min-w-0 flex-1 truncate text-content/75"
          title={goal.goal}
        >
          {goal.goal}
        </span>
        {terminal ? (
          <span className="shrink-0 text-warn-fg">{goal.outcome}</span>
        ) : paused ? (
          <span className="shrink-0 text-warn-fg">paused</span>
        ) : (
          <span className="shrink-0 tabular-nums text-content-muted">
            {goalElapsedLabel(goal, Date.now())}
          </span>
        )}
        {error ? (
          <span role="alert" className="shrink-0 text-warn-fg">
            {error}
          </span>
        ) : null}
        <button
          type="button"
          aria-label="Edit goal"
          title="Edit goal"
          className="grid size-6 shrink-0 place-items-center rounded-md hover:bg-content/10 hover:text-content"
          onClick={openEditor}
        >
          <Pencil className="size-3.5" />
        </button>
        {terminal ? null : (
          <button
            type="button"
            aria-label={paused ? "Resume goal" : "Pause goal"}
            title={paused ? "Resume goal" : "Pause goal"}
            className="grid size-6 shrink-0 place-items-center rounded-md hover:bg-content/10 hover:text-content"
            onClick={() => void setPaused(!paused)}
          >
            {paused ? (
              <Play className="size-3.5" />
            ) : (
              <Pause className="size-3.5" />
            )}
          </button>
        )}
        <button
          type="button"
          aria-label="Clear goal"
          title="Clear goal"
          className="grid size-6 shrink-0 place-items-center rounded-md hover:bg-content/10 hover:text-content"
          onClick={() => void clear()}
        >
          <X className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
