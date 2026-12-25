import type { Block } from "../../sessions/model/session";
import { isEmojiOnlyMessage } from "../../sessions/model/emojiMessage";
import { vibeReaction, vibeReactionBlocks } from "../../vibes/model/vibeReaction";
import { isSilentReplyText, suppressCheckinBlocks } from "./coordinatorCheckin.logic";
import { stepSourceFromBlock, stepWords, type StepNames } from "./stepWords";
import type {
  TeammateCard,
  TeammateDelegation,
  TeammateDelegationState,
  TeammateReaction,
  TeammateTask,
} from "./types";

export const GROUP_MS = 5 * 60 * 1000;
export const SEPARATOR_GAP_MS = 60 * 60 * 1000;
export const TEAMMATE_DELEGATION_MESSAGE_PREFIX = "teammates-delegation:";
export const TEAMMATE_REPORT_MESSAGE_PREFIX = "teammates:report:";

export type TeammateMessageRow = {
  readonly kind: "message";
  readonly key: string;
  readonly block: Block;
  readonly text: string;
  readonly at: number;
  readonly turnGroupId: string;
  readonly userSide: boolean;
  readonly reactions: readonly ReactionBadge[];
  groupStart: boolean;
  joinedBelow?: boolean;
  readonly quoteTargetId?: string | null;
};

export type TeammateThreadRow =
  | { readonly kind: "separator"; readonly key: string; readonly at: number }
  | TeammateMessageRow
  | {
      readonly kind: "handoff";
      readonly key: string;
      readonly delegation: TeammateDelegation;
      readonly direction: "sent" | "received";
      readonly at: number;
    }
  | {
      readonly kind: "card";
      readonly key: string;
      readonly card: TeammateCard;
      readonly at: number;
    }
  | {
      readonly kind: "task";
      readonly key: string;
      readonly task: TeammateTask;
      readonly at: number;
    }
  | {
      readonly kind: "approval";
      readonly key: string;
      readonly block: Block;
      readonly at: number;
    }
  | {
      readonly kind: "notice";
      readonly key: string;
      readonly block: Block;
      readonly at: number;
    }
  | {
      readonly kind: "earlier";
      readonly key: string;
      readonly groupKey: string;
      readonly rows: readonly TeammateMessageRow[];
      readonly at: number;
    };

type Placed = { row: Exclude<TeammateThreadRow, { kind: "separator" | "earlier" }>; at: number };

export function blockTime(block: Block, fallback: number): number {
  return block.sentAt ?? block.startedAt ?? fallback;
}

const localDay = (ms: number) => {
  const date = new Date(ms);
  return date.getFullYear() * 10_000 + date.getMonth() * 100 + date.getDate();
};

function joinByTime(rows: readonly Placed[], joining: readonly Placed[]): Placed[] {
  if (joining.length === 0) return [...rows];
  const out: Placed[] = [];
  let cursor = 0;
  for (const item of rows) {
    while (cursor < joining.length && joining[cursor]!.at <= item.at) {
      out.push(joining[cursor]!);
      cursor += 1;
    }
    out.push(item);
  }
  out.push(...joining.slice(cursor));
  return out;
}

export type ReactionBadge = {
  readonly emoji: string;
  readonly count: number;
  readonly mine: boolean;
  readonly fromTeammate: boolean;
};

export type SplitReply = { quote: string; body: string };

export function splitReply(text: string): SplitReply | null {
  const normalized = text.replace(/\r\n?/g, "\n");
  if (!normalized.startsWith(">")) return null;
  const lines = normalized.split("\n");
  const quoteLines: string[] = [];
  let index = 0;
  while (index < lines.length && /^ {0,3}>/.test(lines[index]!)) {
    quoteLines.push(lines[index]!.replace(/^ {0,3}> ?/, ""));
    index += 1;
  }
  while (index < lines.length && lines[index]!.trim() === "") index += 1;
  const quote = quoteLines.join("\n").trim();
  const body = lines.slice(index).join("\n").trim();
  if (!quote || !body) return null;
  return { quote, body };
}

export function quotedMessageIndex(
  words: readonly string[],
  index: number,
  quote: string,
): number {
  const needle = quote.trim();
  if (!needle) return -1;
  for (let i = index - 1; i >= 0; i -= 1) {
    const candidate = words[i]?.trim() ?? "";
    if (!candidate) continue;
    if (candidate === needle || candidate.includes(needle)) return i;
  }
  return -1;
}

export function loneEmoji(text: string): readonly string[] | null {
  if (!isEmojiOnlyMessage(text)) return null;
  const segments = [
    ...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text.trim()),
  ];
  return segments.map((part) => part.segment).filter((part) => part.trim());
}

