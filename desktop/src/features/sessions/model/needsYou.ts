// FILE: needsYou.ts
// Purpose: The consolidated "needs you" queue: one row per thread that waits
//          on the user, ordered by what is most blocking, with an order that
//          holds still while the user is acting on it.
// Layer: Sessions model (pure)

import { isProviderFailureText } from "./plan";
import {
  sessionDisplayTitle,
  type Block,
  type HarnessId,
} from "./session";

export type NeedsYouKind = "approval" | "input" | "plan" | "failed" | "unread";

/** Smallest rank wins: an approval blocks the agent, a new reply can wait. */
export const NEEDS_YOU_RANK: Record<NeedsYouKind, number> = {
  approval: 0,
  input: 1,
  plan: 2,
  failed: 3,
  unread: 4,
};

/** The fields the queue reads; a Session is structurally assignable. */
export type NeedsYouSession = {
  id: string;
  title: string;
  harness: HarnessId;
  blocks: readonly Block[];
  pendingQuestion?: {
    requestId: number;
    title?: string;
    questions: readonly { prompt: string }[];
  };
  worktreeRemoved?: boolean;
  sidebarHidden?: boolean;
  ephemeral?: boolean;
  inboxAsk?: unknown;
  orchestrationLeadId?: string;
};

export type NeedsYouItem = {
  sessionId: string;
  kind: NeedsYouKind;
  title: string;
  detail: string;
  /** Identity of this occurrence; a dismissal hides it until it changes. */
  key: string;
  updatedAt: number;
};

export type NeedsYouOptions = {
  unseenFinishedIds?: ReadonlySet<string>;
  excludeSessionIds?: ReadonlySet<string>;
  dismissedKeys?: ReadonlySet<string>;
  updatedAtById?: ReadonlyMap<string, number>;
};

export function needsYouItems(
  sessions: readonly NeedsYouSession[],
  options: NeedsYouOptions = {},
): NeedsYouItem[] {
  const { unseenFinishedIds, excludeSessionIds, dismissedKeys, updatedAtById } =
    options;
  const items: NeedsYouItem[] = [];
  for (const session of sessions) {
    if (!belongsInQueue(session)) continue;
    if (excludeSessionIds?.has(session.id)) continue;
    const signal = queueSignal(session, unseenFinishedIds);
    if (!signal || dismissedKeys?.has(signal.key)) continue;
    items.push({
      sessionId: session.id,
      kind: signal.kind,
      title: sessionDisplayTitle(session.title, session.harness),
      detail: signal.detail,
      key: signal.key,
      updatedAt: updatedAtById?.get(session.id) ?? lastPromptAt(session.blocks),
    });
  }
  return items.sort(compareNeedsYouItems);
}

/** A row that is not the user's own conversation never asks for them. */
function belongsInQueue(session: NeedsYouSession): boolean {
  return (
    !session.sidebarHidden &&
    !session.ephemeral &&
    !session.inboxAsk &&
    !session.orchestrationLeadId
  );
}

function queueSignal(
  session: NeedsYouSession,
  unseenFinishedIds: ReadonlySet<string> | undefined,
): { kind: NeedsYouKind; detail: string; key: string } | undefined {
  if (!session.worktreeRemoved) {
    const approval = latestBlock(
      session.blocks,
      (block) => !!block.approval && !block.approval.decided,
    );
    const requestId = approval?.approval?.requestId;
    if (approval && requestId != null) {
      return {
        kind: "approval",
        detail: approval.tool?.title
          ? `Approve ${oneLine(approval.tool.title)}`
          : "Waiting for approval",
        key: `approval:${session.id}:${approval.id}:${requestId}`,
      };
    }
    const question = session.pendingQuestion;
    if (question) {
      return {
        kind: "input",
        detail:
          question.title?.trim() ||
          question.questions[0]?.prompt.trim() ||
          "Waiting for your answer",
        key: `input:${session.id}:${question.requestId}`,
      };
    }
  }
  const plan = latestBlock(
    session.blocks,
    (block) => block.plan?.status === "ready",
  );
  if (plan) {
    return {
      kind: "plan",
      detail: "Plan ready to review",
      key: `plan:${session.id}:${plan.id}`,
    };
  }
  const failure = latestUnansweredFailure(session.blocks);
  if (failure) {
    return {
      kind: "failed",
      detail: "Turn failed",
      key: `failed:${session.id}:${failure.id}`,
    };
  }
  if (unseenFinishedIds?.has(session.id)) {
    const reply = latestReply(session.blocks);
    // Key on the newest block of any role: a finished turn that produced no
    // assistant text must still produce a fresh key, or a dismissal would
    // swallow the next completion too (VibeGrid keys on the turn identity).
    const newest = session.blocks[session.blocks.length - 1];
    return {
      kind: "unread",
      detail: "New reply",
      key: `unread:${session.id}:${reply?.id ?? newest?.id ?? "turn"}`,
    };
  }
  return undefined;
}

