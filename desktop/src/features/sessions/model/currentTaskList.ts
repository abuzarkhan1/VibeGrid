import { activityTaskList } from "./activityTaskList";
import { markdownTaskList } from "./markdownTaskList";
import { legacyTaskListFromText } from "./taskList";
import {
  isUserTurnStart,
  type Block,
  type QueuedMessage,
  type TaskListItem,
} from "./session";

export type CurrentTaskList = {
  items: TaskListItem[];
  explanation?: string;
  key: string;
  blockId?: string;
  source: "tool" | "markdown" | "activity";
};

export function currentTaskList(session: {
  blocks: Block[];
  busy?: boolean;
  queuedMessages?: readonly Pick<QueuedMessage, "id" | "blockId">[];
}): CurrentTaskList | null {
  const { blocks, busy, queuedMessages } = session;
  let boundary = -1;
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (isUserTurnStart(block, queuedMessages)) {
      boundary = index;
      break;
    }
  }
  const turn = blocks.slice(boundary + 1);

  const published = publishedTaskList(turn);
  if (published) return idleTaskList(published, busy);

  const turnId = blocks[boundary]?.id ?? "turn";

  const typed = markdownTaskList(turn);
  if (typed) {
    return idleTaskList(
      { key: `markdown:${turnId}`, items: typed, source: "markdown" },
      busy,
    );
  }

  const derived = activityTaskList(turn);
  if (derived.length > 0) {
    return idleTaskList(
      {
        key: `activity:${turnId}`,
        items: derived,
        source: "activity",
      },
      busy,
    );
  }

  return null;
}

function idleTaskList(list: CurrentTaskList, busy: boolean | undefined) {
  if (
    busy !== false ||
    !list.items.some((item) => item.status === "in_progress")
  ) {
    return list;
  }
  return {
    ...list,
    items: list.items.map((item) =>
      item.status === "in_progress"
        ? { ...item, status: "pending" as const }
        : item,
    ),
  };
}

function publishedTaskList(turn: Block[]): CurrentTaskList | null {
  let legacy: CurrentTaskList | null = null;
  for (let index = turn.length - 1; index >= 0; index -= 1) {
    const block = turn[index];
    if (block.role === "tasks") {
      const taskList = block.taskList;
      if (!taskList || taskList.items.length === 0) continue;
      return {
        key: listKey(taskList.key, taskList.providerSessionId, block.id),
        blockId: block.id,
        ...(taskList.explanation ? { explanation: taskList.explanation } : {}),
        items: taskList.items,
        source: "tool",
      };
    }
    if (!legacy && block.role === "plan" && !block.orchestration) {
      const items = legacyTaskListFromText(block.text);
      if (items) {
        legacy = { key: block.id, blockId: block.id, items, source: "tool" };
      }
    }
  }
  return legacy;
}

function listKey(
  key: string | undefined,
  providerSessionId: string | undefined,
  blockId: string,
): string {
  return [key, providerSessionId].filter(Boolean).join(":") || blockId;
}
