import type { HarnessId, Session } from "../../sessions/model/session";
import { latestReplyPreview as replyPreviewFromBlocks } from "../../sessions/model/replyPreview";
import { deriveTodoStatus, type Todo, type TodoThreadState } from "../../todos/model/todo";
import { todoThreadState } from "../../todos/model/todoThreadState";

export type BoardColumnKey = "draft" | "inProgress" | "awaitingYou" | "done";

export const BOARD_COLUMN_ORDER: readonly BoardColumnKey[] = [
  "draft",
  "inProgress",
  "awaitingYou",
  "done",
];

export const BOARD_COLUMN_LABELS: Record<BoardColumnKey, string> = {
  draft: "Draft",
  inProgress: "In progress",
  awaitingYou: "Review",
  done: "Completed",
};

export type BoardAttentionFlag =
  | "failed"
  | "stuck"
  | "awaiting-approval"
  | "awaiting-input"
  | "needs-review";

export const BOARD_ATTENTION_LABELS: Record<BoardAttentionFlag, string> = {
  failed: "Failed",
  stuck: "Stuck",
  "awaiting-approval": "Awaiting approval",
  "awaiting-input": "Awaiting input",
  "needs-review": "Needs review",
};

export const BOARD_STUCK_WARN_MS = 20 * 60_000;
export const BOARD_STUCK_HARD_MS = 40 * 60_000;

export type BoardSessionInput = {
  id: string;
  title: string;
  harness: HarnessId;
  busy: boolean;
  pendingApproval: boolean;
  pendingInput: boolean;
  planReady: boolean;
  failed: boolean;
  hasUserTurn: boolean;
  lastActivityAt: number | null;
  worktreeRemoved?: boolean;
  latestReplyPreview?: string;
};

export type BoardCard = {
  id: string;
  title: string;
  harness: HarnessId | null;
  todoId?: string;
  column: BoardColumnKey;
  flags: BoardAttentionFlag[];
  lastActivityAt: number | null;
  latestReplyPreview?: string;
};

export type BoardColumn = {
  key: BoardColumnKey;
  label: string;
  cards: BoardCard[];
};

const ATTENTION_RANK: Record<BoardAttentionFlag, number> = {
  failed: 0,
  "awaiting-approval": 1,
  "awaiting-input": 2,
  "needs-review": 3,
  stuck: 4,
};

function attentionReason(
  input: BoardSessionInput,
  age: number | null,
): BoardAttentionFlag | null {
  if (input.worktreeRemoved) return null;
  if (input.failed) return "failed";
  if (input.pendingApproval) return "awaiting-approval";
  if (input.pendingInput) return "awaiting-input";
  if (input.planReady) return "needs-review";
  if (input.busy && age != null && age >= BOARD_STUCK_HARD_MS) return "stuck";
  return null;
}

export function deriveBoardCard(
  input: BoardSessionInput,
  now: number,
): BoardCard {
  const age =
    input.lastActivityAt == null ? null : now - input.lastActivityAt;
  const reason = attentionReason(input, age);
  const flags: BoardAttentionFlag[] = [];
  let column: BoardColumnKey;

  if (reason) {
    column = "awaitingYou";
    flags.push(reason);
  } else if (input.busy) {
    column = "inProgress";
    if (age != null && age >= BOARD_STUCK_WARN_MS) flags.push("stuck");
  } else if (!input.hasUserTurn) {
    column = "draft";
  } else {
    column = "done";
  }

  return {
    id: input.id,
    title: input.title,
    harness: input.harness,
    column,
    flags,
    lastActivityAt: input.lastActivityAt,
    latestReplyPreview: input.latestReplyPreview,
  };
}

export function deriveBoardCards(
  inputs: readonly BoardSessionInput[],
  now: number,
): BoardCard[] {
  return inputs.map((input) => deriveBoardCard(input, now));
}

export function todoToBoardCard(
  todo: Todo,
  thread: TodoThreadState | null,
  now: number,
): BoardCard {
  const status = deriveTodoStatus({ todo, thread, now });
  let column: BoardColumnKey;
  let flags: BoardAttentionFlag[] = [];
  switch (status.kind) {
    case "done":
      column = "done";
      break;
    case "todo":
      column = "draft";
      break;
    case "starting":
    case "running":
      column = "inProgress";
      break;
    case "needs":
      column = "awaitingYou";
      flags = [thread?.pendingApproval ? "awaiting-approval" : "awaiting-input"];
      break;
    case "stopped":
      column = "awaitingYou";
      flags = ["failed"];
      break;
    case "review":
      column = "awaitingYou";
      flags = ["needs-review"];
      break;
  }
  return {
    id: `todo:${todo.id}`,
    title: todo.title,
    harness: null,
    todoId: todo.id,
    column,
    flags,
    lastActivityAt: todo.completedAt ?? todo.updatedAt,
    latestReplyPreview: todo.notes.trim() || undefined,
  };
}

export function projectBoardCards(
  inputs: readonly BoardSessionInput[],
  todos: readonly Todo[],
  threadStates: ReadonlyMap<string, TodoThreadState | null>,
  now: number,
): BoardCard[] {
  const cards = deriveBoardCards(inputs, now);
  const visibleSessionIds = new Set(inputs.map((input) => input.id));
  for (const todo of todos) {
    if (todo.threadId && visibleSessionIds.has(todo.threadId)) continue;
    cards.push(
      todoToBoardCard(
        todo,
        todo.threadId ? threadStates.get(todo.threadId) ?? null : null,
        now,
      ),
    );
  }
  return cards;
}

export function boardColumns(cards: BoardCard[]): BoardColumn[] {
  return BOARD_COLUMN_ORDER.map((key) => ({
    key,
    label: BOARD_COLUMN_LABELS[key],
    cards: cards.filter((card) => card.column === key),
  }));
}

export function attentionCards(cards: BoardCard[]): BoardCard[] {
  return cards
    .filter((card) => card.column === "awaitingYou")
    .sort((a, b) => {
      const rankA = ATTENTION_RANK[a.flags[0]] ?? 5;
      const rankB = ATTENTION_RANK[b.flags[0]] ?? 5;
      if (rankA !== rankB) return rankA - rankB;
      const activityA = a.lastActivityAt ?? Number.NEGATIVE_INFINITY;
      const activityB = b.lastActivityAt ?? Number.NEGATIVE_INFINITY;
      if (activityA !== activityB) return activityB - activityA;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
}

export function sessionToBoardInput(session: Session): BoardSessionInput {
  const state = todoThreadState(session);
  return {
    id: session.id,
    title: session.title,
    harness: session.harness,
    busy: state?.busy ?? false,
    pendingApproval: state?.pendingApproval ?? false,
    pendingInput: state?.pendingInput ?? false,
    planReady: state?.planReady ?? false,
    failed: state?.failed ?? false,
    hasUserTurn: state?.latestTurnId != null,
    lastActivityAt: state?.lastActivityAt ?? null,
    worktreeRemoved: session.worktreeRemoved,
    latestReplyPreview: replyPreviewFromBlocks(session.blocks),
  };
}
