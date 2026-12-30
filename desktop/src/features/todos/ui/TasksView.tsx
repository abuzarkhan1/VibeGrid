import { trackFeatureAction } from "../../telemetry/telemetry";
import {
  Check,
  ChevronRight,
  ListEnd,
  LoaderCircle,
  Pencil,
  Plus,
  Trash2,
  Chatting,
} from "../../../shared/ui/icons";
import { OverlayNav } from "../../../app/shell/TitleBar";
import { WindowControls } from "../../../app/shell/WindowControls";
import { IS_MAC } from "../../../platform/tauri/platform";
import { useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  DUE_PRESET_OPTIONS,
  deriveTodoStatus,
  formatDueLabel,
  groupTodos,
  newTodoId,
  resolveDuePreset,
  type DuePreset,
  type Todo,
  type TodoPriority,
  type TodoRow,
  type TodoStatus,
  type TodoThreadState,
} from "../model/todo";
import {
  createTodo,
  deleteTodo,
  updateTodo,
  useTodos,
} from "../model/todoStore";

export type TodoDelegateTarget =
  | { kind: "new" }
  | { kind: "existing"; sessionId: string };

export type TaskSessionOption = { id: string; title: string };

type Props = {
  tabbed?: boolean;
  besideRail?: boolean;
  compactRail?: boolean;
  cwd?: string;
  onBoard?: () => void;
  onClose: () => void;
  onToggleSidebar?: () => void;
  threadStates: ReadonlyMap<string, TodoThreadState>;
  recentSessions?: readonly TaskSessionOption[];
  onOpenSession: (sessionId: string) => void;
  onDelegate: (todo: Todo, target: TodoDelegateTarget) => Promise<unknown> | void;
};

const ACTION_OUTLINE =
  "inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-content/15 px-2 text-[11px] text-content/75 transition-colors duration-150 ease-out hover:border-content/30 hover:bg-content/8 hover:text-content disabled:cursor-default disabled:opacity-40";
const ACTION_GHOST =
  "inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] text-content-muted transition-colors duration-150 ease-out hover:bg-content/8 hover:text-content disabled:cursor-default disabled:opacity-40";
const ICON_BUTTON =
  "grid size-6 place-items-center rounded-md text-content/40 transition-colors duration-150 ease-out hover:bg-content/8 hover:text-content";
const FIELD =
  "h-7 rounded-md border border-content/12 bg-transparent px-2 text-[12px] text-content outline-none placeholder:text-content-muted focus:border-content/25";
const PRIORITY_LABEL: Record<TodoPriority, string> = {
  none: "None",
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
};
const PRIORITY_RANK: Record<TodoPriority, string> = {
  none: "",
  low: "text-content-muted",
  medium: "text-state-working",
  high: "text-state-waiting-fg",
  urgent: "text-state-waiting-fg",
};

export function TasksView({
  onBoard,
  tabbed = false,
  besideRail = false,
  compactRail = false,
  cwd,
  onClose,
  onToggleSidebar,
  threadStates,
  recentSessions = [],
  onOpenSession,
  onDelegate,
}: Props) {
  return (
    <div
      role="region"
      aria-label="Tasks"
      data-app-tasks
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
            <ListEnd
              className="size-3.5 shrink-0 text-content/45"
              strokeWidth={1.75}
            />
            <span className="min-w-0 truncate text-content">Tasks</span>
          </div>
          {onBoard && <button className="mr-3 rounded border border-stroke px-2 py-1 text-xs" onClick={onBoard}>Board</button>}
          {IS_MAC ? null : <WindowControls />}
        </div>
      ) : null}
      <TasksContent
        cwd={cwd}
        threadStates={threadStates}
        recentSessions={recentSessions}
        onOpenSession={onOpenSession}
        onDelegate={onDelegate}
      />
    </div>
  );
}

