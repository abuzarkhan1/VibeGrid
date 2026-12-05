import { describe, expect, it } from "vitest";
import {
  applyTodoPatch,
  buildDelegationPrompt,
  deriveTodoStatus,
  formatDueLabel,
  groupTodos,
  resolveDuePreset,
  toLocalDueDate,
  type Todo,
  type TodoThreadState,
} from "./todo";

function todo(overrides: Partial<Todo> = {}): Todo {
  return {
    id: "todo-1",
    title: "Ship the palette",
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
    latestTurnId: "turn-2",
    lastActivityAt: 100,
    ...overrides,
  };
}

describe("todo patch", () => {
  it("keeps untouched fields and stamps updatedAt", () => {
    const current = todo({ notes: "old" });
    const next = applyTodoPatch(current, { id: current.id, title: "New" }, 5);
    expect(next.title).toBe("New");
    expect(next.notes).toBe("old");
    expect(next.updatedAt).toBe(5);
  });

  it("stamps completedAt once and clears it on reopen", () => {
    const first = applyTodoPatch(todo(), { id: "todo-1", completed: true }, 10);
    expect(first.completedAt).toBe(10);
    const again = applyTodoPatch(first, { id: "todo-1", completed: true }, 20);
    expect(again.completedAt).toBe(10);
    const reopened = applyTodoPatch(again, { id: "todo-1", completed: false }, 30);
    expect(reopened.completedAt).toBeNull();
  });

  it("sets linkedAt only when the chat changes", () => {
    const linked = applyTodoPatch(
      todo(),
      { id: "todo-1", threadId: "session-1" },
      10,
    );
    expect(linked.linkedAt).toBe(10);
    const renamed = applyTodoPatch(
      linked,
      { id: "todo-1", threadId: "session-1", title: "Still mine" },
      20,
    );
    expect(renamed.linkedAt).toBe(10);
  });

  it("drops the previous turn when a new chat is linked without one", () => {
    const linked = applyTodoPatch(
      todo(),
      { id: "todo-1", threadId: "session-1", delegationBaseTurnId: "turn-1" },
      10,
    );
    const relinked = applyTodoPatch(
      linked,
      { id: "todo-1", threadId: "session-2" },
      20,
    );
    expect(relinked.delegationBaseTurnId).toBeNull();
    expect(relinked.linkedAt).toBe(20);
  });

  it("clears nullable fields explicitly", () => {
    const current = todo({
      dueDate: "2026-11-08",
      projectId: "/Users/me/vibegrid",
    });
    const cleared = applyTodoPatch(
      current,
      { id: current.id, dueDate: null, projectId: null },
      5,
    );
    expect(cleared.dueDate).toBeNull();
    expect(cleared.projectId).toBeNull();
  });
});

describe("delegation prompt", () => {
  it("is the title alone when there are no notes", () => {
    expect(buildDelegationPrompt(todo({ title: "Fix lint" }))).toBe("Fix lint");
  });

  it("appends trimmed notes under the title", () => {
    expect(
      buildDelegationPrompt(todo({ title: "Fix lint", notes: "  On CI.\n" })),
    ).toBe("Fix lint\n\nOn CI.");
  });
});

describe("due dates", () => {
  const now = new Date(2026, 10, 7, 9, 30);

  it("formats local calendar days", () => {
    expect(toLocalDueDate(now)).toBe("2026-11-07");
    expect(resolveDuePreset("today", now)).toBe("2026-11-07");
    expect(resolveDuePreset("tomorrow", now)).toBe("2026-11-08");
    // Next Monday: today is Saturday.
    expect(resolveDuePreset("nextWeek", now)).toBe("2026-11-09");
  });

  it("labels today, tomorrow and yesterday", () => {
    expect(formatDueLabel("2026-11-07", now)).toEqual({
      label: "Today",
      overdue: false,
      isToday: true,
    });
    expect(formatDueLabel("2026-11-08", now)).toEqual({
      label: "Tomorrow",
      overdue: false,
      isToday: false,
    });
    expect(formatDueLabel("2026-11-06", now)).toEqual({
      label: "Yesterday",
      overdue: true,
      isToday: false,
    });
  });

  it("labels the coming week by weekday and later days by date", () => {
    const wednesday = formatDueLabel("2026-11-11", now);
    expect(wednesday.overdue).toBe(false);
    expect(wednesday.label.toLowerCase().startsWith("wed")).toBe(true);
    const later = formatDueLabel("2026-12-02", now);
    expect(later.overdue).toBe(false);
    expect(later.label).toContain("Dec");
  });

  it("marks days before today overdue", () => {
    expect(formatDueLabel("2025-12-31", now).overdue).toBe(true);
  });
});

