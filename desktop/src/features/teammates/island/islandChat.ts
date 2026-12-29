import { sessionNeedsInput, type Session } from "../../sessions/model/session";
import type { IslandAction } from "./islandActions";
import type { TeammateTurnBridge } from "../model/teammateTurnBridge";

export type ChatLine = {
  id: string;
  role: "user" | "assistant" | "tool" | "plan";
  text: string;
  status?: string;
  detail?: string;
};

export function turnKey(s: Session) {
  for (let i = s.blocks.length - 1; i >= 0; i--) {
    const b = s.blocks[i];
    if (b.role === "user" && !b.draft) return b.id;
  }
  return s.id;
}

export function recentChat(s: Session) {
  const lines: ChatLine[] = [];
  for (let i = s.blocks.length - 1; i >= 0 && lines.length < 24; i--) {
    const b = s.blocks[i];
    if (b.draft || (b.approval && !b.approval.decided)) continue;
    if (b.role === "tool") {
      lines.push({
        id: b.id,
        role: b.role,
        text: b.tool?.title || b.tool?.kind || "Tool",
        detail: (b.tool?.detail || b.text).slice(0, 600),
        status: b.tool?.status,
      });
    } else if (
      (b.role === "user" || b.role === "assistant" || b.role === "plan") &&
      b.text.trim()
    ) {
      lines.push({
        id: b.id,
        role: b.role,
        text: b.text.length > 1800 ? "…" + b.text.slice(-1800) : b.text,
      });
    }
  }
  return {
    lines: lines.reverse(),
    busy: !!s.busy,
    queued: s.queuedMessages?.length || 0,
  };
}

export async function controlChat(
  action: IslandAction,
  sessions: readonly Session[],
  bridge: Pick<TeammateTurnBridge, "submit" | "stop">,
) {
  const { row, kind } = action;
  const s = sessions.find((s) => s.id === row.sessionId);
  if (
    !s ||
    s.worktreeRemoved ||
    row.taskId ||
    !row.chat ||
    row.turn !== turnKey(s) ||
    row.chat.busy !== !!s.busy
  )
    return false;
  if (kind === "stop" && s.busy) {
    bridge.stop(s.id);
    return true;
  }
  const text = action.text?.trim();
  if (kind !== "send" || !text || text.length > 8000 || sessionNeedsInput(s))
    return false;
  return (await bridge.submit(s.id, text, [])) === true;
}