export function buildTeammateThreadRows(input: {
  readonly blocks: readonly Block[];
  readonly sessionId: string;
  readonly teammateId: string;
  readonly tasks: readonly TeammateTask[];
  readonly delegations: readonly TeammateDelegation[];
  readonly cards: readonly TeammateCard[];
  readonly reactions: readonly TeammateReaction[];
}): TeammateThreadRow[] {
  const { blocks: visibleBlocks } = suppressCheckinBlocks(input.blocks);
  const extractedByUser = new Map<string, string[]>();
  let lastPromptBlockId: string | null = null;
  const cleanedBlocks: Block[] = [];
  for (const block of visibleBlocks) {
    if (block.role === "user") {
      if (!block.internal) lastPromptBlockId = block.id;
      cleanedBlocks.push(block);
      continue;
    }
    if (block.role === "assistant" && !block.tool && !block.internal && !block.streaming) {
      const tagEmoji = vibeReaction(block.text);
      const soloEmojis = !tagEmoji ? loneEmoji(block.text) : null;
      if ((tagEmoji || soloEmojis) && lastPromptBlockId) {
        const list = extractedByUser.get(lastPromptBlockId) ?? [];
        list.push(...(tagEmoji ? [tagEmoji] : (soloEmojis ?? [])));
        extractedByUser.set(lastPromptBlockId, list);
        continue;
      }
    }
    cleanedBlocks.push(block);
  }
  const reactedBlocks = vibeReactionBlocks(cleanedBlocks);
  const delegations = input.delegations.filter(
    (d) => d.fromSessionId === input.sessionId || d.toSessionId === input.sessionId,
  );
  const delegationMessageIds = new Set(delegations.map((d) => d.messageId));
  const tasks = input.tasks.filter((t) => t.teammateId === input.teammateId);
  const cards = input.cards.filter(
    (c) => c.sessionId === input.sessionId || c.teammateId === input.teammateId,
  );

  const placed: Placed[] = [];
  const handoffs: Placed[] = [];
  const taskPlaced: Placed[] = [];
  const cardPlaced: Placed[] = [];
  const orderedMessages: TeammateMessageRow[] = [];

  let lastAt = 0;
  let turnGroupId = "start";
  for (const block of reactedBlocks) {
    const at = blockTime(block, lastAt || Date.now());
    lastAt = at;
    if (block.role === "user") {
      turnGroupId = block.id;
      if (
        block.draft ||
        block.internal ||
        block.monoSessionCompletion ||
        block.id.startsWith(TEAMMATE_DELEGATION_MESSAGE_PREFIX) ||
        block.text.startsWith(TEAMMATE_REPORT_MESSAGE_PREFIX) ||
        delegationMessageIds.has(block.id)
      ) {
        continue;
      }
      const row: TeammateMessageRow = {
        kind: "message",
        key: `msg:${block.id}`,
        block,
        text: block.text,
        at,
        turnGroupId,
        userSide: true,
        groupStart: false,
        reactions: [],
      };
      placed.push({ at, row });
      orderedMessages.push(row);
      continue;
    }
    if (block.role === "assistant") {
      if (block.internal || block.tool || !block.text.trim() || isSilentReplyText(block.text)) {
        continue;
      }
      const row: TeammateMessageRow = {
        kind: "message",
        key: `msg:${block.id}`,
        block,
        text: block.text,
        at,
        turnGroupId,
        userSide: false,
        groupStart: false,
        reactions: [],
      };
      placed.push({ at, row });
      orderedMessages.push(row);
      continue;
    }
    if (block.approval) {
      if (!block.approval.decided) {
        placed.push({ at, row: { kind: "approval", key: `approval:${block.id}`, block, at } });
      }
      continue;
    }
    if (block.role === "system" && (block.notice || block.text.startsWith("Rule allowed:"))) {
      placed.push({ at, row: { kind: "notice", key: `notice:${block.id}`, block, at } });
    }
  }

  for (const delegation of delegations) {
    const direction = delegation.toSessionId === input.sessionId ? "received" : "sent";
    const at = delegation.createdAt || Date.now();
    handoffs.push({
      at,
      row: { kind: "handoff", key: `handoff:${delegation.delegationId}`, delegation, direction, at },
    });
  }
  for (const task of tasks) {
    const at = task.createdAt || Date.now();
    taskPlaced.push({ at, row: { kind: "task", key: `task:${task.taskId}`, task, at } });
  }
  for (const card of cards) {
    const at = card.createdAt || Date.now();
    cardPlaced.push({ at, row: { kind: "card", key: `card:${card.cardId}`, card, at } });
  }

  const all = joinByTime(joinByTime(joinByTime(placed, cardPlaced), taskPlaced), handoffs);

  const plainWords = orderedMessages.map((row) => {
    const split = row.userSide ? splitReply(row.text) : null;
    return split ? split.body : row.text;
  });
  const quoteTargetById = new Map<string, string | null>();
  orderedMessages.forEach((row, index) => {
    if (!row.userSide) return;
    const split = splitReply(row.text);
    if (!split) return;
    const target = quotedMessageIndex(plainWords, index, split.quote);
    quoteTargetById.set(row.block.id, target >= 0 ? orderedMessages[target]!.block.id : null);
  });

  const emojiOnUser = new Map<string, { emoji: string; actor: "user" | "teammate" }[]>();
  let lastUserBlockId: string | null = null;
  orderedMessages.forEach((row) => {
    if (!row.userSide) return;
    lastUserBlockId = row.block.id;
    const items: { emoji: string; actor: "user" | "teammate" }[] = [];
    if (row.block.monoReaction) items.push({ emoji: row.block.monoReaction, actor: "teammate" });
    for (const e of extractedByUser.get(lastUserBlockId) ?? []) {
      items.push({ emoji: e, actor: "teammate" });
    }
    if (items.length) emojiOnUser.set(lastUserBlockId, items);
  });

  const badgesFor = (blockId: string): ReactionBadge[] => {
    const counts = new Map<string, { count: number; mine: boolean; fromTeammate: boolean }>();
    for (const r of input.reactions) {
      if (r.sessionId !== input.sessionId || r.messageId !== blockId) continue;
      const entry = counts.get(r.emoji) ?? { count: 0, mine: false, fromTeammate: false };
      entry.count += 1;
      if (r.actor === "user") entry.mine = true;
      else entry.fromTeammate = true;
      counts.set(r.emoji, entry);
    }
    for (const item of emojiOnUser.get(blockId) ?? []) {
      const entry = counts.get(item.emoji) ?? { count: 0, mine: false, fromTeammate: false };
      if (item.actor === "user") entry.mine = true;
      else entry.fromTeammate = true;
      counts.set(item.emoji, entry);
    }
    return [...counts.entries()].map(([emoji, value]) => ({
      emoji,
      count: Math.max(1, value.count),
      mine: value.mine,
      fromTeammate: value.fromTeammate,
    }));
  };

  const rows: TeammateThreadRow[] = [];
  let previous: { row: Placed["row"]; at: number } | null = null;
  for (const item of all) {
    const separator =
      previous === null ||
      item.at - previous.at >= SEPARATOR_GAP_MS ||
      localDay(item.at) !== localDay(previous.at);
    if (separator) rows.push({ kind: "separator", key: `sep:${item.row.key}`, at: item.at });
    if (item.row.kind === "message") {
      const before = previous?.row ?? null;
      const userSide = item.row.userSide;
      const groupStart =
        separator ||
        before === null ||
        before.kind !== "message" ||
        before.userSide !== userSide ||
        item.at - (previous?.at ?? 0) >= GROUP_MS;
      const split = userSide ? splitReply(item.row.text) : null;
      rows.push({
        ...item.row,
        text: split ? split.body : item.row.text,
        groupStart,
        reactions: badgesFor(item.row.block.id),
        ...(userSide && quoteTargetById.has(item.row.block.id)
          ? { quoteTargetId: quoteTargetById.get(item.row.block.id) ?? null }
          : {}),
      });
    } else {
      rows.push(item.row);
    }
    previous = { row: item.row, at: item.at };
  }
  return rows.map((row, index): TeammateThreadRow => {
    if (row.kind !== "message") return row;
    const next = rows[index + 1];
    return { ...row, joinedBelow: next?.kind === "message" && !next.groupStart };
  });
}

