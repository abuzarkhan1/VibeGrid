import { describe, expect, it } from "vitest";
import {
  BOARD_COLUMN_ORDER,
  BOARD_STUCK_HARD_MS,
  BOARD_STUCK_WARN_MS,
  attentionCards,
  boardColumns,
  deriveBoardCard,
  deriveBoardCards,
  projectBoardCards,
  todoToBoardCard,
  type BoardSessionInput,
} from "./board";
import type { Todo, TodoThreadState } from "../../todos/model/todo";

const NOW = 1_000_000_000_000;

function input(overrides: Partial<BoardSessionInput> = {}): BoardSessionInput {
  return {
    id: "s1",
    title: "Chat",
    harness: "claude",
    busy: false,
    pendingApproval: false,
    pendingInput: false,
    planReady: false,
    failed: false,
    hasUserTurn: true,
    lastActivityAt: NOW - 1_000,
    ...overrides,
  };
}

describe("deriveBoardCard columns", () => {
  it("puts a chat that never ran a turn in Draft", () => {
    const card = deriveBoardCard(input({ hasUserTurn: false }), NOW);
    expect(card.column).toBe("draft");
    expect(card.flags).toEqual([]);
  });

  it("puts a busy chat with a turn in In Progress", () => {
    const card = deriveBoardCard(input({ busy: true }), NOW);
    expect(card.column).toBe("inProgress");
    expect(card.flags).toEqual([]);
  });

  it("puts a settled chat in Done", () => {
    const card = deriveBoardCard(input(), NOW);
    expect(card.column).toBe("done");
    expect(card.flags).toEqual([]);
  });

  it("hoists a failed chat to Awaiting you", () => {
    const card = deriveBoardCard(input({ failed: true }), NOW);
    expect(card.column).toBe("awaitingYou");
    expect(card.flags).toEqual(["failed"]);
  });

  it("hoists a pending approval to Awaiting you", () => {
    const card = deriveBoardCard(input({ pendingApproval: true }), NOW);
    expect(card.column).toBe("awaitingYou");
    expect(card.flags).toEqual(["awaiting-approval"]);
  });

  it("hoists a pending question to Awaiting you", () => {
    const card = deriveBoardCard(input({ pendingInput: true }), NOW);
    expect(card.column).toBe("awaitingYou");
    expect(card.flags).toEqual(["awaiting-input"]);
  });

  it("hoists a ready plan to Awaiting you as needs-review", () => {
    const card = deriveBoardCard(input({ planReady: true }), NOW);
    expect(card.column).toBe("awaitingYou");
    expect(card.flags).toEqual(["needs-review"]);
  });
});

describe("deriveBoardCard reply preview", () => {
  it("carries the latest reply preview through to the card", () => {
    const card = deriveBoardCard(
      input({ latestReplyPreview: "All tests pass." }),
      NOW,
    );
    expect(card.latestReplyPreview).toBe("All tests pass.");
  });

  it("leaves the preview undefined when the chat has no reply", () => {
    expect(deriveBoardCard(input(), NOW).latestReplyPreview).toBeUndefined();
  });
});

describe("deriveBoardCard precedence", () => {
  it("lets failed win over a pending approval", () => {
    const card = deriveBoardCard(
      input({ failed: true, pendingApproval: true }),
      NOW,
    );
    expect(card.flags).toEqual(["failed"]);
  });

  it("lets approval win over input", () => {
    const card = deriveBoardCard(
      input({ pendingApproval: true, pendingInput: true }),
      NOW,
    );
    expect(card.flags).toEqual(["awaiting-approval"]);
  });

  it("lets a pending request win over a ready plan", () => {
    const card = deriveBoardCard(
      input({ pendingApproval: true, planReady: true }),
      NOW,
    );
    expect(card.flags).toEqual(["awaiting-approval"]);
  });

  it("stops asking once the worktree is removed", () => {
    const card = deriveBoardCard(
      input({ pendingApproval: true, worktreeRemoved: true }),
      NOW,
    );
    expect(card.column).toBe("done");
    expect(card.flags).toEqual([]);
  });

  it("keeps a removed-worktree busy chat In Progress with the warn pill", () => {
    const card = deriveBoardCard(
      input({
        busy: true,
        worktreeRemoved: true,
        lastActivityAt: NOW - BOARD_STUCK_HARD_MS,
      }),
      NOW,
    );
    expect(card.column).toBe("inProgress");
    expect(card.flags).toEqual(["stuck"]);
  });
});

describe("deriveBoardCard stuck staleness", () => {
  it("hoists a busy chat past the hard threshold to Awaiting you", () => {
    const card = deriveBoardCard(
      input({ busy: true, lastActivityAt: NOW - BOARD_STUCK_HARD_MS }),
      NOW,
    );
    expect(card.column).toBe("awaitingYou");
    expect(card.flags).toEqual(["stuck"]);
  });

  it("warns with a stuck pill while still In Progress", () => {
    const card = deriveBoardCard(
      input({ busy: true, lastActivityAt: NOW - BOARD_STUCK_WARN_MS }),
      NOW,
    );
    expect(card.column).toBe("inProgress");
    expect(card.flags).toEqual(["stuck"]);
  });

  it("does not flag a recently active busy chat", () => {
    const card = deriveBoardCard(
      input({ busy: true, lastActivityAt: NOW - 1_000 }),
      NOW,
    );
    expect(card.column).toBe("inProgress");
    expect(card.flags).toEqual([]);
  });

  it("never reads a null heartbeat as stuck", () => {
    const card = deriveBoardCard(
      input({ busy: true, lastActivityAt: null }),
      NOW,
    );
    expect(card.column).toBe("inProgress");
    expect(card.flags).toEqual([]);
  });

  it("does not flag a settled chat as stuck", () => {
    const card = deriveBoardCard(
      input({ busy: false, lastActivityAt: NOW - BOARD_STUCK_HARD_MS * 2 }),
      NOW,
    );
    expect(card.column).toBe("done");
    expect(card.flags).toEqual([]);
  });

  it("does not double-push stuck when the reason is already stuck", () => {
    const card = deriveBoardCard(
      input({ busy: true, lastActivityAt: NOW - BOARD_STUCK_HARD_MS * 2 }),
      NOW,
    );
    expect(card.flags).toEqual(["stuck"]);
  });
});

