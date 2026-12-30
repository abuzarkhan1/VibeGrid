import type { Block } from "../../sessions/model/session";
import { QUIET_MARKER } from "../../vibes/model/vibeHabits";

export const SILENT_SENTINEL = "SILENT";
export const TEAMMATE_CHECKIN_PREFIX = "teammates:checkin:";

import {isQuietWatchReply} from "./busyMessageMode";
const LONGEST_SILENT_REPLY = QUIET_MARKER.length;
const SILENT_PADDING = /[\s.!…\u200B-\u200D\uFEFF]/;

function tooLongToBeSilent(text: string): boolean {
  let visible = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (SILENT_PADDING.test(text[i]!)) continue;
    visible += 1;
    if (visible > LONGEST_SILENT_REPLY) return true;
  }
  return false;
}

export function isSilentReplyText(text: string): boolean {
  if (tooLongToBeSilent(text)) return false;
  const normalized = text.trim().replace(/[\s.!…]+$/u, "").toUpperCase();
  return (
    normalized.length === 0 ||
    isQuietWatchReply(text) ||
    normalized === SILENT_SENTINEL ||
    normalized === QUIET_MARKER
  );
}

export function isPendingSilentReplyText(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return false;
  return (
    SILENT_SENTINEL.startsWith(trimmed.toUpperCase()) ||
    isSilentReplyText(trimmed)
  );
}

export function isAutomationDispatchedBlock(block: Block): boolean {
  return (
    block.role === "user" &&
    (!!block.monoHabit ||
      block.id.startsWith("automation:") ||
      block.text.trimStart().startsWith("Automation:") ||
      block.text.trimStart().startsWith(TEAMMATE_CHECKIN_PREFIX))
  );
}

export function isCoordinatorCheckinBlock(block: Block): boolean {
  return isAutomationDispatchedBlock(block);
}

export function suppressCheckinBlocks(blocks: readonly Block[]): {
  blocks: Block[];
  checkinTurnIds: ReadonlySet<string>;
} {
  const checkinTurnIds = new Set<string>();
  const kept: Block[] = [];
  let checkinOpen = false;
  for (const block of blocks) {
    if (block.monoHabit && block.role !== "user") {
      if (block.role === "assistant") {
        const silent =
          isSilentReplyText(block.text) ||
          (block.streaming === true && isPendingSilentReplyText(block.text));
        if (silent) continue;
      }
      kept.push(block);
      continue;
    }
    if (isCoordinatorCheckinBlock(block)) {
      checkinTurnIds.add(block.id);
      checkinOpen = true;
      continue;
    }
    if (isAutomationDispatchedBlock(block)) {
      checkinOpen = false;
      continue;
    }
    if (block.role === "user") {
      checkinOpen = false;
      kept.push(block);
      continue;
    }
    if (block.role === "assistant") {
      if (isSilentReplyText(block.text)) continue;
      if (
        checkinOpen &&
        block.streaming === true &&
        isPendingSilentReplyText(block.text)
      ) {
        continue;
      }
    }
    kept.push(block);
  }
  return { blocks: kept, checkinTurnIds };
}
