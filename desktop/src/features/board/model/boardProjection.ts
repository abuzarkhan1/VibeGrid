import {
  projectBoardCards,
  sessionToBoardInput,
  type BoardCard,
  type BoardColumnKey,
} from "./board";
import { keyOf, type Metadata, type Filters } from "./workflow";
import type { Session } from "../../sessions/model/session";
import type { Todo, TodoThreadState } from "../../todos/model/todo";
import type { TeammateTask } from "../../teammates/model/types";
import { sameProjectPath } from "../../projects/model/recents";
import { isVibeSession } from "../../vibes/model/vibe";
import { isHabitRun } from "../../vibes/model/vibeHabits";

export function eligible(s: Session) {
  return (
    !isVibeSession(s.id) &&
    !s.ephemeral &&
    !isHabitRun(s.id) &&
    !s.orchestrationLeadId &&
    !s.sidebarHidden &&
    !s.inboxAsk
  );
}
export function projectWork(
  sessions: Session[],
  todos: readonly Todo[],
  threads: ReadonlyMap<string, TodoThreadState>,
  items: Metadata,
  crew: readonly TeammateTask[],
  now: number,
  scope: string,
  columns: BoardColumnKey[],
) {
  const scoped = (project: string | null) =>
    !!project && (scope === "*" || sameProjectPath(project, scope));
  const chats = sessions.filter((s) => scoped(s.cwd) && eligible(s));
  const tasks = todos.filter((t) => scoped(t.projectId));
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const byTask = new Map(todos.map((t) => [t.id, t]));
  const byCrew = new Map(crew.map((t) => [t.taskId, t]));
  const cards = projectBoardCards(
    chats.map(sessionToBoardInput),
    tasks.map((task) => {
      const assignment = items[keyOf(task.id)]?.crewTask;
      const worker = assignment && byCrew.get(assignment)?.workerSessionId;
      return worker && !task.threadId ? { ...task, threadId: worker } : task;
    }),
    threads,
    now,
  );
  return cards.map((card): BoardCard => {
    const todo = card.todoId ? byTask.get(card.todoId) : undefined;
    const key = todo ? keyOf(todo.id) : card.id;
    const meta = items[key] ?? {};
    const worker = meta.crewTask ? byCrew.get(meta.crewTask) : undefined;
    const sid = todo ? (todo.threadId ?? worker?.workerSessionId) : card.id;
    const session = sid ? byId.get(sid) : undefined;
    const project = todo?.projectId ?? session?.cwd;

    const details: string[] = [];
    if (meta.archived) details.push("Archived");
    if (scope === "*" && project) details.push(project);
    if (todo) {
      if (todo.priority !== "none") details.push(todo.priority);
      if (todo.dueDate) details.push(todo.dueDate);
      if (meta.parent)
        details.push(
          "↳ " + (byTask.get(meta.parent)?.title ?? "Parent missing"),
        );
      if (meta.depends?.some((id) => byTask.get(id)?.completedAt == null))
        details.push("Blocked");
      if (meta.queued) details.push("Queued");
      if (meta.repeat) details.push("Repeats");
      if (
        !worker &&
        session &&
        !session.blocks.length &&
        !session.busy &&
        !session.pendingQuestion &&
        todo.completedAt === null
      ) {
        card.column = "draft";
        card.flags = [];
      }
      if (worker) {
        details.push("Crew · " + worker.state);
        if (todo.completedAt === null) {
          if (
            ["completed", "failed", "cancelled", "waiting"].includes(
              worker.state,
            )
          ) {
            card.column = "awaitingYou";
            card.flags = [
              worker.state === "completed"
                ? "needs-review"
                : worker.state === "waiting"
                  ? "awaiting-input"
                  : "failed",
            ];
          } else card.column = "inProgress";
        }
      }
    } else if (
      !session?.worktreeRemoved &&
      card.column === "done" &&
      meta.acceptedTurn !== threads.get(card.id)?.latestTurnId
    ) {
      card.column = "awaitingYou";
      card.flags = ["needs-review"];
    }
    if (meta.labels) details.push(meta.labels);
    if (session?.branch) details.push(session.branch);
    if (session?.busy) {
      const latest = session.blocks[session.blocks.length - 1];
      if (latest?.tool?.title) details.push(latest.tool.title);
    }
    if (session?.worktreeRemoved && card.column === "done" && !todo)
      details.push("Worktree removed");
    if (session?.busy && card.column === "done")
      details.push("Chat still active");
    if (
      card.column === "draft" &&
      meta.lane &&
      columns.includes(meta.lane) &&
      (meta.lane === "ready" || meta.lane.startsWith("custom:"))
    )
      card.column = meta.lane;
    return {
      ...card,
      sessionId: sid ?? undefined,
      project: project ?? undefined,
      details,
      pinned: meta.pinned,
      latestReplyPreview: worker?.resultSummary || card.latestReplyPreview,
    };
  });
}
export function visibleWork(
  card: BoardCard,
  filters: Filters,
  items: Metadata,
) {
  const meta = items[card.todoId ? keyOf(card.todoId) : card.id];
  if (!!meta?.archived !== (filters.kind === "archived")) return false;
  if (filters.hideDone && card.column === "done") return false;
  if (filters.kind === "tasks" && !card.todoId) return false;
  if (filters.kind === "sessions" && card.todoId) return false;
  if (
    filters.kind === "active" &&
    !(card.column === "inProgress" || card.column === "awaitingYou")
  )
    return false;
  if (filters.kind === "pinned" && !meta?.pinned) return false;
  return (
    !filters.label ||
    meta?.labels?.toLowerCase().includes(filters.label.toLowerCase())
  );
}
