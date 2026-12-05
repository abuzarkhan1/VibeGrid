import { describe, expect, it } from "vitest";
import { currentTaskList } from "./currentTaskList";
import type { Block, TaskListItem, TaskListMeta } from "./session";

function user(id: string, overrides: Partial<Block> = {}): Block {
  return { id, role: "user", text: "go", ...overrides };
}

function taskBlock(id: string, taskList: TaskListMeta): Block {
  return { id, role: "tasks", text: "", taskList };
}

function planBlock(id: string, text: string, orchestration = false): Block {
  return {
    id,
    role: "plan",
    text,
    ...(orchestration
      ? {
          orchestration: {
            status: "ready",
          } as NonNullable<Block["orchestration"]>,
        }
      : {}),
  };
}

const done: TaskListItem = {
  id: "t1",
  text: "Read the file",
  status: "completed",
};
const running: TaskListItem = {
  id: "t2",
  text: "Edit the file",
  status: "in_progress",
};

function fromBlocks(
  blocks: Block[],
  options: Omit<Parameters<typeof currentTaskList>[0], "blocks"> = {},
) {
  return currentTaskList({ blocks, ...options });
}

describe("currentTaskList", () => {
  it("returns null for an empty session", () => {
    expect(fromBlocks([])).toBeNull();
  });

  it("ignores a task list from an earlier turn", () => {
    expect(
      fromBlocks([user("u1"), taskBlock("k1", { items: [done] }), user("u2")]),
    ).toBeNull();
  });

  it("returns the task list emitted after the latest user message", () => {
    expect(
      fromBlocks([
        user("u1"),
        taskBlock("k1", {
          key: "todo-1",
          explanation: "Working through it",
          items: [done, running],
        }),
      ]),
    ).toEqual({
      key: "todo-1",
      blockId: "k1",
      explanation: "Working through it",
      items: [done, running],
      source: "tool",
    });
  });

  it("shows a stale structured in-progress item as pending while idle", () => {
    const text = "[x] Read the file\n[~] Edit the file";
    const published = {
      ...taskBlock("k1", {
        key: "todo-1",
        explanation: "Working through it",
        items: [done, running],
      }),
      text,
    };

    expect(fromBlocks([user("u1"), published], { busy: false })).toEqual({
      key: "todo-1",
      blockId: "k1",
      explanation: "Working through it",
      items: [done, { ...running, status: "pending" }],
      source: "tool",
    });
    expect(published.text).toBe(text);
    expect(published.taskList.items).toEqual([done, running]);
  });

  it("shows Markdown and legacy in-progress items as pending while idle", () => {
    const markdown = "- [x] Read it\n- [~] Edit it";
    const legacy = "[x] Read it\n[~] Edit it";
    expect(
      fromBlocks([user("u1"), assistant("a1", markdown)], { busy: false }),
    ).toEqual({
      key: "markdown:u1",
      items: [
        { text: "Read it", status: "completed" },
        { text: "Edit it", status: "pending" },
      ],
      source: "markdown",
    });
    expect(
      fromBlocks([user("u1"), planBlock("p1", legacy)], { busy: false }),
    ).toEqual({
      key: "p1",
      blockId: "p1",
      items: [
        { text: "Read it", status: "completed" },
        { text: "Edit it", status: "pending" },
      ],
      source: "tool",
    });
  });

  it("keeps the later of two task lists in one turn", () => {
    expect(
      fromBlocks([
        user("u1"),
        taskBlock("k1", { key: "todo-1", items: [done] }),
        taskBlock("k2", { key: "todo-2", items: [running] }),
      ]),
    ).toEqual({
      key: "todo-2",
      blockId: "k2",
      items: [running],
      source: "tool",
    });
  });

  it("does not let a draft user block reset the turn boundary", () => {
    expect(
      fromBlocks([
        user("u1"),
        taskBlock("k1", { key: "todo-1", items: [running] }),
        user("draft", { draft: true }),
      ]),
    ).toEqual({
      key: "todo-1",
      blockId: "k1",
      items: [running],
      source: "tool",
    });
  });

  it("keeps the active list across a sentAt-only steer", () => {
    expect(
      fromBlocks(
        [
          user("u1", { startedAt: 1 }),
          taskBlock("k1", { key: "todo-1", items: [running] }),
          user("steer", { sentAt: 2 }),
        ],
        { busy: true },
      ),
    ).toEqual({
      key: "todo-1",
      blockId: "k1",
      items: [running],
      source: "tool",
    });
  });

  it("does not let an internal user prompt reset the turn boundary", () => {
    expect(
      fromBlocks([
        user("u1", { startedAt: 1 }),
        taskBlock("k1", { key: "todo-1", items: [running] }),
        user("internal", { startedAt: 2, internal: true }),
      ]),
    ).toEqual({
      key: "todo-1",
      blockId: "k1",
      items: [running],
      source: "tool",
    });
  });

  it("ignores a queued block id until that message starts a new turn", () => {
    const blocks = [
      user("u1", { startedAt: 1 }),
      taskBlock("k1", { key: "todo-1", items: [running] }),
      user("queued", { startedAt: 2 }),
    ];
    const queuedMessages = [{ id: "queue-1", blockId: "queued" }];

    expect(fromBlocks(blocks, { queuedMessages })).toEqual({
      key: "todo-1",
      blockId: "k1",
      items: [running],
      source: "tool",
    });
    expect(fromBlocks(blocks)).toBeNull();
  });

  it("recovers legacy task lists from a plan block", () => {
    expect(
      fromBlocks([
        user("u1"),
        planBlock("p1", "[x] Read it\n[~] Edit it\n[ ] Test it"),
      ]),
    ).toEqual({
      key: "p1",
      blockId: "p1",
      items: [
        { text: "Read it", status: "completed" },
        { text: "Edit it", status: "in_progress" },
        { text: "Test it", status: "pending" },
      ],
      source: "tool",
    });
  });

  it("does not treat plan prose as a task list", () => {
    expect(
      fromBlocks([user("u1"), planBlock("p1", "I will read the file first.")]),
    ).toBeNull();
  });

  it("skips a task block with no items", () => {
    expect(fromBlocks([user("u1"), taskBlock("k1", { items: [] })])).toBeNull();
  });

  it("takes a real task block that follows an empty one", () => {
    expect(
      fromBlocks([
        user("u1"),
        taskBlock("k1", { items: [] }),
        taskBlock("k2", { items: [running] }),
      ]),
    ).toEqual({ key: "k2", blockId: "k2", items: [running], source: "tool" });
  });

  it("does not recover an orchestration plan as a legacy task list", () => {
    expect(
      fromBlocks([
        user("u1"),
        planBlock("p1", "[x] Worker one\n[ ] Worker two", true),
      ]),
    ).toBeNull();
  });
});

