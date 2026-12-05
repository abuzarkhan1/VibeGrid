import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Todo } from "./todo";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

beforeEach(() => {
  vi.resetModules();
  invoke.mockReset();
});

async function store() {
  return import("./todoStore");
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("loading", () => {
  it("shares one request and publishes the list", async () => {
    invoke.mockResolvedValue([row()]);
    const todos = await store();
    const onChange = vi.fn();
    todos.subscribeTodos(onChange);

    await Promise.all([todos.loadTodos(), todos.loadTodos()]);

    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("todos_list");
    expect(todos.peekTodos()).toEqual([row()]);
    expect(todos.getTodosState().status).toBe("ready");
    expect(onChange).toHaveBeenCalled();
  });

  it("acknowledges the command argument name for create", async () => {
    invoke.mockResolvedValue(row());
    const todos = await store();
    await todos.createTodo({
      id: "todo-1",
      title: "Fix lint",
      notes: "On CI.",
      priority: "high",
      projectId: "/repo",
      dueDate: "2026-11-08",
    });
    expect(invoke).toHaveBeenCalledWith("todos_create", {
      todo: {
        id: "todo-1",
        title: "Fix lint",
        notes: "On CI.",
        priority: "high",
        projectId: "/repo",
        dueDate: "2026-11-08",
      },
    });
  });
});

describe("create", () => {
  it("shows the new row before the save returns", async () => {
    const pending = deferred<Todo>();
    invoke.mockReturnValue(pending.promise);
    const todos = await store();

    const creating = todos.createTodo({
      id: "todo-1",
      title: "Fix lint",
      notes: "On CI.",
      priority: "none",
      projectId: null,
      dueDate: null,
    });

    expect(todos.peekTodos()?.map((todo) => todo.id)).toEqual(["todo-1"]);
    expect(todos.peekTodos()?.[0]?.title).toBe("Fix lint");
    expect(todos.peekTodos()?.[0]?.completedAt).toBeNull();

    pending.resolve(row({ updatedAt: 9, createdAt: 2 }));
    await creating;
    expect(todos.peekTodos()).toEqual([row({ updatedAt: 9, createdAt: 2 })]);
  });

  it("drops an optimistic row when the save fails", async () => {
    const pending = deferred<Todo>();
    invoke.mockReturnValue(pending.promise);
    const todos = await store();

    const creating = todos.createTodo({
      id: "todo-1",
      title: "Fix lint",
      notes: "",
      priority: "none",
      projectId: null,
      dueDate: null,
    });
    const failure = expect(creating).rejects.toThrow("Disk full");
    pending.reject(new Error("Disk full"));
    await failure;

    expect(todos.peekTodos()).toEqual([]);
  });

  it("keeps an unsaved create when a slow first load lands without it", async () => {
    const listing = deferred<Todo[]>();
    invoke.mockImplementation((command: string) => {
      if (command === "todos_list") return listing.promise;
      return Promise.resolve(
        row({ id: "todo-1", title: "Fresh", createdAt: 2, updatedAt: 2 }),
      );
    });
    const todos = await store();

    const loading = todos.loadTodos();
    await todos.createTodo({
      id: "todo-1",
      title: "Fresh",
      notes: "",
      priority: "none",
      projectId: null,
      dueDate: null,
    });
    listing.resolve([]);
    await loading;

    expect(todos.peekTodos()?.map((todo) => todo.id)).toEqual(["todo-1"]);
  });
});

describe("update", () => {
  it("patches optimistically and settles on the saved row", async () => {
    const pending = deferred<Todo>();
    invoke.mockResolvedValueOnce([row()]).mockReturnValueOnce(pending.promise);
    const todos = await store();
    await todos.loadTodos();

    const saving = todos.updateTodo({ id: "todo-1", title: "New title" });

    expect(todos.peekTodos()?.[0]?.title).toBe("New title");
    expect(todos.peekTodos()?.[0]?.updatedAt).toBeGreaterThan(1);
    expect(invoke).toHaveBeenLastCalledWith("todos_update", {
      patch: { id: "todo-1", title: "New title", expectedThreadId: null },
    });

    const settledAt = Date.now() + 10;
    pending.resolve(row({ title: "New title", updatedAt: settledAt }));
    await saving;
    expect(todos.peekTodos()).toEqual([
      row({ title: "New title", updatedAt: settledAt }),
    ]);
  });

  it("restores the row when the save fails", async () => {
    invoke.mockResolvedValueOnce([row()]).mockRejectedValueOnce(new Error("Nope"));
    const todos = await store();
    await todos.loadTodos();

    await expect(
      todos.updateTodo({ id: "todo-1", completed: true }),
    ).rejects.toThrow("Nope");

    expect(todos.peekTodos()).toEqual([row()]);
  });

  it("does not roll back over a newer save that landed meanwhile", async () => {
    const first = deferred<Todo>();
    const second = deferred<Todo>();
    invoke
      .mockResolvedValueOnce([row()])
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const todos = await store();
    await todos.loadTodos();

    const firstSave = todos.updateTodo({ id: "todo-1", title: "First" });
    const secondSave = todos.updateTodo({ id: "todo-1", title: "Second" });
    const firstFailure = expect(firstSave).rejects.toThrow("Lost");
    first.reject(new Error("Lost"));
    await firstFailure;
    expect(todos.peekTodos()?.[0]?.title).toBe("Second");

    const settledAt = Date.now() + 20;
    second.resolve(row({ title: "Second", updatedAt: settledAt }));
    await secondSave;
    expect(todos.peekTodos()).toEqual([
      row({ title: "Second", updatedAt: settledAt }),
    ]);
  });

  it("keeps a newer local row when a stale reply arrives", async () => {
    const first = deferred<Todo>();
    const second = deferred<Todo>();
    invoke
      .mockResolvedValueOnce([row()])
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const todos = await store();
    await todos.loadTodos();

    const firstSave = todos.updateTodo({ id: "todo-1", title: "First" });
    const secondSave = todos.updateTodo({ id: "todo-1", title: "Second" });
    first.resolve(row({ title: "First", updatedAt: 5 }));
    await firstSave;
    // The second patch's optimistic timestamp is newer than the first reply.
    expect(todos.peekTodos()?.[0]?.title).toBe("Second");

    const settledAt = Date.now() + 20;
    second.resolve(row({ title: "Second", updatedAt: settledAt }));
    await secondSave;
    expect(todos.peekTodos()).toEqual([
      row({ title: "Second", updatedAt: settledAt }),
    ]);
  });
});

describe("delete", () => {
  it("hides the row optimistically and keeps it gone", async () => {
    invoke.mockResolvedValueOnce([row()]).mockResolvedValueOnce(undefined);
    const todos = await store();
    await todos.loadTodos();

    const deleting = todos.deleteTodo("todo-1");
    expect(todos.peekTodos()).toEqual([]);
    await deleting;

    expect(invoke).toHaveBeenLastCalledWith("todos_delete", { id: "todo-1" });
    expect(todos.peekTodos()).toEqual([]);
  });

  it("brings the row back when the delete fails", async () => {
    invoke.mockResolvedValueOnce([row()]).mockRejectedValueOnce(new Error("Locked"));
    const todos = await store();
    await todos.loadTodos();

    await expect(todos.deleteTodo("todo-1")).rejects.toThrow("Locked");
    expect(todos.peekTodos()).toEqual([row()]);
  });

  it("does not resurrect a deleted row from a stale reply", async () => {
    const patching = deferred<Todo>();
    invoke
      .mockResolvedValueOnce([row()])
      .mockReturnValueOnce(patching.promise)
      .mockResolvedValueOnce(undefined);
    const todos = await store();
    await todos.loadTodos();

    const saving = todos.updateTodo({ id: "todo-1", title: "Late" });
    await todos.deleteTodo("todo-1");
    patching.resolve(row({ title: "Late", updatedAt: Date.now() + 30 }));
    await saving;

    expect(todos.peekTodos()).toEqual([]);
  });
});
