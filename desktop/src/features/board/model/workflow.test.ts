// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Todo } from "../../todos/model/todo";
import type { Session } from "../../sessions/model/session";
import { todoThreadState } from "../../todos/model/todoThreadState";
import {
  checkLinks,
  keyOf,
  nextDate,
  parseBreakdown,
  runBlocker,
  taskUsage,
} from "./workflow";
import { projectWork, visibleWork } from "./boardProjection";
import { generateRecurring, patchItem } from "./boardStore";
import { createTodo } from "../../todos/model/todoStore";
vi.mock("../../todos/model/todoStore", () => ({ createTodo: vi.fn() }));
const chat = {
  id: "s",
  cwd: "/project",
  title: "Test",
  harness: "claude",
  blocks: [
    { id: "one", role: "user", text: "test" },
    {
      id: "two",
      role: "assistant",
      text: "done",
      turnMetrics: { inputTokens: 25, outputTokens: 10, reportedCostUsd: 1.25 },
    },
  ],
} as Session;
const todo: Todo = {
  id: "a",
  title: "Feature",
  notes: "Details",
  projectId: "/project",
  priority: "high",
  dueDate: null,
  threadId: null,
  linkedAt: null,
  createdAt: 1,
  updatedAt: 2,
  completedAt: null,
  delegationBaseTurnId: null,
};
const threads = new Map([["s", todoThreadState(chat)!]]);
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});
describe("Board workflow", () => {
  it("keeps a linked task reviewable until acceptance and retains its chat", () => {
    const rows = projectWork(
      [chat],
      [{ ...todo, threadId: "s" }],
      threads,
      {},
      [],
      1000,
      "/project",
      [],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      title: "Feature",
      sessionId: "s",
      todoId: "a",
      column: "awaitingYou",
    });
    expect(
      projectWork(
        [chat],
        [{ ...todo, threadId: "s", completedAt: 5 }],
        threads,
        {},
        [],
        1000,
        "/project",
        [],
      )[0].column,
    ).toBe("done");
  });
  it("merges Crew worker sessions into their assigned tasks", () => {
    const worker = {
      taskId: "crew1",
      workerSessionId: "s",
      state: "working",
    } as import("../../teammates/model/types").TeammateTask;
    const rows = projectWork(
      [chat],
      [todo],
      threads,
      { [keyOf("a")]: { crewTask: "crew1" } },
      [worker],
      1000,
      "*",
      [],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      sessionId: "s",
      todoId: "a",
      column: "inProgress",
    });
  });
  it("keeps an empty linked chat in planning", () => {
    const empty = { ...chat, blocks: [] };
    const rows = projectWork(
      [empty],
      [{ ...todo, threadId: "s" }],
      new Map([["s", todoThreadState(empty)!]]),
      {},
      [],
      1000,
      "*",
      [],
    );
    expect(rows[0].column).toBe("draft");
  });
  it("requires acceptance again after another turn", () => {
    expect(
      projectWork(
        [chat],
        [],
        threads,
        { s: { acceptedTurn: "one" } },
        [],
        1000,
        "*",
        [],
      )[0].column,
    ).toBe("done");
    expect(
      projectWork(
        [chat],
        [],
        threads,
        { s: { acceptedTurn: "old" } },
        [],
        1000,
        "*",
        [],
      )[0].column,
    ).toBe("awaitingYou");
  });
  it("uses planning columns only for unstarted tasks and excludes archived cards", () => {
    const items = { [keyOf("a")]: { lane: "ready" as const, archived: true } };
    const [card] = projectWork([], [todo], threads, items, [], 1000, "*", [
      "ready",
    ]);
    expect(card.column).toBe("ready");
    expect(visibleWork(card, {}, items)).toBe(false);
    expect(visibleWork(card, { kind: "archived" }, items)).toBe(true);
    expect(
      projectWork([], [todo], threads, items, [], 1000, "/elsewhere", []),
    ).toHaveLength(0);
  });
  it("rejects dependency and parent cycles", () => {
    expect(() =>
      checkLinks(
        "a",
        { depends: ["b"] },
        { "todo:b": { depends: ["c"] }, "todo:c": { depends: ["a"] } },
      ),
    ).toThrow("cycle");
    expect(() =>
      checkLinks("a", { parent: "b" }, { "todo:b": { parent: "a" } }),
    ).toThrow("cycle");
  });
  it("waits for accepted dependencies, including when one goes missing", () => {
    const depends = ["b"];
    expect(runBlocker(todo, { depends }, [], [], 2)).toMatch(/missing/);
    expect(
      runBlocker(
        todo,
        { depends },
        [{ ...todo, id: "b", completedAt: 3 }],
        [],
        2,
      ),
    ).toBeNull();
  });
  it("limits concurrency and avoids shared worktree writes", () => {
    const active = { ...chat, busy: true };
    expect(runBlocker(todo, {}, [], [active], 2)).toMatch(/checkout/);
    expect(runBlocker(todo, { isolated: true }, [], [active], 1)).toMatch(
      /limit/,
    );
    expect(runBlocker(todo, { isolated: true }, [], [active], 2)).toBeNull();
  });
  it("accounts for reported spend once and blocks a further run", () => {
    expect(taskUsage([chat], ["s", "s"])).toMatchObject({
      tokens: 35,
      cost: 1.25,
    });
    expect(
      runBlocker(todo, { previous: ["s"], budget: 1 }, [], [chat], 2),
    ).toMatch(/budget/);
  });
  it("accepts only earlier dependencies in proposed plans", () => {
    expect(
      parseBreakdown('[{"title":"A"},{"title":"B","after":[1]}]')[1].after,
    ).toEqual([1]);
    expect(() => parseBreakdown('[{"title":"A","after":[1]}]')).toThrow();
    expect(() => parseBreakdown("[]")).toThrow();
  });
  it("creates a single missed recurrence and advances the schedule", async () => {
    expect(nextDate("2024-02-28", 1)).toBe("2024-02-29");
    patchItem("todo:a", { repeat: 7, next: "2026-12-01" });
    await generateRecurring([todo], "2026-12-20");
    await generateRecurring([todo], "2026-12-20");
    expect(createTodo).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "repeat-a-2026-12-01", title: "Feature" }),
    );
  });
});
