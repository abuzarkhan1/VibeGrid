import type { Session, Block } from "../../sessions/model/session";
import {
  buildQuestionReply,
  type UserQuestionReply,
} from "../../sessions/model/userQuestion";
import type { IslandRow } from "./islandActivity";

export type IslandAction = {
  row: IslandRow;
  kind: "open" | "approve" | "answer" | "send" | "stop";
  token?: string;
  decision?: "allow" | "deny";
  option?: string;
  text?: string;
};

export function inlineApproval(block: Block) {
  const command = block.tool?.detail;
  if (
    block.tool?.kind === "execute" &&
    command &&
    /^(?:npm (?:run )?(?:test|lint|typecheck|build)|git status|git diff --stat|pwd)$/.test(
      command,
    )
  )
    return command;
  const path = block.tool?.preview?.path;
  if (
    block.tool?.kind === "read" &&
    block.tool.preview?.kind === "read" &&
    path &&
    path.length <= 100 &&
    !/[\r\n]/.test(path)
  )
    return "Read " + path;
  return undefined;
}

export function routeIslandAction(
  action: IslandAction,
  sessions: readonly Session[],
  actions: {
    openChat?: (id: string) => void;
    openTeammatesView: (id: string, task?: string) => void;
    onApproval: (
      id: string,
      request: number,
      decision: "allow" | "deny",
    ) => void;
    onQuestionReply: (
      id: string,
      request: number,
      reply: UserQuestionReply,
    ) => void;
  },
) {
  const { row, kind } = action;
  if (kind === "open" && row.teammateId) {
    actions.openTeammatesView(row.teammateId, row.taskId);
    return;
  }
  const session = sessions.find((s) => s.id === row.sessionId);
  if (!session || session.worktreeRemoved) return;
  if (kind === "open") {
    actions.openChat?.(session.id);
    return;
  }
  if (row.requestId == null) return;
  if (
    kind === "approve" &&
    row.mode === "approval" &&
    row.quick &&
    (action.decision === "allow" || action.decision === "deny")
  ) {
    const block = session.blocks.find((b) => b.id === row.blockId);
    if (
      block?.approval &&
      !block.approval.decided &&
      block.approval.requestId === row.requestId &&
      row.summary &&
      inlineApproval(block) === row.summary
    )
      actions.onApproval(session.id, row.requestId, action.decision);
    return;
  }
  const pending = session.pendingQuestion;
  if (
    kind !== "answer" ||
    row.mode !== "question" ||
    pending?.requestId !== row.requestId ||
    pending.questions.length !== 1
  )
    return;
  const q = pending.questions[0];
  if (q.multiSelect || q.prompt !== row.summary || q.id !== row.questionId)
    return;
  let reply: UserQuestionReply;
  if (
    action.option &&
    row.options?.some(
      (o) =>
        o.id === action.option &&
        q.options.some((a) => a.id === o.id && a.label === o.label),
    )
  ) {
    reply = buildQuestionReply([q], { [q.id]: [action.option] });
  } else if (row.freeText && q.allowCustom && action.text?.trim()) {
    reply = buildQuestionReply([q], {}, { [q.id]: action.text.trim() });
  } else return;
  if (reply.kind === "answered")
    actions.onQuestionReply(session.id, row.requestId, reply);
}
