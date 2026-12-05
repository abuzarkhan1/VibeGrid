import type { Todo } from "../../todos/model/todo";
import { newTodoId } from "../../todos/model/todo";
import {
  createTodo,
  deleteTodo,
  updateTodo,
} from "../../todos/model/todoStore";

/** Mirrors TITLE_MAX in src-tauri/src/todos.rs; the host rejects longer titles. */
const TITLE_MAX = 500;

export function taskTodoTitle(text: string): string {
  return Array.from(text.trim()).slice(0, TITLE_MAX).join("").trim();
}

export async function saveTaskAsTodo(options: {
  text: string;
  sessionId: string;
  projectId: string | null;
}): Promise<Todo> {
  const id = newTodoId();
  await createTodo({
    id,
    title: taskTodoTitle(options.text),
    notes: "",
    priority: "none",
    projectId: options.projectId,
    dueDate: null,
  });
  try {
    return await updateTodo({ id, threadId: options.sessionId });
  } catch (cause) {
    // An unlinked row would be stranded in the backlog; this save owns it.
    await deleteTodo(id).catch(() => undefined);
    throw cause;
  }
}