type EditValues = {
  title: string;
  notes: string;
  priority: TodoPriority;
  dueDate: string | null;
};

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function TasksContent({
  cwd,
  threadStates,
  recentSessions = [],
  onOpenSession,
  onDelegate,
}: Pick<
  Props,
  "cwd" | "threadStates" | "recentSessions" | "onOpenSession" | "onDelegate"
>) {
  const { todos, status, error: loadError } = useTodos();
  const [quickTitle, setQuickTitle] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [delegatingId, setDelegatingId] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [completedOpen, setCompletedOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const now = Date.now();
  const rows: TodoRow[] = todos.map((todo) => {
    const thread = todo.threadId ? threadStates.get(todo.threadId) ?? null : null;
    return { todo, status: deriveTodoStatus({ todo, thread, now }), thread };
  });
  const { sections, completed } = groupTodos(rows);
  const message = actionError ?? (status === "error" ? loadError : null);

  async function addTask(event?: FormEvent) {
    event?.preventDefault();
    const title = quickTitle.trim();
    if (!title) return;
    setQuickTitle("");
    setActionError(null);
    try {
      await createTodo({
        id: newTodoId(),
        title,
        notes: "",
        priority: "none",
        projectId: cwd ?? null,
        dueDate: null,
      });
      trackFeatureAction("tasks", "task_created");
    } catch (cause) {
      setActionError(messageOf(cause));
    }
  }

  async function run(action: () => Promise<unknown>) {
    setActionError(null);
    try {
      await action();
    } catch (cause) {
      setActionError(messageOf(cause));
    }
  }

  async function delegate(todo: Todo, target: TodoDelegateTarget) {
    setPendingId(todo.id);
    setActionError(null);
    try {
      await onDelegate(todo, target);
      setDelegatingId(null);
    } catch (cause) {
      setActionError(messageOf(cause));
    } finally {
      setPendingId(null);
    }
  }

  async function saveEdit(todo: Todo, values: EditValues) {
    setActionError(null);
    try {
      await updateTodo({
        id: todo.id,
        title: values.title,
        notes: values.notes,
        priority: values.priority,
        dueDate: values.dueDate,
      });
      setEditingId(null);
    } catch (cause) {
      setActionError(messageOf(cause));
    }
  }

  const renderRow = (row: TodoRow) => (
    <TaskRow
      key={row.todo.id}
      row={row}
      editing={editingId === row.todo.id}
      delegating={delegatingId === row.todo.id}
      pending={pendingId === row.todo.id}
      recentSessions={recentSessions}
      onEdit={() =>
        setEditingId((current) => (current === row.todo.id ? null : row.todo.id))
      }
      onCancelEdit={() => setEditingId(null)}
      onToggle={() =>
        void run(() =>
          updateTodo({ id: row.todo.id, completed: row.todo.completedAt === null }),
        )
      }
      onDelete={() => void run(() => deleteTodo(row.todo.id))}
      onOpenChat={() => {
        if (row.todo.threadId) onOpenSession(row.todo.threadId);
      }}
      onStart={() => void delegate(row.todo, { kind: "new" })}
      onToggleDelegating={() =>
        setDelegatingId((current) =>
          current === row.todo.id ? null : row.todo.id,
        )
      }
      onDelegate={(target) => void delegate(row.todo, target)}
      onSave={(values) => void saveEdit(row.todo, values)}
      onUnlink={() => void run(() => updateTodo({ id: row.todo.id, threadId: null }))}
    />
  );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 pb-24 pt-6">
        <form
          onSubmit={(event) => void addTask(event)}
          className="flex items-center gap-2 rounded-md border border-content/10 px-3 py-2 transition-colors duration-150 ease-out focus-within:border-content/25"
        >
          <Plus className="size-3.5 shrink-0 text-content/35" strokeWidth={1.75} />
          <input
            aria-label="New task"
            placeholder="Add a task…"
            value={quickTitle}
            onChange={(event) => setQuickTitle(event.target.value)}
            onKeyDown={(event: ReactKeyboardEvent<HTMLInputElement>) => {
              if (event.key === "Escape") setQuickTitle("");
            }}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-content outline-none placeholder:text-content-muted"
          />
          <button
            type="submit"
            aria-label="Add task"
            disabled={quickTitle.trim().length === 0}
            className={ACTION_OUTLINE}
          >
            Add
          </button>
        </form>

        {message ? (
          <p role="alert" className="px-1 text-[12px] text-state-danger">
            {message}
          </p>
        ) : null}

        {status === "loading" && todos.length === 0 ? (
          <p role="status" className="px-1 text-[12px] text-content-muted">
            Loading tasks…
          </p>
        ) : null}

        {status === "ready" && todos.length === 0 ? (
          <div className="rounded-md border border-dashed border-content/10 px-4 py-16 text-center text-[12px] text-content-muted">
            No tasks yet
          </div>
        ) : null}

        {sections.map((section) => (
          <section key={section.key} className="space-y-1.5">
            <h2 className="px-1 text-[11px] font-semibold uppercase tracking-wide text-content-muted">
              {section.label}
            </h2>
            <ul className="space-y-1.5">{section.rows.map(renderRow)}</ul>
          </section>
        ))}

        {completed.length > 0 ? (
          <section className="space-y-1.5">
            <button
              type="button"
              aria-label="Completed tasks"
              aria-expanded={completedOpen}
              onClick={() => setCompletedOpen((current) => !current)}
              className="flex w-full items-center gap-1.5 px-1 py-1 text-[11px] font-semibold uppercase tracking-wide text-content-muted transition-colors duration-150 ease-out hover:text-content"
            >
              <ChevronRight
                className={`size-3 transition-transform duration-150 ease-out ${
                  completedOpen ? "rotate-90" : ""
                }`}
                strokeWidth={2}
              />
              Completed
              <span className="text-content-muted">{completed.length}</span>
            </button>
            {completedOpen ? (
              <ul className="space-y-1.5">{completed.map(renderRow)}</ul>
            ) : null}
          </section>
        ) : null}
      </div>
    </div>
  );
}

