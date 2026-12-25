import { useMemo, useState } from "react";
import "../styles/teammates.css";
import type { Session } from "../../sessions/model/session";
import { useTeammatesState } from "../model/teammatesStore";
import { taskStateChip } from "./TaskCard";

type TrayItem =
  | { key: string; kind: "chat"; title: string; reason: string }
  | { key: string; kind: "task"; taskId: string; title: string; reason: string };

export function ApprovalTray({
  teammateId,
  sessions,
  onReview,
}: {
  readonly teammateId: string;
  readonly sessions: readonly Session[];
  readonly onReview: (taskId: string) => void;
}) {
  const state = useTeammatesState();
  const [expanded, setExpanded] = useState(false);
  const sessionsById = useMemo(() => {
    const map = new Map<string, Session>();
    for (const s of sessions) map.set(s.id, s);
    return map;
  }, [sessions]);

  const items = useMemo<TrayItem[]>(() => {
    const out: TrayItem[] = [];
    const coordinatorSession = (() => {
      const profile = state.profiles.find((p) => p.id === teammateId);
      return profile?.sessionId ? sessionsById.get(profile.sessionId) : undefined;
    })();
    const chatApproval = coordinatorSession?.blocks.some(
      (b) => b.approval && !b.approval.decided,
    );
    if (coordinatorSession && (chatApproval || coordinatorSession.pendingQuestion)) {
      out.push({
        key: `chat:${coordinatorSession.id}`,
        kind: "chat",
        title: coordinatorSession.title || "This chat",
        reason: chatApproval ? "Approval" : "Question",
      });
    }
    for (const task of state.tasks) {
      if (task.teammateId !== teammateId) continue;
      if (task.state !== "waiting" && task.state !== "working") continue;
      const worker = task.workerSessionId ? sessionsById.get(task.workerSessionId) : undefined;
      const workerApproval = worker?.blocks.some((b) => b.approval && !b.approval.decided);
      const workerQuestion = !!worker?.pendingQuestion;
      if (task.state === "waiting" || workerApproval || workerQuestion) {
        out.push({
          key: `task:${task.taskId}`,
          kind: "task",
          taskId: task.taskId,
          title: task.title,
          reason: workerApproval
            ? "Approval"
            : workerQuestion
              ? "Question"
              : task.progress?.attention || taskStateChip(task.state).label,
        });
      }
    }
    return out;
  }, [state.tasks, state.profiles, teammateId, sessionsById]);

  if (items.length === 0) return null;

  const visibleItems = expanded ? items : items.slice(0, 4);
  const hiddenCount = Math.max(0, items.length - visibleItems.length);

  const focusInlineApproval = () => {
    const pane = document.querySelector(".tm-thread-pane");
    const target = pane?.querySelector('[aria-label="Approval request"]');
    if (target instanceof HTMLElement) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };

  return (
    <div className="tm-tray mx-auto mb-2 w-full max-w-[46rem]" role="region" aria-label="Tasks needing attention">
      <div className="px-1 text-[11px] font-medium uppercase tracking-wide text-content-muted">
        Needs your attention ({items.length})
      </div>
      {visibleItems.map((item) => (
        <div key={item.key} className="tm-tray__row flex items-center gap-2.5 px-1 py-1" data-kind={item.kind}>
          <span className="tm-dot tm-dot--waiting" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12.5px] font-medium text-content">{item.title}</div>
            <div className="truncate text-[11px] text-content-muted">Waiting for you: {item.reason}</div>
          </div>
          {item.kind === "task" ? (
            <button
              type="button"
              className="tm-btn tm-btn--sm tm-btn--primary"
              onClick={() => onReview(item.taskId)}
              aria-label={`Review ${item.title}`}
            >
              Review
            </button>
          ) : item.reason === "Approval" ? (
            <button type="button" className="tm-btn tm-btn--sm tm-btn--primary" onClick={focusInlineApproval}>
              Review
            </button>
          ) : (
            <span className="text-[11px] text-content-muted">Answer below</span>
          )}
        </div>
      ))}
      {items.length > 4 || expanded ? (
        <div className="pt-0.5">
          <button
            type="button"
            className="tm-btn tm-btn--sm tm-btn--ghost w-full justify-start"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? "Show fewer" : `${hiddenCount} more waiting…`}
          </button>
        </div>
      ) : null}
    </div>
  );
}