describe("todo status", () => {
  const now = 1_000_000;

  it("is done once completed", () => {
    const status = deriveTodoStatus({
      todo: todo({ completedAt: 5, threadId: "session-1" }),
      thread: thread(),
      now,
    });
    expect(status.kind).toBe("done");
  });

  it("is a plain todo without a chat", () => {
    const status = deriveTodoStatus({ todo: todo(), thread: null, now });
    expect(status.kind).toBe("todo");
    expect(status.chatMissing).toBe(false);
  });

  it("startles a fresh link whose chat has not arrived yet, then reports it missing", () => {
    const fresh = deriveTodoStatus({
      todo: todo({ threadId: "session-9", linkedAt: now - 5_000 }),
      thread: null,
      now,
    });
    expect(fresh.kind).toBe("starting");
    const stale = deriveTodoStatus({
      todo: todo({ threadId: "session-9", linkedAt: now - 120_000 }),
      thread: null,
      now,
    });
    expect(stale.kind).toBe("todo");
    expect(stale.chatMissing).toBe(true);
  });

  it("waits while the delegated turn has not appeared yet", () => {
    const status = deriveTodoStatus({
      todo: todo({
        threadId: "session-1",
        delegationBaseTurnId: "turn-2",
      }),
      thread: thread({ latestTurnId: "turn-2" }),
      now,
    });
    expect(status.kind).toBe("starting");
  });

  it("asks for the user on approvals and questions", () => {
    const approval = deriveTodoStatus({
      todo: todo({ threadId: "session-1" }),
      thread: thread({ pendingApproval: true }),
      now,
    });
    expect(approval.kind).toBe("needs");
    expect(approval.detail).toBe("Waiting for your approval");
    const question = deriveTodoStatus({
      todo: todo({ threadId: "session-1" }),
      thread: thread({ pendingInput: true }),
      now,
    });
    expect(question.detail).toBe("Asked you a question");
  });

  it("runs while the chat is busy", () => {
    const status = deriveTodoStatus({
      todo: todo({ threadId: "session-1" }),
      thread: thread({ busy: true }),
      now,
    });
    expect(status.kind).toBe("running");
  });

  it("stops on failure, reviews a ready plan, and reviews a finished run", () => {
    const failed = deriveTodoStatus({
      todo: todo({ threadId: "session-1" }),
      thread: thread({ failed: true }),
      now,
    });
    expect(failed.kind).toBe("stopped");
    const plan = deriveTodoStatus({
      todo: todo({ threadId: "session-1" }),
      thread: thread({ planReady: true }),
      now,
    });
    expect(plan.kind).toBe("review");
    expect(plan.detail).toBe("Plan ready");
    const finished = deriveTodoStatus({
      todo: todo({ threadId: "session-1" }),
      thread: thread(),
      now,
    });
    expect(finished.kind).toBe("review");
    expect(finished.detail).toBe("Finished");
  });
});

describe("grouping", () => {
  it("groups open todos by what they need, ordering by priority then due day", () => {
    const rows = [
      { todo: todo({ id: "a", priority: "low", createdAt: 1 }), thread: null, now: 0 },
      {
        todo: todo({ id: "b", priority: "high", dueDate: "2026-11-09", createdAt: 2 }),
        thread: null,
        now: 0,
      },
      {
        todo: todo({ id: "c", priority: "high", dueDate: "2026-11-08", createdAt: 3 }),
        thread: null,
        now: 0,
      },
      {
        todo: todo({ id: "d", threadId: "session-1", priority: "none" }),
        thread: thread({ busy: true }),
        now: 0,
      },
      {
        todo: todo({ id: "e", threadId: "session-2", completedAt: 9 }),
        thread: null,
        now: 0,
      },
    ].map(({ todo: row, thread: state, now: at }) =>
      deriveTodoRow(row, state, at),
    );
    const { sections, completed } = groupTodos(rows);
    expect(sections.map((section) => section.key)).toEqual(["running", "todo"]);
    expect(sections[1]!.rows.map((row) => row.todo.id)).toEqual(["c", "b", "a"]);
    expect(completed.map((row) => row.todo.id)).toEqual(["e"]);
  });
});

function deriveTodoRow(
  row: Todo,
  state: TodoThreadState | null,
  now: number,
) {
  return { todo: row, status: deriveTodoStatus({ todo: row, thread: state, now }), thread: state };
}
