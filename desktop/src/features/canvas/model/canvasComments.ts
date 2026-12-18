// Comment thread helpers for the Design Canvas: text validation, operation
// builders, optimistic cache updates and selectors. Mirrors the comment
// semantics in desktop/src-tauri/src/canvas.rs (`do_change_comments`).
//
// Coordinate convention: `thread.x` / `thread.y` are always frame-local CSS
// pixels (origin at the frame's top-left corner). When `thread.layerId` names
// an existing layer the pin is drawn relative to that layer's box instead
// (see `ui/editor/canvasPinPlacement.ts`), so pins follow layer moves; the
// stored `x`/`y` remain frame-local and are used for unanchored pins and as a
// fallback when the layer disappears.

import { findLayer } from "./canvasSelection";
import type {
  CanvasCommentAuthor,
  CanvasCommentMessage,
  CanvasCommentOperation,
  CanvasCommentThread,
  CanvasPage,
  CanvasWork,
  DesignFrame,
} from "./types";
import { CANVAS_LIMITS } from "./types";

export const COMMENT_TEXT_MAX_CHARS = 10_000;

/** Normalizes line endings and trims surrounding whitespace. */
export function normalizeCommentText(text: string): string {
  return text.replace(/\r\n?/g, "\n").trim();
}

export type CommentTextValidation =
  | { ok: true; text: string }
  | { ok: false; error: string };

/** Mirrors `validate_comment_text` in the Rust command layer. */
export function validateCommentText(text: string): CommentTextValidation {
  const trimmed = normalizeCommentText(text);
  if (!trimmed) return { ok: false, error: "Comment text must not be empty" };
  if ([...trimmed].length > COMMENT_TEXT_MAX_CHARS) {
    return {
      ok: false,
      error: `Comment text must be at most ${COMMENT_TEXT_MAX_CHARS} characters`,
    };
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(trimmed)) {
    return { ok: false, error: "Comment text must not contain control characters" };
  }
  return { ok: true, text: trimmed };
}

// ---------------------------------------------------------------------------
// Operation builders
// ---------------------------------------------------------------------------

export interface CreateCommentArgs {
  threadId: string;
  messageId: string;
  frameId: string;
  layerId?: string | null;
  x: number;
  y: number;
  text: string;
  author?: CanvasCommentAuthor;
}

export function buildCreateCommentOperation(
  args: CreateCommentArgs,
): Extract<CanvasCommentOperation, { op: "create" }> {
  return {
    op: "create",
    threadId: args.threadId,
    frameId: args.frameId,
    layerId: args.layerId ?? null,
    x: args.x,
    y: args.y,
    messageId: args.messageId,
    author: args.author ?? "user",
    text: normalizeCommentText(args.text),
  };
}

export function buildReplyCommentOperation(args: {
  threadId: string;
  messageId: string;
  text: string;
  author?: CanvasCommentAuthor;
}): Extract<CanvasCommentOperation, { op: "reply" }> {
  return {
    op: "reply",
    threadId: args.threadId,
    messageId: args.messageId,
    author: args.author ?? "user",
    text: normalizeCommentText(args.text),
  };
}

export function buildEditCommentOperation(args: {
  threadId: string;
  messageId: string;
  text: string;
}): Extract<CanvasCommentOperation, { op: "edit" }> {
  return {
    op: "edit",
    threadId: args.threadId,
    messageId: args.messageId,
    text: normalizeCommentText(args.text),
  };
}

export function buildDeleteCommentOperation(
  threadId: string,
  messageId?: string | null,
): Extract<CanvasCommentOperation, { op: "delete" }> {
  return messageId
    ? { op: "delete", threadId, messageId }
    : { op: "delete", threadId };
}

/**
 * Builds a move operation. `layerId` uses the double-option wire convention:
 * omitted keeps the current anchor, `null` detaches it, a string re-anchors.
 */
export function buildMoveCommentOperation(args: {
  threadId: string;
  x: number;
  y: number;
  layerId?: string | null;
}): Extract<CanvasCommentOperation, { op: "move" }> {
  const operation: Extract<CanvasCommentOperation, { op: "move" }> = {
    op: "move",
    threadId: args.threadId,
    x: args.x,
    y: args.y,
  };
  if (args.layerId !== undefined) operation.layerId = args.layerId;
  return operation;
}

export function buildResolveCommentOperation(
  threadId: string,
  resolved: boolean,
): Extract<CanvasCommentOperation, { op: "resolve" | "reopen" }> {
  return resolved
    ? { op: "resolve", threadId }
    : { op: "reopen", threadId };
}

export function buildMarkReadOperation(
  threadId?: string | null,
): Extract<CanvasCommentOperation, { op: "mark_read" }> {
  return threadId
    ? { op: "mark_read", threadId }
    : { op: "mark_read", threadId: null };
}

// ---------------------------------------------------------------------------
// Optimistic application
// ---------------------------------------------------------------------------