function latestBlock(
  blocks: readonly Block[],
  match: (block: Block) => boolean,
): Block | undefined {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    if (match(blocks[index])) return blocks[index];
  }
  return undefined;
}

function latestReply(blocks: readonly Block[]): Block | undefined {
  return latestBlock(
    blocks,
    (block) =>
      block.role === "assistant" &&
      !block.tool &&
      !block.streaming &&
      !!block.text.trim(),
  );
}

/** A failure only asks for the user while it is still the turn's last word. */
function latestUnansweredFailure(
  blocks: readonly Block[],
): Block | undefined {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (block.role === "user") return undefined;
    if (block.role !== "assistant" || block.tool || !block.text.trim()) {
      continue;
    }
    return !block.streaming && isProviderFailureText(block.text)
      ? block
      : undefined;
  }
  return undefined;
}

function lastPromptAt(blocks: readonly Block[]): number {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (block.role === "user") return block.startedAt ?? block.sentAt ?? 0;
  }
  return 0;
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function compareNeedsYouItems(a: NeedsYouItem, b: NeedsYouItem): number {
  return (
    NEEDS_YOU_RANK[a.kind] - NEEDS_YOU_RANK[b.kind] ||
    b.updatedAt - a.updatedAt ||
    a.sessionId.localeCompare(b.sessionId)
  );
}

/** The rows the queue shows, in the order they last settled into. */
export type NeedsYouOrder = {
  slots: readonly string[];
  /** When each absent row lost its candidacy; drives the grace release. */
  absentAt: Readonly<Record<string, number>> | null;
};

/** Absent rows keep their slot this long before the hold releases them. */
export const NEEDS_YOU_HOLD_GRACE_MS = 5_000;

/**
 * Hold the rows still while they stay in the queue: a row that was already
 * showing keeps its place even when its activity time changes, and only a new
 * row leads. A row that briefly stops being a candidate (a transient streaming
 * state, a reload) also keeps its slot within the grace window, so it returns
 * where it was instead of at the front — the reference's hold behavior. Past
 * the grace window the need has genuinely resolved, and that is the release.
 */
export function resolveNeedsYouOrder(
  items: readonly NeedsYouItem[],
  previous: NeedsYouOrder | null,
  now: number = Date.now(),
): NeedsYouOrder {
  const fresh = items.map((item) => item.sessionId);
  if (!previous?.slots) return { slots: fresh, absentAt: null };
  const alive = new Set(fresh);
  const absentAt: Record<string, number> = { ...(previous.absentAt ?? {}) };
  const held: string[] = [];
  for (const sessionId of previous.slots) {
    if (alive.has(sessionId)) {
      delete absentAt[sessionId];
      held.push(sessionId);
      continue;
    }
    const since = absentAt[sessionId] ?? now;
    absentAt[sessionId] = since;
    if (now - since < NEEDS_YOU_HOLD_GRACE_MS) held.push(sessionId);
  }
  const heldIds = new Set(held);
  return {
    slots: [...fresh.filter((sessionId) => !heldIds.has(sessionId)), ...held],
    absentAt,
  };
}

export function orderedNeedsYouItems(
  items: readonly NeedsYouItem[],
  order: NeedsYouOrder,
): NeedsYouItem[] {
  const slot = new Map(order.slots.map((sessionId, index) => [sessionId, index]));
  return [...items].sort((a, b) => {
    const aSlot = slot.get(a.sessionId);
    const bSlot = slot.get(b.sessionId);
    if (aSlot !== undefined && bSlot !== undefined) return aSlot - bSlot;
    if (aSlot !== undefined) return -1;
    if (bSlot !== undefined) return 1;
    return compareNeedsYouItems(a, b);
  });
}

const DISMISSED_KEY = "vibegrid.needsYouDismissed";
const DISMISSED_LIMIT = 200;

export function loadNeedsYouDismissals(): Set<string> {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(DISMISSED_KEY);
  } catch {
    return new Set();
  }
  if (!raw) return new Set();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((value): value is string => typeof value === "string"));
  } catch {
    return new Set();
  }
}

export function saveNeedsYouDismissals(keys: Iterable<string>): void {
  const list = [...new Set(keys)].slice(-DISMISSED_LIMIT);
  try {
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(list));
  } catch {
    /* storage unavailable */
  }
}

export function dismissNeedsYouItem(key: string): Set<string> {
  const next = loadNeedsYouDismissals();
  next.delete(key);
  next.add(key);
  saveNeedsYouDismissals(next);
  return next;
}
