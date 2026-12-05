import {
  hasPendingApproval,
  type Session,
} from "../../sessions/model/session";
import type { TodoThreadState } from "./todo";

type ThreadSource = Pick<Session, "blocks" | "busy" | "pendingQuestion">;

/** The linked chat, reduced to what a task row needs to say. */
export function todoThreadState(
  session: ThreadSource | null | undefined,
): TodoThreadState | null {
  if (!session) return null;
  const { blocks } = session;
  let latestTurnId: string | null = null;
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index]!;
    if (block.role === "user" && !block.draft) {
      latestTurnId = block.id;
      break;
    }
  }
  const last = blocks[blocks.length - 1];
  return {
    exists: true,
    busy: session.busy === true,
    pendingApproval: hasPendingApproval(blocks),
    pendingInput: session.pendingQuestion != null,
    planReady: blocks.some((block) => block.plan?.status === "ready"),
    failed: session.busy !== true && last?.notice === "error",
    latestTurnId,
    lastActivityAt: last?.startedAt ?? last?.sentAt ?? null,
  };
}