export function foldEarlierReplies(
  rows: readonly TeammateThreadRow[],
  input: {
    readonly running: boolean;
    readonly expanded: ReadonlySet<string>;
  },
): TeammateThreadRow[] {
  if (input.running) return [...rows];
  const byTurn = new Map<string, TeammateMessageRow[]>();
  for (const row of rows) {
    if (row.kind !== "message" || row.userSide) continue;
    if (row.block.streaming) continue;
    const list = byTurn.get(row.turnGroupId) ?? [];
    list.push(row);
    byTurn.set(row.turnGroupId, list);
  }
  const folded = new Map<string, string>();
  for (const [turnId, replies] of byTurn) {
    if (replies.length < 2) continue;
    for (const reply of replies.slice(0, -1)) folded.set(reply.key, turnId);
  }
  if (folded.size === 0) return [...rows];
  const out: TeammateThreadRow[] = [];
  const opened = new Set<string>();
  rows.forEach((row, index) => {
    const turnId = folded.get(row.key);
    if (turnId === undefined) {
      const nextTurn = row.kind === "separator" ? folded.get(rows[index + 1]?.key ?? "") : undefined;
      if (nextTurn !== undefined && opened.has(nextTurn)) return;
      out.push(row);
      return;
    }
    if (opened.has(turnId)) return;
    opened.add(turnId);
    const inFold = (byTurn.get(turnId) ?? []).filter((reply) => folded.has(reply.key));
    out.push({
      kind: "earlier",
      key: `earlier:${turnId}`,
      groupKey: turnId,
      rows: inFold,
      at: inFold[0]?.at ?? 0,
    });
    if (input.expanded.has(turnId)) {
      inFold.forEach((reply) => {
        out.push({ ...reply });
      });
    }
  });
  return out.map((row, index) => {
    if (row.kind !== "message") return row;
    const previous = out[index - 1];
    const next = out[index + 1];
    const groupStart = row.groupStart || previous === undefined || previous.kind === "separator" || previous.kind === "earlier";
    const joinedBelow = next?.kind === "message" && !next.groupStart;
    return { ...row, groupStart, joinedBelow };
  });
}

