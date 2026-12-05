// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  applyTodoPatch,
  resolveDuePreset,
  type Todo,
  type TodoThreadState,
} from "../model/todo";
import { resetTodoStoreForTests } from "../model/todoStore";
import { TasksView } from "./TasksView";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    isMaximized: async () => false,
    onResized: async () => () => {},
  }),
}));

let container: HTMLDivElement;
let root: Root;
let rows: Todo[];
let failUpdateOnce = false;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  resetTodoStoreForTests();
  failUpdateOnce = false;
  rows = [];
  invoke.mockReset();
  invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
    if (command === "todos_list") return rows.map((row) => ({ ...row }));
    if (command === "todos_create") {
      const draft = args!.todo as Omit<
        Todo,
        | "threadId"
        | "delegationBaseTurnId"
        | "linkedAt"
        | "completedAt"
        | "createdAt"
        | "updatedAt"
      >;
      const created: Todo = {
        ...draft,
        threadId: null,
        delegationBaseTurnId: null,
        linkedAt: null,
        completedAt: null,
        createdAt: 2,
        updatedAt: 2,
      };
      rows.push(created);
      return { ...created };
    }
    if (command === "todos_update") {
      if (failUpdateOnce) {
        failUpdateOnce = false;
        throw new Error("Save failed");
      }
      const patch = args!.patch as Parameters<typeof applyTodoPatch>[1];
      const current = rows.find((row) => row.id === patch.id);
      if (!current) throw new Error("Missing task");
      const next = applyTodoPatch(current, patch, current.updatedAt + 1);
      rows = rows.map((row) => (row.id === next.id ? next : row));
      return { ...next };
    }
    if (command === "todos_delete") {
      rows = rows.filter((row) => row.id !== args!.id);
      return undefined;
    }
    throw new Error(`Unexpected command: ${command}`);
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function todo(overrides: Partial<Todo> = {}): Todo {
  return {
    id: "todo-1",
    title: "Ship it",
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

function thread(overrides: Partial<TodoThreadState> = {}): TodoThreadState {
  return {
    exists: true,
    busy: false,
    pendingApproval: false,
    pendingInput: false,
    planReady: false,
    failed: false,
    latestTurnId: "turn-1",
    lastActivityAt: null,
    ...overrides,
  };
}

type RenderProps = Parameters<typeof TasksView>[0];

async function render(overrides: Partial<RenderProps> = {}) {
  const props = {
    cwd: "/repo",
    onClose: vi.fn(),
    onOpenSession: vi.fn(),
    onDelegate: vi.fn(async () => undefined),
    threadStates: new Map<string, TodoThreadState>(),
    recentSessions: [],
    ...overrides,
  } as RenderProps;
  await act(async () => root.render(createElement(TasksView, props)));
  await act(async () => {});
  return props;
}

function byLabel(label: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(`[aria-label="${label}"]`);
}

function buttonByText(text: string): HTMLButtonElement | null {
  return (
    [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === text,
    ) ?? null
  );
}

function typeInto(
  field: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  const prototype =
    field instanceof HTMLInputElement
      ? HTMLInputElement.prototype
      : HTMLTextAreaElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

function choose(select: HTMLSelectElement, value: string) {
  Object.getOwnPropertyDescriptor(
    HTMLSelectElement.prototype,
    "value",
  )!.set!.call(select, value);
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

function updateCalls() {
  return invoke.mock.calls.filter(([command]) => command === "todos_update");
}

function lastUpdate() {
  const calls = updateCalls();
  return calls[calls.length - 1];
}

it("groups open tasks by what they need and keeps completed ones folded", async () => {
  rows = [
    todo({
      id: "todo-run",
      title: "Wire the queue",
      threadId: "session-1",
      linkedAt: 1,
    }),
    todo({ id: "todo-open", title: "Ship it", priority: "high" }),
    todo({ id: "todo-done", title: "Old task", completedAt: 9 }),
  ];
  await render({
    threadStates: new Map([["session-1", thread({ busy: true })]]),
  });

  expect(container.textContent).toContain("Running");
  expect(container.textContent).toContain("Wire the queue");
  expect(container.textContent).toContain("To do");
  expect(container.textContent).toContain("Ship it");
  expect(container.textContent).not.toContain("Old task");
  expect(byLabel("Completed tasks")?.textContent).toContain("1");

  await act(async () => byLabel("Completed tasks")!.click());
  expect(container.textContent).toContain("Old task");
});

it("adds a task from the quick add field", async () => {
  await render();
  await act(async () =>
    typeInto(byLabel("New task") as HTMLInputElement, "Write docs"),
  );
  await act(async () => byLabel("Add task")!.click());

  const created = invoke.mock.calls.find(([command]) => command === "todos_create");
  expect(created?.[1]).toEqual({
    todo: {
      id: expect.stringMatching(/^[A-Za-z0-9_-]+$/),
      title: "Write docs",
      notes: "",
      priority: "none",
      projectId: "/repo",
      dueDate: null,
    },
  });
  expect(container.textContent).toContain("Write docs");
});

it("completes a task and reopens it from the completed list", async () => {
  rows = [todo({ id: "todo-1", title: "Ship it" })];
  await render();

  await act(async () => byLabel("Complete Ship it")!.click());
  expect(lastUpdate()?.[1]).toEqual({
    patch: { id: "todo-1", completed: true, expectedThreadId: null },
  });
  expect(container.textContent).not.toContain("Ship it");

  await act(async () => byLabel("Completed tasks")!.click());
  await act(async () => byLabel("Reopen Ship it")!.click());
  expect(lastUpdate()?.[1]).toEqual({
    patch: { id: "todo-1", completed: false, expectedThreadId: null },
  });
  expect(container.textContent).toContain("Ship it");
});

it("edits the title, priority and due day", async () => {
  rows = [todo({ id: "todo-1", title: "Ship it" })];
  await render();

  await act(async () => buttonByText("Ship it")!.click());
  await act(async () =>
    typeInto(byLabel("Task title") as HTMLInputElement, "Ship faster"),
  );
  await act(async () =>
    choose(byLabel("Priority") as HTMLSelectElement, "high"),
  );
  await act(async () => byLabel("Due tomorrow")!.click());
  await act(async () => byLabel("Save task")!.click());

  const tomorrow = resolveDuePreset("tomorrow", new Date());
  expect(lastUpdate()?.[1]).toEqual({
    patch: {
      id: "todo-1",
      title: "Ship faster",
      notes: "",
      priority: "high",
      dueDate: tomorrow,
      expectedThreadId: null,
    },
  });
  expect(container.textContent).toContain("Ship faster");
  expect(container.textContent).toContain("High");
});

it("deletes a task", async () => {
  rows = [todo({ id: "todo-1", title: "Ship it" })];
  await render();

  await act(async () => byLabel("Delete Ship it")!.click());

  expect(invoke).toHaveBeenCalledWith("todos_delete", { id: "todo-1" });
  expect(container.textContent).not.toContain("Ship it");
});

it("opens the chat a task is linked to", async () => {
  rows = [todo({ id: "todo-1", title: "Ship it", threadId: "session-1" })];
  const props = await render({
    threadStates: new Map([["session-1", thread()]]),
  });

  await act(async () => byLabel("Open chat for Ship it")!.click());
  expect(props.onOpenSession).toHaveBeenCalledWith("session-1");
});

it("starts a new chat for an unlinked task", async () => {
  const row = todo({ id: "todo-1", title: "Ship it" });
  rows = [row];
  const props = await render();

  await act(async () => byLabel("Start a chat for Ship it")!.click());
  expect(props.onDelegate).toHaveBeenCalledWith(row, { kind: "new" });
});

it("hands a task to an existing chat", async () => {
  const row = todo({ id: "todo-1", title: "Ship it" });
  rows = [row];
  const props = await render({
    recentSessions: [{ id: "session-9", title: "Fix login" }],
  });

  await act(async () => byLabel("Choose a chat for Ship it")!.click());
  await act(async () => buttonByText("Fix login")!.click());

  expect(props.onDelegate).toHaveBeenCalledWith(row, {
    kind: "existing",
    sessionId: "session-9",
  });
});

it("marks a linked chat that no longer exists", async () => {
  rows = [
    todo({
      id: "todo-1",
      title: "Ship it",
      threadId: "session-gone",
      linkedAt: 1,
    }),
  ];
  await render();

  expect(container.textContent).toContain("Chat missing");
});

it("keeps the task and reports a failed save", async () => {
  rows = [todo({ id: "todo-1", title: "Ship it" })];
  await render();
  failUpdateOnce = true;

  await act(async () => byLabel("Complete Ship it")!.click());

  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    "Save failed",
  );
  expect(container.textContent).toContain("Ship it");
});
