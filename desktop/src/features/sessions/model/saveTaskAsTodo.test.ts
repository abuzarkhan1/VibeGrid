import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Todo } from "../../todos/model/todo";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

beforeEach(() => {
  vi.resetModules();
  invoke.mockReset();
});

async function bridge() {
  return import("./saveTaskAsTodo");
}

function row(overrides: Partial<Todo> = {}): Todo {
  return {
    id: "todo-1",
    title: "Fix lint",
    notes: "",
    priority: "none",
    projectId: null,
    dueDate: null,
    threadId: null,
    delegationBaseTurnId: null,
    linkedAt: null,
    completedAt: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe("taskTodoTitle", () => {
  it("truncates to the backend title limit", async () => {
    const { taskTodoTitle } = await bridge();
    expect(taskTodoTitle("x".repeat(600))).toHaveLength(500);
  });

  it("counts characters, not UTF-16 units", async () => {
    const { taskTodoTitle } = await bridge();
    expect(taskTodoTitle("😀".repeat(300))).toBe("😀".repeat(300));
  });
});

describe("saveTaskAsTodo", () => {
  it("creates the task, then links it to the thread", async () => {
    invoke.mockImplementation(
      (
        command: string,
        args: {
          todo?: { id: string };
          patch?: { id: string; threadId: string };
        },
      ) => {
        if (command === "todos_create")
          return Promise.resolve(row({ id: args.todo!.id, title: "Fix lint" }));
        if (command === "todos_update")
          return Promise.resolve(
            row({
              id: args.patch!.id,
              title: "Fix lint",
              threadId: args.patch!.threadId,
              linkedAt: 2,
              updatedAt: 2,
            }),
          );
        return Promise.reject(new Error(`unexpected ${command}`));
      },
    );

    const { saveTaskAsTodo } = await bridge();
    const saved = await saveTaskAsTodo({
      text: "Fix lint",
      sessionId: "session-1",
      projectId: "/repo",
    });

    expect(saved.threadId).toBe("session-1");
    expect(invoke).toHaveBeenNthCalledWith(1, "todos_create", {
      todo: {
        id: expect.any(String),
        title: "Fix lint",
        notes: "",
        priority: "none",
        projectId: "/repo",
        dueDate: null,
      },
    });
    expect(invoke).toHaveBeenNthCalledWith(2, "todos_update", {
      patch: {
        id: saved.id,
        threadId: "session-1",
        expectedThreadId: null,
      },
    });
  });

  it("deletes the new task when linking fails", async () => {
    invoke.mockImplementation((command: string, args: { todo?: { id: string } }) => {
      if (command === "todos_create")
        return Promise.resolve(row({ id: args.todo!.id }));
      if (command === "todos_update")
        return Promise.reject(new Error("thread already linked"));
      if (command === "todos_delete") return Promise.resolve();
      return Promise.reject(new Error(`unexpected ${command}`));
    });

    const { saveTaskAsTodo } = await bridge();
    await expect(
      saveTaskAsTodo({
        text: "Fix lint",
        sessionId: "session-1",
        projectId: null,
      }),
    ).rejects.toThrow("thread already linked");

    const createdId = (
      invoke.mock.calls[0]![1] as { todo: { id: string } }
    ).todo.id;
    expect(invoke).toHaveBeenCalledWith("todos_delete", { id: createdId });
  });
});
