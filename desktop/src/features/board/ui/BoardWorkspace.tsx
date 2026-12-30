import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { BoardView } from "./BoardView";
import { Modal } from "../../../shared/ui/Modal";
import { type BoardCard, type BoardColumnKey } from "../model/board";
import {
  keyOf,
  runBlocker,
  type BoardRun,
  type Filters,
  type WorkMeta,
} from "../model/workflow";
import {
  generateRecurring,
  patchItem,
  savePreferences,
  useBoardStore,
} from "../model/boardStore";
import { projectWork, visibleWork } from "../model/boardProjection";
import { useTodos, peekTodos } from "../../todos/model/todoStore";
import type { Todo, TodoThreadState } from "../../todos/model/todo";
import type { TodoDelegateTarget } from "../../todos/ui/TasksView";
import type { Session } from "../../sessions/model/session";
import type { UserQuestionReply } from "../../sessions/model/userQuestion";
import {
  defaultSessionChoice,
  preferredModelId,
} from "../../sessions/model/models";
import { isLocalProject, sameProjectPath } from "../../projects/model/recents";
import { useTeammatesState } from "../../teammates/model/teammatesStore";
import { TEAMMATE_SWEEP_NOW_EVENT } from "../../teammates/model/teammateUiBus";
import { createTeammateTask } from "../../teammates/model/teammatesActions";
import { TaskPanel } from "./TaskPanel";
import { BoardTools } from "./BoardTools";
import "./board.css";

export type WorkspaceProps = Omit<
  ComponentProps<typeof BoardView>,
  "cards" | "surface" | "onOpenTodo"
