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
  /**
   * The transcript block that published this list, so the chat leaves its card
   * to the composer strip. Absent for lists typed as Markdown or derived from
   * tool activity: those have no card to repeat.
   */
  blockId?: string;
  /**
   * Where the list came from. `tool` is the agent's own todo tool, `markdown`
   * is a checklist it typed, `activity` is derived from the tool calls it
   * made. The first two are the agent's stated plan; only `activity` is
   * inferred.
   */
  source: "tool" | "markdown" | "activity";
};

/**
 * The list the agent is working from in the current turn.
 *
 * The agent is not required to call a todo tool, and most do not. So this reads
 * the turn in three passes, strongest signal first:
 *
 * 1. A task list the agent published through its todo tool.
 * 2. A Markdown checkbox list it typed into its reply.
 * 3. The work it actually did, grouped from tool calls.
 *
 * A turn that did none of these returns null and the strip stays hidden.
 */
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

  // Derived lists key on the turn's user block, not the blocks after it: a
  // key that grew with every streamed block would remount the strip mid-turn
  // and flash it collapsed on each arrival.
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

/** Settled turns have no active step, even when an older snapshot says otherwise. */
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

/** The newest non-empty task list the agent published, or a legacy plan. */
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
