import { useSyncExternalStore } from "react";
import { createTodo } from "../../todos/model/todoStore";
import { toLocalDueDate, type Todo } from "../../todos/model/todo";
import {
  keyOf,
  nextDate,
  type Metadata,
  type Preferences,
  type WorkMeta,
} from "./workflow";

const KEY = "vibegrid.board.v1";
type Store = { items: Metadata; preferences: Record<string, Preferences> };
let cached: string | null | undefined;
let state: Store = { items: {}, preferences: {} };
function read() {
  const raw = localStorage.getItem(KEY);
  if (raw !== cached) {
    try {
      const parsed = JSON.parse(raw || "{}");
      state = {
        items: parsed?.items ?? {},
        preferences: parsed?.preferences ?? {},
      };
    } catch {
      state = { items: {}, preferences: {} };
    }
    cached = raw;
  }
  return state;
}
function write(data: Store) {
  localStorage.setItem(KEY, JSON.stringify(data));
  window.dispatchEvent(new Event(KEY));
}
function subscribe(update: () => void) {
  const change = (event: StorageEvent) => {
    if (event.key === KEY || !event.key) update();
  };
  window.addEventListener("storage", change);
  window.addEventListener(KEY, update);
  return () => {
    window.removeEventListener("storage", change);
    window.removeEventListener(KEY, update);
  };
}
export function useBoardStore() {
  return useSyncExternalStore(subscribe, read);
}
export function patchItem(key: string, patch: WorkMeta) {
  const store = read();
  write({
    ...store,
    items: { ...store.items, [key]: { ...store.items[key], ...patch } },
  });
}
export function savePreferences(scope: string, patch: Preferences) {
  const store = read();
  write({
    ...store,
    preferences: {
      ...store.preferences,
      [scope]: { ...store.preferences[scope], ...patch },
    },
  });
}
export async function generateRecurring(
  todos: readonly Todo[],
  today = toLocalDueDate(new Date()),
) {
  for (const todo of todos) {
    const key = keyOf(todo.id);
    const row = read().items[key];
    if (
      !row?.repeat ||
      row.repeat < 1 ||
      !row.next ||
      row.next > today ||
      row.archived
    )
      continue;
    const id = "repeat-" + todo.id + "-" + row.next;
    if (!todos.some((t) => t.id === id)) {
      await createTodo({
        id,
        title: todo.title,
        notes: todo.notes,
        dueDate: row.next,
        projectId: todo.projectId,
        priority: todo.priority,
      });
      patchItem(keyOf(id), {
        labels: row.labels,
        harness: row.harness,
        model: row.model,
        isolated: row.isolated,
        budget: row.budget,
      });
    }
    if (read().items[key]?.next === row.next)
      patchItem(key, { next: nextDate(today, row.repeat) });
  }
}