function TaskRow({
  row,
  editing,
  delegating,
  pending,
  recentSessions,
  onEdit,
  onCancelEdit,
  onToggle,
  onDelete,
  onOpenChat,
  onStart,
  onToggleDelegating,
  onDelegate,
  onSave,
  onUnlink,
}: {
  row: TodoRow;
  editing: boolean;
  delegating: boolean;
  pending: boolean;
  recentSessions: readonly TaskSessionOption[];
  onEdit: () => void;
  onCancelEdit: () => void;
  onToggle: () => void;
  onDelete: () => void;
  onOpenChat: () => void;
  onStart: () => void;
  onToggleDelegating: () => void;
  onDelegate: (target: TodoDelegateTarget) => void;
  onSave: (values: EditValues) => void;
  onUnlink: () => void;
}) {
  const { todo, status } = row;
  const done = status.kind === "done";
  const due = todo.dueDate ? formatDueLabel(todo.dueDate, new Date()) : null;
  return (
    <li
      data-todo-id={todo.id}
      className="group rounded-md border border-content/8 px-3 py-2.5 transition-colors duration-150 ease-out hover:border-content/16"
    >
      <div className="flex items-start gap-2.5">
        <button
          type="button"
          aria-label={`${done ? "Reopen" : "Complete"} ${todo.title}`}
          onClick={onToggle}
          className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border transition-colors duration-150 ease-out ${
            done
              ? "border-state-done/60 bg-state-done/20 text-state-done"
              : "border-content/25 text-transparent hover:border-content/50"
          }`}
        >
          <Check className="size-2.5" strokeWidth={3} />
        </button>
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={onEdit}
            className={`block max-w-full truncate text-left text-[13px] font-medium outline-none focus-visible:underline ${
              done ? "text-content-muted line-through" : "text-content"
            }`}
          >
            {todo.title}
          </button>
          {todo.notes.trim() ? (
            <p className="mt-0.5 line-clamp-2 whitespace-pre-line text-[12px] leading-snug text-content-muted">
              {todo.notes.trim()}
            </p>
          ) : null}
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
            {todo.priority !== "none" ? (
              <span
                className={`text-[10px] font-semibold uppercase tracking-wide ${
                  PRIORITY_RANK[todo.priority]
                }`}
              >
                {PRIORITY_LABEL[todo.priority]}
              </span>
            ) : null}
            {due ? (
              <span className={due.overdue ? "text-state-danger" : "text-content-muted"}>
                {due.label}
              </span>
            ) : null}
            <StatusChip status={status} />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {pending ? (
            <span className="flex items-center gap-1 text-[11px] text-content-muted">
              <LoaderCircle className="size-3 animate-spin" strokeWidth={2} />
              Starting
            </span>
          ) : (
            <>
              {!done && todo.threadId === null ? (
                <>
                  <button
                    type="button"
                    aria-label={`Start a chat for ${todo.title}`}
                    onClick={onStart}
                    className={ACTION_OUTLINE}
                  >
                    Start
                  </button>
                  {recentSessions.length > 0 ? (
                    <button
                      type="button"
                      aria-label={`Choose a chat for ${todo.title}`}
                      aria-expanded={delegating}
                      onClick={onToggleDelegating}
                      className={ACTION_GHOST}
                    >
                      Choose
                    </button>
                  ) : null}
                </>
              ) : null}
              {todo.threadId !== null ? (
                <button
                  type="button"
                  aria-label={`Open chat for ${todo.title}`}
                  onClick={onOpenChat}
                  className={ACTION_GHOST}
                >
                  <Chatting className="size-3" strokeWidth={1.75} />
                  Open
                </button>
              ) : null}
            </>
          )}
          <button
            type="button"
            aria-label={`Edit ${todo.title}`}
            onClick={onEdit}
            className={`${ICON_BUTTON} opacity-0 group-hover:opacity-100 focus-visible:opacity-100`}
          >
            <Pencil className="size-3" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            aria-label={`Delete ${todo.title}`}
            onClick={onDelete}
            className={`${ICON_BUTTON} opacity-0 hover:text-state-danger group-hover:opacity-100 focus-visible:opacity-100`}
          >
            <Trash2 className="size-3" strokeWidth={1.75} />
          </button>
        </div>
      </div>
      {delegating ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-content/8 pt-2">
          <span className="text-[11px] text-content-muted">Hand off to</span>
          {recentSessions.map((session) => (
            <button
              key={session.id}
              type="button"
              onClick={() => onDelegate({ kind: "existing", sessionId: session.id })}
              className={ACTION_OUTLINE}
            >
              {session.title}
            </button>
          ))}
        </div>
      ) : null}
      {editing ? (
        <TaskEditor
          todo={todo}
          onCancel={onCancelEdit}
          onSave={onSave}
          onUnlink={onUnlink}
        />
      ) : null}
    </li>
  );
}

function StatusChip({ status }: { status: TodoStatus }) {
  if (status.chatMissing) {
    return <span className="text-state-danger">Chat missing</span>;
  }
  if (status.kind === "needs") {
    return <span className="text-state-waiting-fg">{status.detail}</span>;
  }
  if (status.kind === "running" || status.kind === "starting") {
    return (
      <span className="flex items-center gap-1 text-state-working">
        <span className="size-1.5 animate-pulse rounded-full bg-state-working" />
        {status.detail ?? status.label}
      </span>
    );
  }
  if (status.kind === "stopped") {
    return <span className="text-state-danger">{status.label}</span>;
  }
  if (status.kind === "review") {
    return <span className="text-content-muted">{status.detail ?? status.label}</span>;
  }
  return null;
}

function TaskEditor({
  todo,
  onCancel,
  onSave,
  onUnlink,
}: {
  todo: Todo;
  onCancel: () => void;
  onSave: (values: EditValues) => void;
  onUnlink: () => void;
}) {
  const [title, setTitle] = useState(todo.title);
  const [notes, setNotes] = useState(todo.notes);
  const [priority, setPriority] = useState<TodoPriority>(todo.priority);
  const [dueDate, setDueDate] = useState<string | null>(todo.dueDate);
  const applyPreset = (preset: DuePreset) => {
    setDueDate(resolveDuePreset(preset, new Date()));
  };
  return (
    <div className="mt-2.5 space-y-2 border-t border-content/8 pt-2.5">
      <input
        aria-label="Task title"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        className={`${FIELD} w-full`}
      />
      <textarea
        aria-label="Task notes"
        value={notes}
        rows={2}
        onChange={(event) => setNotes(event.target.value)}
        placeholder="Notes"
        className="w-full resize-none rounded-md border border-content/12 bg-transparent px-2 py-1.5 text-[12px] leading-snug text-content outline-none placeholder:text-content-muted focus:border-content/25"
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <select
          aria-label="Priority"
          value={priority}
          onChange={(event) => setPriority(event.target.value as TodoPriority)}
          className={FIELD}
        >
          {(Object.keys(PRIORITY_LABEL) as TodoPriority[]).map((value) => (
            <option key={value} value={value}>
              {PRIORITY_LABEL[value]}
            </option>
          ))}
        </select>
        <input
          aria-label="Due date"
          type="date"
          value={dueDate ?? ""}
          onChange={(event) => setDueDate(event.target.value || null)}
          className={`${FIELD} [color-scheme:dark]`}
        />
        {DUE_PRESET_OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-label={`Due ${option.label.toLowerCase()}`}
            onClick={() => applyPreset(option.value)}
            className={ACTION_GHOST}
          >
            {option.label}
          </button>
        ))}
        {dueDate !== null ? (
          <button
            type="button"
            aria-label="Clear due date"
            onClick={() => setDueDate(null)}
            className={ACTION_GHOST}
          >
            Clear
          </button>
        ) : null}
      </div>
      <div className="flex items-center justify-end gap-1.5">
        {todo.threadId !== null ? (
          <button type="button" onClick={onUnlink} className={ACTION_GHOST}>
            Unlink chat
          </button>
        ) : null}
        <button type="button" onClick={onCancel} className={ACTION_GHOST}>
          Cancel
        </button>
        <button
          type="button"
          aria-label="Save task"
          disabled={title.trim().length === 0}
          onClick={() =>
            onSave({
              title: title.trim(),
              notes: notes.trim(),
              priority,
              dueDate,
            })
          }
          className={ACTION_OUTLINE}
        >
          Save
        </button>
      </div>
    </div>
  );
}