export interface CommentApplyResult {
  work: CanvasWork;
  applied: boolean;
}

function cloneWorkComments(work: CanvasWork): CanvasWork {
  return {
    ...work,
    pages: work.pages.map((page) => ({
      ...page,
      comments: page.comments.map((thread) => ({
        ...thread,
        messages: thread.messages.map((message) => ({ ...message })),
      })),
    })),
  };
}

function validCoordinate(value: number): boolean {
  return Number.isFinite(value);
}

function findThreadIndex(
  threads: readonly CanvasCommentThread[],
  threadId: string,
): number {
  return threads.findIndex((thread) => thread.id === threadId);
}

/**
 * Applies a comment operation to a cached work the same way the Rust store
 * does. Returns `applied: false` (with the original work) when validation
 * fails, so the caller can let the authoritative response win.
 */
export function applyCommentOperationOptimistic(
  work: CanvasWork,
  pageId: string,
  operation: CanvasCommentOperation,
  now = Date.now(),
): CommentApplyResult {
  const pageIndex = work.pages.findIndex((page) => page.id === pageId);
  if (pageIndex < 0) return { work, applied: false };
  const next = cloneWorkComments(work);
  const page = next.pages[pageIndex];
  const threads = page.comments;

  switch (operation.op) {
    case "create": {
      const validated = validateCommentText(operation.text);
      if (!validated.ok) return { work, applied: false };
      if (!validCoordinate(operation.x) || !validCoordinate(operation.y)) {
        return { work, applied: false };
      }
      if (threads.length >= CANVAS_LIMITS.commentThreadsPerPage) {
        return { work, applied: false };
      }
      if (threads.some((thread) => thread.id === operation.threadId)) {
        return { work, applied: false };
      }
      const frame = page.frames.find((item) => item.id === operation.frameId);
      if (!frame) return { work, applied: false };
      const layerId = operation.layerId ?? undefined;
      if (layerId && !frame.layers.nodes.some((node) => node.id === layerId)) {
        return { work, applied: false };
      }
      const message: CanvasCommentMessage = {
        id: operation.messageId,
        author: operation.author ?? "user",
        text: validated.text,
        createdAt: now,
      };
      threads.push({
        id: operation.threadId,
        frameId: operation.frameId,
        ...(layerId ? { layerId } : {}),
        x: operation.x,
        y: operation.y,
        status: "open",
        createdAt: now,
        updatedAt: now,
        messages: [message],
      });
      return { work: next, applied: true };
    }
    case "reply": {
      const validated = validateCommentText(operation.text);
      if (!validated.ok) return { work, applied: false };
      const index = findThreadIndex(threads, operation.threadId);
      if (index < 0) return { work, applied: false };
      const thread = threads[index];
      if (thread.messages.length >= CANVAS_LIMITS.commentMessagesPerThread) {
        return { work, applied: false };
      }
      if (thread.messages.some((message) => message.id === operation.messageId)) {
        return { work, applied: false };
      }
      thread.messages.push({
        id: operation.messageId,
        author: operation.author ?? "user",
        text: validated.text,
        createdAt: now,
      });
      thread.updatedAt = now;
      return { work: next, applied: true };
    }
    case "edit": {
      const validated = validateCommentText(operation.text);
      if (!validated.ok) return { work, applied: false };
      const index = findThreadIndex(threads, operation.threadId);
      if (index < 0) return { work, applied: false };
      const thread = threads[index];
      const message = thread.messages.find(
        (item) => item.id === operation.messageId,
      );
      if (!message) return { work, applied: false };
      message.text = validated.text;
      thread.updatedAt = now;
      return { work: next, applied: true };
    }
    case "delete": {
      const index = findThreadIndex(threads, operation.threadId);
      if (index < 0) return { work, applied: false };
      if (operation.messageId) {
        const thread = threads[index];
        const before = thread.messages.length;
        thread.messages = thread.messages.filter(
          (message) => message.id !== operation.messageId,
        );
        if (thread.messages.length === before) return { work, applied: false };
        if (thread.messages.length === 0) threads.splice(index, 1);
        else thread.updatedAt = now;
      } else {
        threads.splice(index, 1);
      }
      return { work: next, applied: true };
    }
    case "resolve":
    case "reopen": {
      const index = findThreadIndex(threads, operation.threadId);
      if (index < 0) return { work, applied: false };
      threads[index].status =
        operation.op === "resolve" ? "resolved" : "open";
      threads[index].updatedAt = now;
      return { work: next, applied: true };
    }
    case "move": {
      if (!validCoordinate(operation.x) || !validCoordinate(operation.y)) {
        return { work, applied: false };
      }
      const index = findThreadIndex(threads, operation.threadId);
      if (index < 0) return { work, applied: false };
      const thread = threads[index];
      if (typeof operation.layerId === "string") {
        const frame = page.frames.find((item) => item.id === thread.frameId);
        if (!frame) return { work, applied: false };
        if (!findLayer(frame.layers, operation.layerId)) {
          return { work, applied: false };
        }
      }
      thread.x = operation.x;
      thread.y = operation.y;
      if (operation.layerId !== undefined) {
        if (operation.layerId === null) delete thread.layerId;
        else thread.layerId = operation.layerId;
      }
      thread.updatedAt = now;
      return { work: next, applied: true };
    }
    case "mark_read": {
      if (operation.threadId) {
        const index = findThreadIndex(threads, operation.threadId);
        if (index < 0) return { work, applied: false };
        threads[index].readAt = now;
      } else {
        for (const thread of threads) thread.readAt = now;
      }
      return { work: next, applied: true };
    }
  }
}

// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

export function findCommentThread(
  page: CanvasPage | undefined,
  threadId: string | null | undefined,
): CanvasCommentThread | undefined {
  if (!page || !threadId) return undefined;
  return page.comments.find((thread) => thread.id === threadId);
}

export function threadsForFrame(
  page: CanvasPage | undefined,
  frameId: string,
): CanvasCommentThread[] {
  if (!page) return [];
  return page.comments.filter((thread) => thread.frameId === frameId);
}

export function threadsForLayer(
  page: CanvasPage | undefined,
  frameId: string,
  layerId: string,
): CanvasCommentThread[] {
  return threadsForFrame(page, frameId).filter(
    (thread) => thread.layerId === layerId,
  );
}

export function openCommentThreads(
  threads: readonly CanvasCommentThread[],
): CanvasCommentThread[] {
  return threads.filter((thread) => thread.status === "open");
}

export function resolvedCommentThreads(
  threads: readonly CanvasCommentThread[],
): CanvasCommentThread[] {
  return threads.filter((thread) => thread.status === "resolved");
}

/** Newest activity first; stable by id for equal timestamps. */
export function sortThreadsByRecency(
  threads: readonly CanvasCommentThread[],
): CanvasCommentThread[] {
  return [...threads].sort((a, b) => {
    if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
    return a.id.localeCompare(b.id);
  });
}

/**
 * A thread counts as unread when nobody has opened it yet and an agent has
 * written in it. User-authored threads start without `readAt` and stay quiet
 * until an agent replies.
 */
export function threadIsUnread(thread: CanvasCommentThread): boolean {
  if (thread.readAt != null) return false;
  return thread.messages.some((message) => message.author === "agent");
}

export interface CommentCounts {
  total: number;
  open: number;
  resolved: number;
  unread: number;
}

export function commentThreadCounts(
  threads: readonly CanvasCommentThread[],
): CommentCounts {
  let open = 0;
  let resolved = 0;
  let unread = 0;
  for (const thread of threads) {
    if (thread.status === "open") open += 1;
    else resolved += 1;
    if (threadIsUnread(thread)) unread += 1;
  }
  return { total: threads.length, open, resolved, unread };
}

/** Layers that still exist on the thread's frame, used to prune anchors. */
export function commentAnchorExists(
  frame: DesignFrame | undefined,
  thread: CanvasCommentThread,
): boolean {
  if (!frame) return false;
  if (!thread.layerId) return true;
  return Boolean(findLayer(frame.layers, thread.layerId));
}

/** Latest message in a thread (threads always have at least one message). */
export function lastCommentMessage(
  thread: CanvasCommentThread,
): CanvasCommentMessage | undefined {
  return thread.messages[thread.messages.length - 1];
}

// ---------------------------------------------------------------------------
// Agent prompt seeding ("Ask agent")
// ---------------------------------------------------------------------------

export interface CommentAgentPromptContext {
  workTitle?: string;
  frameTitle?: string;
  layerLabel?: string;
  /** Extra instruction appended after the quoted thread. */
  instruction?: string;
}

/**
 * Builds the composer text seeded by the "Ask agent" action on a comment
 * thread. The thread text is quoted verbatim so the agent sees the full
 * conversation without the UI having to keep extra state.
 */
export function buildCommentAgentPrompt(
  thread: CanvasCommentThread,
  context: CommentAgentPromptContext = {},
): string {
  const where: string[] = [];
  if (context.workTitle) where.push(`canvas "${context.workTitle}"`);
  if (context.frameTitle) where.push(`frame "${context.frameTitle}"`);
  if (context.layerLabel) where.push(`layer ${context.layerLabel}`);
  const header = where.length > 0 ? `Address this design comment on ${where.join(", ")}:` : "Address this design comment:";
  const lines = thread.messages.map((message) => {
    const who = message.author === "agent" ? "Agent" : "Reviewer";
    const body = message.text
      .split("\n")
      .map((line) => `> ${line}`)
      .join("\n");
    return `${who}:\n${body}`;
  });
  const instruction =
    context.instruction?.trim() ||
    "Update the design to resolve the comment, then reply on the thread.";
  return `${header}\n\n${lines.join("\n\n")}\n\n${instruction}`;
}
