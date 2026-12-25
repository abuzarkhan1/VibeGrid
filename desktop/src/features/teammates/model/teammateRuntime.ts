import type { Session } from "../../sessions/model/session";
import type { MascotMood } from "../kit/mood";
import {
  TEAMMATE_REPORT_MESSAGE_PREFIX,
  blockTime,
  isMessageBubbleText,
} from "./teammateThread.logic";
import { isSilentReplyText } from "./coordinatorCheckin.logic";
import {
  latestVisibleReplyAt,
  type TeammateListEntry,
  type TeammateRuntimeSignals,
} from "./unread.logic";
import type { TeammateProfile } from "./types";

export function buildTeammateRuntimeSignals(sessions: readonly Session[]): TeammateRuntimeSignals {
  const busySessionIds = new Set<string>();
  const approvalSessionIds = new Set<string>();
  const questionSessionIds = new Set<string>();
  const sessionLastActivity = new Map<string, number>();
  const sessionPreview = new Map<string, string>();

  for (const session of sessions) {
    if (session.busy) busySessionIds.add(session.id);
    if (session.pendingQuestion) questionSessionIds.add(session.id);
    let hasApproval = false;
    for (const block of session.blocks) {
      if (block.approval && !block.approval.decided) hasApproval = true;
    }
    if (hasApproval) approvalSessionIds.add(session.id);
    const latestReply = latestVisibleReplyAt(session.blocks);
    if (latestReply) sessionLastActivity.set(session.id, latestReply);
    let preview = "";
    for (let i = session.blocks.length - 1; i >= 0; i -= 1) {
      const b = session.blocks[i]!;
      if (b.internal || b.tool || b.approval || !b.text.trim()) continue;
      if (isSilentReplyText(b.text)) continue;
      if (b.text.startsWith(TEAMMATE_REPORT_MESSAGE_PREFIX)) continue;
      if (b.text.trim() === "NOTHING_TO_REPORT") continue;
      if (b.role === "assistant") {
        preview = b.text.trim().replace(/\s+/g, " ").slice(0, 140);
        break;
      }
      if (
        b.role === "user" &&
        !b.monoHabit &&
        !b.internal &&
        !b.text.trimStart().startsWith("teammates:checkin:")
      ) {
        preview = b.text.trim().replace(/\s+/g, " ").slice(0, 140);
        break;
      }
    }
    if (preview) sessionPreview.set(session.id, preview);
  }
  return {
    busySessionIds,
    approvalSessionIds,
    questionSessionIds,
    sessionLastActivity,
    sessionPreview,
  };
}

export function teammateMood(entry: Pick<TeammateListEntry, "status" | "profile">): MascotMood {
  if (entry.status === "paused") return "paused";
  if (entry.status === "waiting") return "waiting";
  if (entry.status === "working") return "working";
  const updatedRecently = Date.now() - entry.profile.updatedAt < 60_000;
  return updatedRecently ? "done" : "idle";
}

export function sessionActivityTimestamp(session: Session | undefined, fallback: number): number {
  if (!session) return fallback;
  let max = fallback;
  for (const block of session.blocks) {
    if (block.internal || block.role === "tool") continue;
    const at = blockTime(block, 0);
    if (at > max && isMessageBubbleText(block)) max = at;
  }
  return max;
}

export function findTeammateForSession(
  profiles: readonly TeammateProfile[],
  sessionId: string | undefined,
): TeammateProfile | undefined {
  if (!sessionId) return undefined;
  return profiles.find((p) => p.sessionId === sessionId);
}
