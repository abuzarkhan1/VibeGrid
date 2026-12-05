// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Todo } from "./todo";
import {
  loadTodos,
  resetTodoStoreForTests,
  useThreadHasOpenTodo,
} from "./todoStore";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  resetTodoStoreForTests();
  invoke.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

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

function Probe({ threadId }: { threadId: string | null | undefined }) {
  const hasOpen = useThreadHasOpenTodo(threadId);
  return createElement("div", { "data-has-open": String(hasOpen) });
}

async function renderProbe(threadId: string | null | undefined, rows: Todo[]) {
  invoke.mockResolvedValue(rows);
  await act(async () => {
    await loadTodos();
  });
  act(() => root.render(createElement(Probe, { threadId })));
  return container.querySelector("[data-has-open]")?.getAttribute("data-has-open");
}

describe("useThreadHasOpenTodo", () => {
  it("does not match unlinked todos when the thread is null", async () => {
    expect(await renderProbe(null, [row()])).toBe("false");
  });

  it("does not match unlinked todos when the thread is undefined", async () => {
    expect(await renderProbe(undefined, [row()])).toBe("false");
  });

  it("reports an open todo linked to the thread", async () => {
    expect(
      await renderProbe("session-1", [row({ threadId: "session-1" })]),
    ).toBe("true");
  });

  it("ignores a completed todo on the thread", async () => {
    expect(
      await renderProbe("session-1", [
        row({ threadId: "session-1", completedAt: 5 }),
      ]),
    ).toBe("false");
  });

  it("ignores an open todo on another thread", async () => {
    expect(
      await renderProbe("session-1", [row({ threadId: "session-2" })]),
    ).toBe("false");
  });
});