> & {
  onOpenList: () => void;
  sessions: Session[];
  threads: ReadonlyMap<string, TodoThreadState>;
  onRun: (
    todo: Todo,
    target: TodoDelegateTarget,
    run: BoardRun,
  ) => Promise<unknown>;
  onStop: (id: string) => void;
  onApproval: (id: string, request: number, decision: "allow" | "deny") => void;
  onReply: (id: string, request: number, reply: UserQuestionReply) => void;
  onRemoveTree: (
    cwd: string,
    path: string,
    force: boolean,
    keep: boolean,
  ) => Promise<unknown>;
};
type Panel = { key: string; action?: BoardColumnKey };
export function BoardWorkspace(props: WorkspaceProps) {
  const { cwd, sessions, threads } = props;
  const { todos, error: storeError, status } = useTodos();
  const crew = useTeammatesState();
  const [scope, setScope] = useState(cwd);
  const { items, preferences } = useBoardStore();
  const prefs = preferences[scope] ?? {};
  const filters = prefs.filters ?? {};
  const limit = prefs.limit ?? 2;
  const [now, setNow] = useState(Date.now);
  const [error, setError] = useState("");
  const [panel, setPanel] = useState<Panel | null>(null);
  const [armed, setArmed] = useState<
    { id: string; revision: number; settings: string }[]
  >([]);
  const [pending, setPending] = useState(false);
  const dispatching = useRef(false);
  const update = (patch: Filters) =>
    savePreferences(scope, {
      filters: {
        ...filters,
        ...(patch.mode
          ? {
              status: "all",
              reason: "",
              classicAttention:
                patch.mode === "attention" && filters.mode === "classic",
            }
          : {}),
        ...patch,
      },
    });
  const columns = useMemo<BoardColumnKey[]>(
    () => [
      "draft",
      ...(prefs.lanes ?? []).map(
        (name) => ("custom:" + name) as BoardColumnKey,
      ),
      "ready",
      "inProgress",
      "awaitingYou",
      "done",
    ],
    [prefs.lanes],
  );
  const cards = useMemo(
    () =>
      projectWork(
        sessions,
        todos,
        threads,
        items,
        crew.tasks,
        now,
        scope,
        columns,
      ),
    [sessions, todos, threads, items, crew.tasks, now, scope, columns],
  );
  const classic =
    filters.mode === "classic" ||
    (filters.mode === "attention" && filters.classicAttention);
  const projected = cards.map((card) => {
    if (!classic) return card;
    if (
      !card.todoId &&
      card.flags.includes("needs-review") &&
      !threads.get(card.id)?.planReady
    )
      return { ...card, column: "done" as const, flags: [] };
    return card.column === "ready" || card.column.startsWith("custom:")
      ? { ...card, column: "draft" as const }
      : card;
  });
  const visible = projected.filter((card) => visibleWork(card, filters, items));
  const queued = todos.filter(
    (t) =>
      t.projectId &&
      sameProjectPath(t.projectId, cwd) &&
      items[keyOf(t.id)]?.queued &&
      !t.completedAt &&
      !t.threadId,
  );
  const selected = panel?.key;
  const task = todos.find((t) => keyOf(t.id) === selected);
  const card = cards.find(
    (c) => (c.todoId ? keyOf(c.todoId) : c.id) === selected,
  );
  const meta = items[selected ?? ""] ?? {};
  const session = sessions.find(
    (s) => s.id === (card?.sessionId ?? task?.threadId ?? selected),
  );
  const projects = Array.from(
    new Set(
      [
        cwd,
        ...sessions.map((s) => s.cwd),
        ...todos.map((t) => t.projectId),
      ].filter((p): p is string => !!p && isLocalProject(p)),
    ),
  );
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, 30000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (status !== "ready") return;
    const generate = () => generateRecurring(peekTodos());
    void (
      navigator.locks
        ? navigator.locks.request("vibegrid-board-recurrence", generate)
        : generate()
    ).catch((e) => setError(String(e)));
  }, [now, status]);

  function move(c: BoardCard, to: BoardColumnKey) {
    const key = c.todoId ? keyOf(c.todoId) : c.id;
    if (
      c.column === "draft" ||
      c.column === "ready" ||
      c.column.startsWith("custom:")
    ) {
      if (to === "draft" || to === "ready" || to.startsWith("custom:")) {
        patchItem(key, {
          lane: to,
          queued: to === "ready" && items[key]?.queued,
        });
        return;
      }
    }
    setPanel({ key, action: to });
  }

  function blocker(todo: Todo, row: WorkMeta, target?: Session) {
    if (
      !todo.projectId ||
      !sameProjectPath(todo.projectId, cwd) ||
      !isLocalProject(cwd)
    )
      return "Open the local task project to run this task.";
    if (row.crewTask) return "Unlink the previous Crew assignment first.";
    if (row.crew && !crew.profiles.some((p) => p.id === row.crew))
      return "This teammate is unavailable.";
    if (row.crew && target) return "Choose a new session for Crew delegation.";
    const crewActive = crew.tasks.filter(
      (t) =>
        ["working", "starting", "queued"].includes(t.state) &&
        !sessions.some((s) => s.id === t.workerSessionId && s.busy),
    );
    return runBlocker(
      todo,
      row,
      todos,
      sessions,
      limit - crewActive.length,
      target,
    );
  }
  async function run(
    todo: Todo,
    row: WorkMeta,
    target?: Session,
    feedback?: string,
  ) {
    if (dispatching.current) throw new Error("A task is starting.");
    const reason = blocker(todo, row, target);
    if (reason) throw new Error(reason);
    dispatching.current = true;
    setPending(true);
    try {
      const choice = defaultSessionChoice(cwd);
      const harness = row.harness ?? choice.harness;
      const model =
        row.model ??
        (harness === choice.harness ? choice.model : undefined) ??
        preferredModelId(harness);
      const key = keyOf(todo.id);
      const previous = [
        ...new Set([
          ...(row.previous ?? []),
          ...(todo.threadId && target?.id !== todo.threadId
            ? [todo.threadId]
            : []),
        ]),
      ];
      if (row.crew) {
        if (todo.threadId)
          throw new Error("Unlink the chat before assigning to Crew.");
        const assigned = await createTeammateTask({
          teammateId: row.crew,
          title: todo.title,
          brief: todo.notes,
          targetProjectCwd: cwd,
          requestId: crypto.randomUUID(),
          workerSessionId: crypto.randomUUID(),
        });
        window.dispatchEvent(new CustomEvent(TEAMMATE_SWEEP_NOW_EVENT));
        patchItem(key, { crewTask: assigned.taskId, queued: false });
      } else {
        await props.onRun(
          todo,
          target ? { kind: "existing", sessionId: target.id } : { kind: "new" },
          {
            harness,
            model,
            isolated: !!row.isolated,
            plan: !!row.plan,
            feedback,
          },
        );
        patchItem(key, { queued: false, previous, summary: undefined });
      }
    } finally {
      dispatching.current = false;
      setPending(false);
    }
  }
  const tickQueue = useRef(() => {});
  tickQueue.current = () => {
    if (dispatching.current || !armed.length || panel || scope !== cwd) return;
    const batch = armed.filter((entry) =>
      queued.some(
        (t) =>
          t.id === entry.id &&
          entry.revision === t.updatedAt &&
          entry.settings === JSON.stringify(items[keyOf(t.id)]),
      ),
    );
    if (batch.length !== armed.length) {
      setArmed(batch);
      return;
    }
    const todo = queued.find(
      (t) =>
        batch.some((entry) => entry.id === t.id) &&
        !blocker(t, items[keyOf(t.id)]),
    );
    if (!todo) return;
    setArmed((ids) => ids.filter((entry) => entry.id !== todo.id));
    void run(todo, items[keyOf(todo.id)]).catch((cause) => {
      setError(String(cause));
      setArmed([]);
    });
  };
  useEffect(() => {
    if (!armed.length) return;
    const id = setInterval(() => tickQueue.current(), 1000);
    return () => clearInterval(id);
  }, [armed]);
  const show = (key: string) => {
    setError("");
    setPanel(key ? { key } : null);
  };
  const toolbar = (
    <div className="vg-board flex flex-wrap items-center gap-1.5">
      <select
        aria-label="Project scope"
        value={scope}
        onChange={(e) => {
          setScope(e.target.value);
          setArmed([]);
        }}
      >
        <option value={cwd}>This project</option>
        <option value="*">All projects</option>
      </select>
      <select
        aria-label="Show work"
        value={filters.kind ?? "all"}
        onChange={(e) => update({ kind: e.target.value as Filters["kind"] })}
      >
        {Object.entries({
          all: "All work",
          tasks: "Tasks only",
          sessions: "Chats only",
          active: "Active",
          pinned: "Pinned",
          archived: "Archived",
        }).map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
      <button
        aria-pressed={!!filters.hideDone}
        onClick={() => update({ hideDone: !filters.hideDone })}
      >
        Hide done
      </button>
      <button onClick={() => show("tools")}>Views & tools</button>
      <button onClick={props.onOpenList}>Task list</button>
      {(queued.length > 0 || armed.length > 0) && (
        <button onClick={() => show("queue")}>
          {armed.length ? "Queue active" : "Queue"} · {queued.length}
        </button>
      )}
      <button className="primary" onClick={() => show("new")}>
        + New task
      </button>
    </div>
  );
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <BoardView
        key={scope}
        {...props}
        cwd={scope}
        cards={visible}
        onOpenSession={classic ? props.onOpenSession : show}
        onOpenTodo={(id) => show(keyOf(id))}
        surface={{
          columns,
          filters,
          update,
          move,
          toolbar,
          empty: (
            <div className="vg-board space-y-3 text-center">
              <strong className="text-sm">
                {cards.length
                  ? "No work matches this view"
                  : "Manage your AI work"}
              </strong>
              <p>
                Create tasks, run an agent and review its changes before marking
                work complete.
              </p>
              {cards.length ? (
                <button onClick={() => savePreferences(scope, { filters: {} })}>
                  Clear filters
                </button>
              ) : (
                <button className="primary" onClick={() => show("new")}>
                  Create your first task
                </button>
              )}
            </div>
          ),
        }}
      />
      <footer className="flex flex-wrap items-center gap-3 border-t border-stroke px-4 py-2 text-[11px] text-content-muted">
        {projected.filter((c) => c.column === "inProgress").length} running ·{" "}
        {projected.filter((c) => c.flags.length).length} need attention ·{" "}
        {projected.filter((c) => c.column === "done").length} completed
        {classic && (
          <span>
            Classic shows finished chats as completed. Switch to Workflow for
            acceptance.
          </span>
        )}
        {pending && <span>Starting…</span>}
        {(error || storeError) && (
          <button role="alert" onClick={() => setError("")}>
            {error || storeError}
          </button>
        )}
      </footer>
      {panel && (
        <Modal
          key={selected}
          size="lg"
          fitViewport
          title={
            selected === "new"
              ? "New task"
              : selected === "tools"
                ? "Board tools"
                : selected === "queue"
                  ? "Execution queue"
                  : (task?.title ?? card?.title ?? "Work details")
          }
          onClose={() => setPanel(null)}
        >
          <div className="vg-board vg-board-body">
            {selected === "tools" ? (
              <BoardTools
                {...{
                  cwd,
                  scope,
                  prefs,
                  cards,
                  items,
                  sessions,
                  todos,
                  projects,
                  show,
                }}
              />
            ) : selected === "queue" ? (
              <>
                <p>
                  Runs saved tasks while this Board stays open. Pauses when a
                  panel opens. Only tasks authorized in this batch can start.
                  Limit includes other running chats.
                </p>
                <label>
                  Concurrent agents
                  <input
                    type="number"
                    min={1}
                    max={8}
                    value={limit}
                    onChange={(e) =>
                      savePreferences(scope, {
                        limit: Math.min(
                          8,
                          Math.max(1, Math.floor(+e.target.value)),
                        ),
                      })
                    }
                  />
                </label>
                {queued.map((t) => (
                  <button key={t.id} onClick={() => show(keyOf(t.id))}>
                    {t.title} · {blocker(t, items[keyOf(t.id)]) || "Ready"}
                  </button>
                ))}
                {error && <p role="alert">{error}</p>}
                <button
                  className="primary"
                  disabled={(!queued.length || scope !== cwd) && !armed.length}
                  onClick={() => {
                    setArmed(
                      armed.length
                        ? []
                        : queued.map((t) => ({
                            id: t.id,
                            revision: t.updatedAt,
                            settings: JSON.stringify(items[keyOf(t.id)]),
                          })),
                    );
                    setPanel(null);
                  }}
                >
                  {armed.length ? "Pause queue" : "Start queued tasks"}
                </button>
              </>
            ) : (
              <TaskPanel
                {...{
                  props,
                  task,
                  session,
                  meta,
                  card,
                  items,
                  todos,
                  projects,
                  crew,
                  run,
                  show,
                  columns,
                  pending,
                }}
                itemKey={panel.key}
                action={panel.action}
                close={() => setPanel(null)}
              />
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