export function newDividerKey(
  rows: readonly TeammateThreadRow[],
  readAt: number | undefined,
  hiddenKeys: ReadonlySet<string> = new Set(),
): string | null {
  if (!readAt) return null;
  const hasNewAssistant = rows.some(
    (row) => row.kind === "message" && !row.userSide && row.at > readAt,
  );
  if (!hasNewAssistant) return null;
  for (const row of rows) {
    if (row.kind === "separator" || hiddenKeys.has(row.key)) continue;
    if (row.kind === "message" && row.userSide) continue;
    const at = row.kind === "earlier" ? (row.rows[0]?.at ?? row.at) : row.at;
    if (at > readAt) return row.key;
  }
  return null;
}

export function mateTyping(input: {
  readonly running: boolean;
  readonly blocks: readonly Block[];
  readonly names?: StepNames;
}): { answering: boolean; step: string | null; toolCount: number } {
  if (!input.running) return { answering: false, step: null, toolCount: 0 };
  let lastUserIndex = -1;
  for (let i = input.blocks.length - 1; i >= 0; i -= 1) {
    if (input.blocks[i]!.role === "user") {
      lastUserIndex = i;
      break;
    }
  }
  let latestStep: string | null = null;
  let toolCount = 0;
  let lastToolIndex = -1;
  let lastReplyIndex = -1;
  for (let i = lastUserIndex + 1; i < input.blocks.length; i += 1) {
    const block = input.blocks[i]!;
    if (block.role === "tool" && block.tool) {
      toolCount += 1;
      lastToolIndex = i;
      const status = block.tool.status?.toLowerCase();
      if (status === "cancelled" || status === "failed") continue;
      const words = stepWords(stepSourceFromBlock(block), input.names);
      if (words) latestStep = words;
    }
    if (block.role === "assistant" && !block.tool && !block.internal && block.text.trim()) {
      lastReplyIndex = i;
    }
  }
  return {
    answering: lastReplyIndex <= lastToolIndex,
    step: latestStep,
    toolCount,
  };
}

export function isMessageBubbleText(block: Block): boolean {
  return (
    block.role === "assistant" &&
    !block.tool &&
    !block.internal &&
    !!block.text.trim() &&
    !isSilentReplyText(block.text)
  );
}

export function handoffStateLabel(state: TeammateDelegationState): string {
  switch (state) {
    case "awaiting-start":
      return "Needs your OK";
    case "sent":
      return "Sent";
    case "working":
      return "Working";
    case "waiting":
      return "Waiting on you";
    case "completed":
      return "Done";
    case "failed":
      return "Failed";
    case "cancelled":
      return "Stopped";
  }
}

export function isTerminalDelegation(state: TeammateDelegationState): boolean {
  return state === "completed" || state === "failed" || state === "cancelled";
}

export function formatRelativeTime(at: number, now = Date.now()): string {
  const diff = Math.max(0, now - at);
  if (diff < 45_000) return "now";
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function daySeparatorLabel(at: number, now = Date.now()): string {
  const date = new Date(at);
  const today = new Date(now);
  const yesterday = new Date(now - 86_400_000);
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (localDay(at) === localDay(today.getTime())) return `Today ${time}`;
  if (localDay(at) === localDay(yesterday.getTime())) return `Yesterday ${time}`;
  if (date.getFullYear() === today.getFullYear()) {
    return `${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${time}`;
  }
  return `${date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })} ${time}`;
}

export function formatDurationShort(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) return `${seconds}s`;
  if (minutes < 60) return `${minutes}m ${seconds}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}