function assistant(id: string, text: string): Block {
  return { id, role: "assistant", text };
}

function tool(id: string, overrides: Partial<Block> = {}): Block {
  return { id, role: "tool", text: "Read the file", ...overrides };
}

describe("currentTaskList without a todo tool", () => {
  it("reads a Markdown checkbox list the agent typed", () => {
    const list = fromBlocks([
      user("u1"),
      assistant("a1", "Here is the plan:\n- [x] Read it\n- [ ] Edit it"),
    ]);
    expect(list?.source).toBe("markdown");
    expect(list?.items).toEqual([
      { text: "Read it", status: "completed" },
      { text: "Edit it", status: "pending" },
    ]);
  });

  it("does not infer a strip from a single stray checkbox or tool call", () => {
    const list = fromBlocks([
      user("u1"),
      assistant("a1", "One thing left:\n- [ ] Edit it"),
      tool("t1", { tool: { kind: "read", status: "completed" } }),
    ]);
    expect(list).toBeNull();
  });

  it("derives a trail from tool calls when the agent wrote no list", () => {
    const list = fromBlocks([
      user("u1"),
      tool("t1", { tool: { kind: "read", status: "completed" } }),
      tool("t2", { tool: { kind: "edit", status: "completed" } }),
      tool("t3", { tool: { kind: "execute", status: "in_progress" } }),
    ]);
    expect(list?.source).toBe("activity");
    expect(list?.items.length).toBeGreaterThan(0);
    expect(list?.items.some((item) => item.status === "in_progress")).toBe(
      true,
    );
  });

  it("keeps multi-tool activity in one phase", () => {
    const list = fromBlocks([
      user("u1"),
      tool("t1", { tool: { kind: "read", status: "completed" } }),
      tool("t2", { tool: { kind: "edit", status: "completed" } }),
    ]);
    expect(list?.source).toBe("activity");
    expect(list?.items).toHaveLength(1);
  });

  it("keeps activity that spans multiple narrated phases", () => {
    const list = fromBlocks([
      user("u1"),
      assistant("a1", "First I will inspect the file."),
      tool("t1", { tool: { kind: "read", status: "completed" } }),
      assistant("a2", "Next I will edit it."),
      tool("t2", { tool: { kind: "edit", status: "in_progress" } }),
    ]);
    expect(list?.source).toBe("activity");
    expect(list?.items).toHaveLength(2);
    expect(list?.items[1]?.status).toBe("in_progress");
  });

  it("marks a rejected-only group as cancelled", () => {
    const list = fromBlocks([
      user("u1"),
      tool("t1", { tool: { kind: "edit", status: "failed" } }),
      tool("t2", { tool: { kind: "read", status: "completed" } }),
    ]);
    expect(list?.items[0]?.status).toBe("cancelled");
  });

  it("prefers the published tool list over everything else", () => {
    const list = fromBlocks([
      user("u1"),
      assistant("a1", "- [ ] Typed one\n- [ ] Typed two"),
      taskBlock("k1", { key: "todo-1", items: [done] }),
    ]);
    expect(list?.source).toBe("tool");
    expect(list?.items).toEqual([done]);
  });

  it("prefers a typed list over the activity trail", () => {
    const list = fromBlocks([
      user("u1"),
      assistant("a1", "- [x] Read it\n- [ ] Edit it"),
      tool("t1", { tool: { kind: "read", status: "completed" } }),
    ]);
    expect(list?.source).toBe("markdown");
  });

  it("returns null when the turn did nothing at all", () => {
    expect(fromBlocks([user("u1"), assistant("a1", "Sure, done.")])).toBeNull();
  });

  it("ignores a checklist inside a fenced code block", () => {
    const list = fromBlocks([
      user("u1"),
      assistant(
        "a1",
        "The repo TODO says:\n```markdown\n- [x] Read it\n- [ ] Edit it\n```\nDone.",
      ),
    ]);
    expect(list).toBeNull();
  });

  it("ignores a checklist quoted from somewhere else", () => {
    const list = fromBlocks([
      user("u1"),
      assistant("a1", "> - [x] Read it\n> - [ ] Edit it"),
    ]);
    expect(list).toBeNull();
  });

  it("marks a phase with any failed call as cancelled, not completed", () => {
    const list = fromBlocks([
      user("u1"),
      tool("t1", { tool: { kind: "read", status: "completed" } }),
      tool("t2", { tool: { kind: "execute", status: "failed" } }),
    ]);
    expect(list?.source).toBe("activity");
    expect(list?.items).toHaveLength(1);
    expect(list?.items[0]?.status).toBe("cancelled");
  });

  it("names the task block the composer strip is showing", () => {
    const list = fromBlocks([
      user("u1"),
      taskBlock("k1", { key: "todo-1", items: [done] }),
    ]);
    expect(list?.blockId).toBe("k1");
  });

  it("names the newer of two task blocks", () => {
    const list = fromBlocks([
      user("u1"),
      taskBlock("k1", { key: "todo-1", items: [done] }),
      taskBlock("k2", { key: "todo-2", items: [running] }),
    ]);
    expect(list?.blockId).toBe("k2");
  });

  it("names the plan block a legacy checklist came from", () => {
    const list = fromBlocks([
      user("u1"),
      planBlock("p1", "[x] Read it\n[ ] Edit it"),
    ]);
    expect(list?.blockId).toBe("p1");
  });

  it("names no block for a typed checklist or an activity trail", () => {
    const typed = fromBlocks([
      user("u1"),
      assistant("a1", "- [x] Read it\n- [ ] Edit it"),
    ]);
    expect(typed?.source).toBe("markdown");
    expect(typed?.blockId).toBeUndefined();
    const derived = fromBlocks([
      user("u1"),
      tool("t1", { tool: { kind: "read", status: "completed" } }),
      tool("t2", { tool: { kind: "edit", status: "completed" } }),
    ]);
    expect(derived?.source).toBe("activity");
    expect(derived?.blockId).toBeUndefined();
  });

  it("keeps the derived list key stable while the turn streams", () => {
    const turn = [user("u1"), assistant("a1", "- [x] Read it\n- [ ] Edit it")];
    const before = fromBlocks(turn);
    const after = fromBlocks([
      ...turn,
      tool("t1", { tool: { kind: "read", status: "completed" } }),
      assistant("a2", "Halfway there."),
    ]);
    expect(before?.key).toBeTruthy();
    expect(after?.key).toBe(before?.key);
  });
});
