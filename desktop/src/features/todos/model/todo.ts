export type TodoPriority = "none" | "low" | "medium" | "high" | "urgent";

export interface Todo {
  id: string;
  title: string;
  notes: string;
  priority: TodoPriority;
  projectId: string | null;
  dueDate: string | null;
  threadId: string | null;
  delegationBaseTurnId: string | null;
  linkedAt: number | null;
  completedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface TodoPatch {
  id: string;
  title?: string;
  notes?: string;
  priority?: TodoPriority;
  projectId?: string | null;
  dueDate?: string | null;
  threadId?: string | null;
  delegationBaseTurnId?: string | null;
  completed?: boolean;
  expectedThreadId?: string | null;
}

/** The linked chat, normalized to the few facts a task row renders. */
export interface TodoThreadState {
  exists: boolean;
  busy: boolean;
  pendingApproval: boolean;
  pendingInput: boolean;
  planReady: boolean;
  failed: boolean;
  latestTurnId: string | null;
  lastActivityAt: number | null;
}

export type TodoStatusKind =
  | "todo"
  | "starting"
  | "needs"
  | "running"
  | "stopped"
  | "review"
  | "done";

export interface TodoStatus {
  kind: TodoStatusKind;
  label: string;
  detail: string | null;
  chatMissing: boolean;
}

export interface TodoRow {
  todo: Todo;
  status: TodoStatus;
  thread: TodoThreadState | null;
}

export type TodoSectionKey = "needs" | "running" | "todo";

export interface TodoSection {
  key: TodoSectionKey;
  label: string;
  rows: TodoRow[];
}

export const NEEDS_APPROVAL_DETAIL = "Waiting for your approval";
export const NEEDS_ANSWER_DETAIL = "Asked you a question";

const TODO_STATUS: TodoStatus = {
  kind: "todo",
  label: "To do",
  detail: null,
  chatMissing: false,
};

/** How long a new link's chat may take to show up before it counts as missing. */
const LINK_SETTLE_MS = 60_000;

export function applyTodoPatch(
  todo: Todo,
  patch: TodoPatch,
  updatedAt: number,
): Todo {
  const completedAt =
    patch.completed === undefined
      ? todo.completedAt
      : patch.completed
        ? (todo.completedAt ?? updatedAt)
        : null;
  const threadChanged =
    patch.threadId !== undefined && patch.threadId !== todo.threadId;
  return {
    ...todo,
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
    ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
    ...(patch.projectId !== undefined ? { projectId: patch.projectId } : {}),
    ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate } : {}),
    ...(patch.threadId !== undefined ? { threadId: patch.threadId } : {}),
    ...(threadChanged
      ? { linkedAt: patch.threadId === null ? null : updatedAt }
      : {}),
    // A new link without its own base turn has none: the old one described another chat.
    ...(patch.delegationBaseTurnId !== undefined
      ? { delegationBaseTurnId: patch.delegationBaseTurnId }
      : threadChanged
        ? { delegationBaseTurnId: null }
        : {}),
    completedAt,
    updatedAt,
  };
}

export function buildDelegationPrompt(todo: Pick<Todo, "title" | "notes">): string {
  const notes = todo.notes.trim();
  return notes.length > 0 ? `${todo.title}\n\n${notes}` : todo.title;
}

function isLinkSettling(
  todo: Pick<Todo, "linkedAt">,
  now: number,
): boolean {
  return todo.linkedAt !== null && now - todo.linkedAt < LINK_SETTLE_MS;
}

export function deriveTodoStatus(input: {
  todo: Pick<
    Todo,
    "completedAt" | "threadId" | "delegationBaseTurnId" | "linkedAt"
  >;
  thread: TodoThreadState | null;
  now: number;
}): TodoStatus {
  const { todo, thread } = input;
  if (todo.completedAt !== null) {
    return { ...TODO_STATUS, kind: "done", label: "Done" };
  }
  if (todo.threadId === null) {
    return TODO_STATUS;
  }
  if (thread === null || !thread.exists) {
    // Another window (or this one after a reload) may still be creating the chat.
    if (isLinkSettling(todo, input.now)) {
      return { ...TODO_STATUS, kind: "starting", label: "Starting" };
    }
    return { ...TODO_STATUS, chatMissing: true };
  }
  // Handed to an existing chat whose delegated turn hasn't appeared yet: the chat's
  // current state belongs to earlier work.
  if (
    todo.delegationBaseTurnId !== null &&
    thread.latestTurnId === todo.delegationBaseTurnId
  ) {
    return { ...TODO_STATUS, kind: "starting", label: "Starting" };
  }
  if (thread.pendingApproval) {
    return {
      ...TODO_STATUS,
      kind: "needs",
      label: "Needs you",
      detail: NEEDS_APPROVAL_DETAIL,
    };
  }
  if (thread.pendingInput) {
    return {
      ...TODO_STATUS,
      kind: "needs",
      label: "Needs you",
      detail: NEEDS_ANSWER_DETAIL,
    };
  }
  if (thread.busy) {
    return { ...TODO_STATUS, kind: "running", label: "Running", detail: "Working" };
  }
  if (thread.failed) {
    return { ...TODO_STATUS, kind: "stopped", label: "Failed" };
  }
  if (thread.planReady) {
    return { ...TODO_STATUS, kind: "review", label: "Review", detail: "Plan ready" };
  }
  return { ...TODO_STATUS, kind: "review", label: "Review", detail: "Finished" };
}

