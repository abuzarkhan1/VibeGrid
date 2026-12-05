import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  applyTodoPatch,
  type Todo,
  type TodoPatch,
  type TodoPriority,
} from "./todo";

export interface TodoDraft {
  id: string;
  title: string;
  notes: string;
  priority: TodoPriority;
  projectId: string | null;
  dueDate: string | null;
}

export type TodoLoadStatus = "idle" | "loading" | "ready" | "error";

export interface TodosState {
  todos: readonly Todo[];
  status: TodoLoadStatus;
  error: string | null;
}

const EMPTY: readonly Todo[] = [];

let todos: Todo[] = [];
let status: TodoLoadStatus = "idle";
let error: string | null = null;
let state: TodosState = { todos: EMPTY, status, error };
const listeners = new Set<() => void>();
let loadPromise: Promise<readonly Todo[]> | null = null;
// Ids are client-generated and never reused; a late reply must not resurrect one.
const deletedIds = new Set<string>();

function publish() {
  state = { todos, status, error };
  for (const listener of listeners) listener();
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function setTodos(next: Todo[]) {
  todos = next;
  publish();
}

function upsert(row: Todo) {
  if (deletedIds.has(row.id)) return;
  const index = todos.findIndex((todo) => todo.id === row.id);
  if (index === -1) {
    setTodos([...todos, row]);
    return;
  }
  if (row.updatedAt < todos[index]!.updatedAt) return;
  const next = [...todos];
  next[index] = row;
  setTodos(next);
}

function replaceRow(row: Todo) {
  if (deletedIds.has(row.id)) return;
  setTodos(
    todos.map((todo) => (todo.id === row.id ? row : todo)),
  );
}

export function subscribeTodos(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getTodosState(): TodosState {
  return state;
}

export function peekTodos(): readonly Todo[] {
  return todos;
}

export function loadTodos(): Promise<readonly Todo[]> {
  if (status === "ready") return Promise.resolve(todos);
  if (loadPromise) return loadPromise;
  status = "loading";
  error = null;
  publish();
  loadPromise = invoke<Todo[]>("todos_list")
    .then((rows) => {
      loadPromise = null;
      status = "ready";
      const byId = new Map(rows.map((row) => [row.id, row] as const));
      // Rows written while the snapshot was in flight are newer than it.
      for (const local of todos) {
        const server = byId.get(local.id);
        if (!server || local.updatedAt > server.updatedAt) {
          byId.set(local.id, local);
        }
      }
      todos = [...byId.values()].filter((row) => !deletedIds.has(row.id));
      publish();
      return todos;
    })
    .catch((cause: unknown) => {
      loadPromise = null;
      status = "error";
      error = messageOf(cause);
      publish();
      throw cause;
    });
  return loadPromise;
}

export async function createTodo(draft: TodoDraft): Promise<Todo> {
  const now = Date.now();
  const optimistic: Todo = {
    ...draft,
    threadId: null,
    delegationBaseTurnId: null,
    linkedAt: null,
    completedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  setTodos([...todos, optimistic]);
  try {
    const saved = await invoke<Todo>("todos_create", { todo: draft });
    replaceRow(saved);
    return saved;
  } catch (cause) {
    setTodos(todos.filter((todo) => todo.id !== draft.id));
    throw cause;
  }
}

export async function updateTodo(patch: TodoPatch): Promise<Todo> {
  const current = todos.find((todo) => todo.id === patch.id);
  if (!current) throw new Error("This task no longer exists.");
  const optimisticAt = Math.max(Date.now(), current.updatedAt + 1);
  const optimistic = applyTodoPatch(current, patch, optimisticAt);
  const expectedThreadId =
    patch.expectedThreadId === undefined
      ? current.threadId
      : patch.expectedThreadId;
  setTodos(
    todos.map((todo) => (todo.id === patch.id ? optimistic : todo)),
  );
  try {
    const saved = await invoke<Todo>("todos_update", {
      patch: { ...patch, expectedThreadId },
    });
    upsert(saved);
    return saved;
  } catch (cause) {
    // Only this attempt's optimistic row may be rolled back; a newer save owns the row.
    const latest = todos.find((todo) => todo.id === patch.id);
    if (latest?.updatedAt === optimisticAt) {
      replaceRow(current);
    }
    throw cause;
  }
}

export async function deleteTodo(id: string): Promise<void> {
  const current = todos.find((todo) => todo.id === id);
  deletedIds.add(id);
  if (current) setTodos(todos.filter((todo) => todo.id !== id));
  try {
    await invoke("todos_delete", { id });
  } catch (cause) {
    deletedIds.delete(id);
    if (current && !todos.some((todo) => todo.id === id)) {
      setTodos([...todos, current]);
    }
    throw cause;
  }
}

export function resetTodoStoreForTests(): void {
  todos = [];
  status = "idle";
  error = null;
  state = { todos: EMPTY, status, error };
  loadPromise = null;
  deletedIds.clear();
  listeners.clear();
}

export function useTodos(): TodosState {
  const snapshot = useSyncExternalStore(
    subscribeTodos,
    getTodosState,
    getTodosState,
  );
  useEffect(() => {
    void loadTodos().catch(() => undefined);
  }, []);
  return snapshot;
}

let cachedState: TodosState | null = null;
let cachedThread: string | null | undefined;
let cachedResult = false;

function threadHasOpenTodo(threadId: string | null | undefined): boolean {
  // No thread means no chat: an unlinked todo's null threadId must not match.
  if (!threadId) return false;
  if (cachedState !== state || cachedThread !== threadId) {
    cachedState = state;
    cachedThread = threadId;
    cachedResult = state.todos.some(
      (todo) => todo.threadId === threadId && todo.completedAt === null,
    );
  }
  return cachedResult;
}

/**
 * Whether the thread already has an open todo — the one fact the task strip's
 * save action needs. Subscribing the pane to the whole todos store would
 * re-render the transcript on every backlog edit; this snapshot is a primitive
 * that only changes when the answer does.
 */
export function useThreadHasOpenTodo(
  threadId: string | null | undefined,
): boolean {
  const snapshot = useSyncExternalStore(
    subscribeTodos,
    () => threadHasOpenTodo(threadId),
    () => false,
  );
  useEffect(() => {
    void loadTodos().catch(() => undefined);
  }, []);
  return snapshot;
}