describe("boardColumns", () => {
  it("groups cards into the four columns in order", () => {
    const cards = deriveBoardCards(
      [
        input({ id: "draft", hasUserTurn: false }),
        input({ id: "busy", busy: true }),
        input({ id: "wait", pendingApproval: true }),
        input({ id: "settled" }),
      ],
      NOW,
    );
    const columns = boardColumns(cards);
    expect(columns.map((column) => column.key)).toEqual([...BOARD_COLUMN_ORDER]);
    expect(columns.map((column) => column.cards.map((card) => card.id))).toEqual([
      ["draft"],
      ["busy"],
      ["wait"],
      ["settled"],
    ]);
  });
});

function todo(overrides: Partial<Todo> = {}): Todo {
  return {
    id: "t1",
    title: "Ship the fix",
    notes: "Run the focused tests",
    priority: "none",
    projectId: "/proj",
    dueDate: null,
    threadId: null,
    delegationBaseTurnId: null,
    linkedAt: null,
    completedAt: null,
    createdAt: NOW - 2_000,
    updatedAt: NOW - 1_000,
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
    lastActivityAt: NOW - 500,
    ...overrides,
  };
}

describe("todoToBoardCard", () => {
  it("projects a standalone task into Draft with a stable task identity", () => {
    const card = todoToBoardCard(todo(), null, NOW);
    expect(card).toMatchObject({
      id: "todo:t1",
      todoId: "t1",
      title: "Ship the fix",
      harness: null,
      column: "draft",
      flags: [],
      lastActivityAt: NOW - 1_000,
      latestReplyPreview: "Run the focused tests",
    });
    expect(todoToBoardCard(todo({ title: "Renamed" }), null, NOW).id).toBe(card.id);
  });

  it("puts a completed task in Completed", () => {
    const card = todoToBoardCard(todo({ completedAt: NOW - 100 }), null, NOW);
    expect(card.column).toBe("done");
    expect(card.flags).toEqual([]);
  });

  it.each([
    ["running", thread({ busy: true }), "inProgress", []],
    ["approval", thread({ pendingApproval: true }), "awaitingYou", ["awaiting-approval"]],
    ["question", thread({ pendingInput: true }), "awaitingYou", ["awaiting-input"]],
    ["failed", thread({ failed: true }), "awaitingYou", ["failed"]],
    ["review", thread({ planReady: true }), "awaitingYou", ["needs-review"]],
  ] as const)("maps a linked %s task to its board state", (_name, state, column, flags) => {
    const card = todoToBoardCard(
      todo({ threadId: "s1", linkedAt: NOW - 60_000 }),
      state,
      NOW,
    );
    expect(card.column).toBe(column);
    expect(card.flags).toEqual(flags);
  });

  it("keeps a newly starting task in progress", () => {
    const card = todoToBoardCard(
      todo({ threadId: "s1", linkedAt: NOW - 1 }),
      null,
      NOW,
    );
    expect(card.column).toBe("inProgress");
  });
});

describe("projectBoardCards", () => {
  it("deduplicates tasks whose chat already has a visible board card", () => {
    const cards = projectBoardCards(
      [input({ id: "s1" })],
      [todo({ id: "linked", threadId: "s1", linkedAt: NOW - 60_000 })],
      new Map([["s1", thread()]]),
      NOW,
    );
    expect(cards.map((card) => card.id)).toEqual(["s1"]);
  });

  it("keeps a task card when its linked chat is not visible", () => {
    const cards = projectBoardCards(
      [],
      [todo({ id: "missing-chat", threadId: "gone", linkedAt: NOW - 60_000 })],
      new Map(),
      NOW,
    );
    expect(cards.map((card) => card.id)).toEqual(["todo:missing-chat"]);
    expect(cards[0]?.column).toBe("draft");
  });
});

describe("attentionCards", () => {
  it("keeps only Awaiting you cards, most blocking first", () => {
    const cards = deriveBoardCards(
      [
        input({ id: "stuck", busy: true, lastActivityAt: NOW - BOARD_STUCK_HARD_MS }),
        input({ id: "review", planReady: true }),
        input({ id: "approval", pendingApproval: true }),
        input({ id: "failed", failed: true }),
        input({ id: "settled" }),
      ],
      NOW,
    );
    expect(attentionCards(cards).map((card) => card.id)).toEqual([
      "failed",
      "approval",
      "review",
      "stuck",
    ]);
  });

  it("breaks ties by newest activity", () => {
    const cards = deriveBoardCards(
      [
        input({ id: "older", pendingApproval: true, lastActivityAt: NOW - 5_000 }),
        input({ id: "newer", pendingApproval: true, lastActivityAt: NOW - 1_000 }),
      ],
      NOW,
    );
    expect(attentionCards(cards).map((card) => card.id)).toEqual([
      "newer",
      "older",
    ]);
  });
});