const PRIORITY_RANK: Record<TodoPriority, number> = {
  none: 0,
  low: 1,
  medium: 2,
  high: 3,
  urgent: 4,
};

const SECTION_BY_STATUS: Record<Exclude<TodoStatusKind, "done">, TodoSectionKey> = {
  needs: "needs",
  review: "needs",
  stopped: "needs",
  running: "running",
  starting: "running",
  todo: "todo",
};

const SECTION_LABELS: Record<TodoSectionKey, string> = {
  needs: "Needs you",
  running: "Running",
  todo: "To do",
};

const SECTION_ORDER: readonly TodoSectionKey[] = ["needs", "running", "todo"];

function compareOpenRows(left: TodoRow, right: TodoRow): number {
  const byPriority =
    PRIORITY_RANK[right.todo.priority] - PRIORITY_RANK[left.todo.priority];
  if (byPriority !== 0) return byPriority;
  const leftDue = left.todo.dueDate;
  const rightDue = right.todo.dueDate;
  if (leftDue !== rightDue) {
    if (leftDue === null) return 1;
    if (rightDue === null) return -1;
    return leftDue.localeCompare(rightDue);
  }
  return left.todo.createdAt - right.todo.createdAt;
}

/** Open to-dos grouped by what they need from the user; empty sections are dropped. */
export function groupTodos(rows: readonly TodoRow[]): {
  sections: TodoSection[];
  completed: TodoRow[];
} {
  const bySection = new Map<TodoSectionKey, TodoRow[]>();
  const completed: TodoRow[] = [];
  for (const row of rows) {
    if (row.status.kind === "done") {
      completed.push(row);
      continue;
    }
    const key = SECTION_BY_STATUS[row.status.kind];
    const list = bySection.get(key) ?? [];
    list.push(row);
    bySection.set(key, list);
  }
  const sections = SECTION_ORDER.flatMap((key) => {
    const sectionRows = bySection.get(key);
    return sectionRows && sectionRows.length > 0
      ? [{ key, label: SECTION_LABELS[key], rows: [...sectionRows].sort(compareOpenRows) }]
      : [];
  });
  completed.sort(
    (left, right) => (right.todo.completedAt ?? 0) - (left.todo.completedAt ?? 0),
  );
  return { sections, completed };
}

export function newTodoId(): string {
  // Bare uuid: the Rust side validates ids against [A-Za-z0-9_-] (validate_id
  // in session_store.rs), so prefixes with separators fail todos_create.
  return crypto.randomUUID();
}

// ── Due dates ────────────────────────────────────────────────────────

export function toLocalDueDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseLocalDueDate(dueDate: string): Date {
  const [year, month, day] = dueDate.split("-").map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1);
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

export type DuePreset = "today" | "tomorrow" | "nextWeek";

export const DUE_PRESET_OPTIONS: ReadonlyArray<{ value: DuePreset; label: string }> = [
  { value: "today", label: "Today" },
  { value: "tomorrow", label: "Tomorrow" },
  { value: "nextWeek", label: "Next week" },
];

export function resolveDuePreset(preset: DuePreset, now: Date): string {
  if (preset === "today") return toLocalDueDate(now);
  if (preset === "tomorrow") return toLocalDueDate(addDays(now, 1));
  // Next Monday, or a week out when today is already Monday.
  const daysUntilMonday = (8 - now.getDay()) % 7 || 7;
  return toLocalDueDate(addDays(now, daysUntilMonday));
}

export function formatDueLabel(
  dueDate: string,
  now: Date,
): { label: string; overdue: boolean; isToday: boolean } {
  const today = parseLocalDueDate(toLocalDueDate(now));
  const due = parseLocalDueDate(dueDate);
  const dayDiff = Math.round((due.getTime() - today.getTime()) / 86_400_000);
  if (dayDiff === 0) return { label: "Today", overdue: false, isToday: true };
  if (dayDiff === 1) return { label: "Tomorrow", overdue: false, isToday: false };
  if (dayDiff === -1) return { label: "Yesterday", overdue: true, isToday: false };
  if (dayDiff > 1 && dayDiff < 7) {
    return {
      label: due.toLocaleDateString(undefined, { weekday: "short" }),
      overdue: false,
      isToday: false,
    };
  }
  const sameYear = due.getFullYear() === today.getFullYear();
  return {
    label: due.toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      ...(sameYear ? {} : { year: "numeric" }),
    }),
    overdue: dayDiff < 0,
    isToday: false,
  };
}
