// The pure rules behind composer predictions: which settled turn may request one,
// when the ghost text may show, what a result means for the turn, when a request
// is retried, and which key accepts it. Also the in-memory store that keeps one
// entry per key.

import type { HarnessId } from "./session";
import { COMPOSER_PREDICTION_CONTEXT_BUDGET } from "./composerPredictionPrompt";
import {
  fastTextModelRequest,
  type TextModelRequest,
} from "./textModelRequest";

/** The key a prediction lives under: session, harness, model, account and settled turn. */
export interface ComposerPredictionTarget {
  readonly key: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly conversation: string;
}

/**
 * `pending` while a request runs; `ready` once a suggestion arrived (the composer hides it
 * while not empty and settles it on typing, Escape, or acceptance); `unavailable` after a
 * request got no answer, retried on {@link COMPOSER_PREDICTION_RETRY_DELAYS_MS}; `done`
 * when the turn has nothing to show anymore (the model answered with no suggestion, or the
 * suggestion was accepted or dismissed). A `done` key is never requested or shown again.
 */
export type ComposerPredictionEntry =
  | {
      readonly status: "pending";
      readonly controller: AbortController;
      /** 1 for the first request for the key, counting up with each retry. */
      readonly attempt: number;
    }
  | { readonly status: "ready"; readonly suggestion: string }
  | {
      readonly status: "unavailable";
      /** Requests that got no answer so far. */
      readonly attempts: number;
      /** A provider may have already run, so only the first request can be retried. */
      readonly limitRetries?: true;
    }
  | { readonly status: "done" };

export interface VisibleComposerPrediction {
  readonly key: string;
  readonly suggestion: string;
}

/** The result a prediction request leaves behind for its turn. */
export type ComposerPredictionResult =
  | { readonly outcome: "suggested"; readonly suggestion: string }
  | { readonly outcome: "none" }
  | { readonly outcome: "failed"; readonly providersMayHaveRun: boolean };

/** Shown in the key chip after the ghost text; a key name, not translated copy. */
export const COMPOSER_PREDICTION_ACCEPT_KEY_LABEL = "Tab";

/** Rows the ghost text may wrap to; a longer suggestion ends with an ellipsis on the last one. */
export const COMPOSER_PREDICTION_MAX_ROWS = 3;

/** How long to wait before asking again after each request that got no answer. */
export const COMPOSER_PREDICTION_RETRY_DELAYS_MS: ReadonlyArray<number> = [2_000, 5_000, 15_000];

/** Most entries the store keeps; the oldest key is forgotten first. */
export const COMPOSER_PREDICTION_STORE_LIMIT = 64;
/** Most settled keys remembered, in memory and in the window's session storage. */
export const COMPOSER_PREDICTION_SETTLED_LIMIT = 256;

const SETTLED_STORAGE_KEY = "vibegrid:composer-prediction-settled:v1";
const COMPOSER_PREDICTION_ELLIPSIS = "\u2026";
const OMITTED_MARKER = "[...]";
const USER_LABEL = "User: ";
const ASSISTANT_LABEL = "Assistant: ";
const MESSAGE_SEPARATOR = "\n\n";

/** The visible messages a prediction reads. Non-chat blocks never reach the transcript. */
export interface ComposerPredictionMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly streaming: boolean;
}

/** Minimal block shape needed to build the transcript from a session's blocks. */
export interface ComposerPredictionBlockLike {
  readonly id: string;
  readonly role: string;
  readonly text: string;
  readonly streaming?: boolean;
  readonly draft?: boolean;
  readonly internal?: boolean;
}

function withEllipsis(text: string): string {
  return `${text.replace(/[\s,;:.\u2013\u2014-]+$/u, "")}${COMPOSER_PREDICTION_ELLIPSIS}`;
}

/**
 * The ghost text to draw for `suggestion`: all of it when `fits` accepts it, otherwise the
 * longest word prefix that fits with a trailing ellipsis (characters only when the first word
 * alone is too long). `fits` must accept shorter candidates whenever it accepts longer ones.
 * Display only: the accept key always inserts the full suggestion.
 */
export function fitComposerPredictionText(
  suggestion: string,
  fits: (candidate: string) => boolean,
): string {
  if (fits(suggestion)) return suggestion;
  const words = suggestion.split(" ");
  let low = 1;
  let high = words.length - 1;
  let keptWords = 0;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (fits(withEllipsis(words.slice(0, middle).join(" ")))) {
      keptWords = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  if (keptWords > 0) return withEllipsis(words.slice(0, keptWords).join(" "));
  const first = words[0] ?? "";
  low = 1;
  high = first.length - 1;
  let keptChars = 0;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (fits(`${first.slice(0, middle)}${COMPOSER_PREDICTION_ELLIPSIS}`)) {
      keptChars = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return `${first.slice(0, keptChars)}${COMPOSER_PREDICTION_ELLIPSIS}`;
}

/**
 * The small model a prediction runs on per provider, at the lowest effort its CLI
 * accepts, falling back to the chat's own model. Chat-only options (fast mode,
 * thinking, service tier) belong to the chat's own model and are never carried over.
 */
export function composerPredictionTextRequest(input: {
  readonly harness: HarnessId;
  readonly model?: string;
  readonly modelSettings?: Record<string, string>;
  readonly providerAccountId?: string;
}): TextModelRequest {
  return fastTextModelRequest(input);
}

export function composerPredictionKey(input: {
  readonly sessionId: string;
  readonly harness: HarnessId;
  readonly model: string;
  readonly providerAccountId?: string;
  readonly turnId: string;
}): string {
  return JSON.stringify([
    input.sessionId,
    input.harness,
    input.model,
    input.providerAccountId ?? null,
    input.turnId,
  ]);
}

export function composerPredictionMessages(
  blocks: ReadonlyArray<ComposerPredictionBlockLike>,
): ComposerPredictionMessage[] {
  const messages: ComposerPredictionMessage[] = [];
  for (const block of blocks) {
    if (block.role !== "user" && block.role !== "assistant") continue;
    if (block.draft || block.internal) continue;
    messages.push({
      id: block.id,
      role: block.role,
      text: block.text,
      streaming: block.streaming === true,
    });
  }
  return messages;
}

function keepTail(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const tailLength = Math.max(0, maxChars - OMITTED_MARKER.length - 1);
  return `${OMITTED_MARKER}\n${text.slice(text.length - tailLength)}`;
}

function keepHeadAndTail(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const available = Math.max(0, maxChars - OMITTED_MARKER.length - 2);
  const headLength = Math.ceil(available / 2);
  const tailLength = available - headLength;
  return `${text.slice(0, headLength)}\n${OMITTED_MARKER}\n${text.slice(text.length - tailLength)}`;
}

function joinedLength(lines: ReadonlyArray<string>): number {
  return lines.reduce(
    (total, line, index) => total + line.length + (index > 0 ? MESSAGE_SEPARATOR.length : 0),
    0,
  );
}

interface ComposerPredictionExchange {
  readonly requests: string[];
  reply: string | null;
}

/**
 * The transcript a prediction reads: visible user and assistant text only from the newest
 * exchanges, oldest first. The latest request and the final reply always come first in the
 * budget; older exchanges are dropped whole, and an oversized final reply keeps its end.
 * Returns null when the final reply is missing, empty, or streaming, or when the user
 * already wrote after it.
 */
export function buildComposerPredictionConversation(input: {
  readonly messages: ReadonlyArray<ComposerPredictionMessage>;
  readonly finalReplyMessageId: string;
}): string | null {
  const budget = COMPOSER_PREDICTION_CONTEXT_BUDGET;
  const finalIndex = input.messages.findIndex(
    (message) => message.id === input.finalReplyMessageId,
  );
  const finalReply = finalIndex >= 0 ? input.messages[finalIndex] : undefined;
  if (
    !finalReply ||
    finalReply.role !== "assistant" ||
    finalReply.streaming ||
    finalReply.text.trim().length === 0
  ) {
    return null;
  }
  if (input.messages.slice(finalIndex + 1).some((message) => message.role === "user")) {
    return null;
  }

  const exchanges: ComposerPredictionExchange[] = [];
  for (const message of input.messages.slice(0, finalIndex + 1)) {
    const text = message.text.trim();
    if (message.streaming || text.length === 0) continue;
    const current = exchanges[exchanges.length - 1];
    if (message.role === "user") {
      if (current && current.reply === null) current.requests.push(text);
      else exchanges.push({ requests: [text], reply: null });
    } else if (current) {
      // The last assistant message of an exchange is the reply that closed it.
      current.reply = text;
    }
  }
  const latest = exchanges[exchanges.length - 1];
  if (!latest || latest.reply === null) return null;

  // The latest request (newest message first) gets its own share of the budget.
  const requestLines: string[] = [];
  for (const request of [...latest.requests].reverse()) {
    const line =
      requestLines.length === 0
        ? `${USER_LABEL}${keepHeadAndTail(request, budget.maxLatestRequestChars - USER_LABEL.length)}`
        : `${USER_LABEL}${request}`;
    if (joinedLength([line, ...requestLines]) > budget.maxLatestRequestChars) break;
    requestLines.unshift(line);
  }
  const replyBudget =
    budget.maxChars -
    joinedLength(requestLines) -
    MESSAGE_SEPARATOR.length -
    ASSISTANT_LABEL.length;
  const latestLines = [...requestLines, `${ASSISTANT_LABEL}${keepTail(latest.reply, replyBudget)}`];

  // Older exchanges fill what is left, newest first, and only whole.
  const olderBlocks: string[][] = [];
  let used = joinedLength(latestLines);
  const older = exchanges.slice(-budget.maxExchanges, -1).reverse();
  for (const exchange of older) {
    const lines = [
      ...exchange.requests.map((request) => `${USER_LABEL}${request}`),
      ...(exchange.reply === null ? [] : [`${ASSISTANT_LABEL}${exchange.reply}`]),
    ];
    const nextUsed = used + joinedLength(lines) + MESSAGE_SEPARATOR.length;
    if (nextUsed > budget.maxChars) break;
    olderBlocks.unshift(lines);
    used = nextUsed;
  }
  return [...olderBlocks.flat(), ...latestLines].join(MESSAGE_SEPARATOR);
}

/**
 * The turn a prediction may be requested for: the newest user turn completed with a final
 * assistant reply in place and nothing still running or waiting on the user. Null otherwise.
 */
export function resolveComposerPredictionTarget(input: {
  readonly enabled: boolean;
  readonly sessionId: string | null | undefined;
  readonly harness: HarnessId | null | undefined;
  readonly model: string | null | undefined;
  readonly providerAccountId?: string;
  readonly canGenerate: boolean;
  readonly busy: boolean;
  readonly hasPendingUserInput: boolean;
  readonly messages: ReadonlyArray<ComposerPredictionMessage>;
}): ComposerPredictionTarget | null {
  if (
    !input.enabled ||
    !input.sessionId ||
    !input.harness ||
    !input.canGenerate ||
    input.busy ||
    input.hasPendingUserInput
  ) {
    return null;
  }
  const turnId = [...input.messages].reverse().find((message) => message.role === "user")?.id;
  if (turnId === undefined) return null;
  const finalReply = input.messages[input.messages.length - 1];
  if (!finalReply || finalReply.role !== "assistant") return null;
  const conversation = buildComposerPredictionConversation({
    messages: input.messages,
    finalReplyMessageId: finalReply.id,
  });
  if (conversation === null) return null;
  return {
    key: composerPredictionKey({
      sessionId: input.sessionId,
      harness: input.harness,
      model: input.model ?? "",
      providerAccountId: input.providerAccountId,
      turnId,
    }),
    sessionId: input.sessionId,
    turnId,
    conversation,
  };
}

/** The ghost text belongs to an empty, idle, writable composer and nowhere else. */
export function canShowComposerPrediction(input: {
  readonly prompt: string;
  readonly hasAttachments: boolean;
  readonly menuOpen: boolean;
  readonly hasLiveTurn: boolean;
  readonly hasQueuedTurns: boolean;
  readonly hasPendingUserInput: boolean;
  readonly isApprovalState: boolean;
  readonly isReadOnly: boolean;
}): boolean {
  return (
    input.prompt.length === 0 &&
    !input.hasAttachments &&
    !input.menuOpen &&
    !input.hasLiveTurn &&
    !input.hasQueuedTurns &&
    !input.hasPendingUserInput &&
    !input.isApprovalState &&
    !input.isReadOnly
  );
}

type ComposerPredictionKeyboardEvent = Pick<
  KeyboardEvent,
  "shiftKey" | "altKey" | "ctrlKey" | "metaKey" | "isComposing" | "keyCode"
>;

/**
 * Whether the ghost belongs to the editor right now: focused and empty, no modifier or IME
 * composition is running, and the ready entry still matches the suggestion on screen.
 */
function predictionAppliesToEditor(input: {
  readonly event: ComposerPredictionKeyboardEvent;
  readonly editorFocused: boolean;
  readonly value: string;
  readonly attachmentCount: number;
  readonly prediction: VisibleComposerPrediction | null;
  readonly entry: ComposerPredictionEntry | undefined;
}): boolean {
  const { event, prediction } = input;
  if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
  if (event.isComposing || event.keyCode === 229) return false;
  if (!input.editorFocused || !prediction || prediction.suggestion.length === 0) return false;
  if (input.value.length > 0 || input.attachmentCount > 0) return false;
  return input.entry?.status === "ready" && input.entry.suggestion === prediction.suggestion;
}

/**
 * The accept key takes the suggestion only on the editor's current state: the composer is
 * focused and empty, the ghost still matches the ready entry, and no modifier or IME
 * composition is running. Enter never accepts.
 */
export function shouldAcceptComposerPrediction(input: {
  readonly event: ComposerPredictionKeyboardEvent;
  readonly editorFocused: boolean;
  readonly value: string;
  readonly attachmentCount: number;
  readonly prediction: VisibleComposerPrediction | null;
  readonly entry: ComposerPredictionEntry | undefined;
}): boolean {
  return predictionAppliesToEditor(input);
}

/**
 * Escape dismisses the suggestion under the same guard as accepting it, so a stale ghost
 * or a key pressed in a menu or during composition can never settle a turn.
 */
export function shouldDismissComposerPrediction(input: {
  readonly event: ComposerPredictionKeyboardEvent & Pick<KeyboardEvent, "key">;
  readonly editorFocused: boolean;
  readonly value: string;
  readonly attachmentCount: number;
  readonly prediction: VisibleComposerPrediction | null;
  readonly entry: ComposerPredictionEntry | undefined;
}): boolean {
  return input.event.key === "Escape" && predictionAppliesToEditor(input);
}

function readSettledKeys(): ReadonlySet<string> {
  try {
    const stored: unknown = JSON.parse(
      globalThis.sessionStorage?.getItem(SETTLED_STORAGE_KEY) ?? "[]",
    );
    return new Set(
      Array.isArray(stored) ? stored.filter((key): key is string => typeof key === "string") : [],
    );
  } catch {
    return new Set();
  }
}

function writeSettledKeys(keys: ReadonlySet<string>): void {
  try {
    globalThis.sessionStorage?.setItem(SETTLED_STORAGE_KEY, JSON.stringify([...keys]));
  } catch {
    // Storage can be unavailable or full; the in-memory set still holds for this page.
  }
}

export interface ComposerPredictionSnapshot {
  readonly entries: ReadonlyMap<string, ComposerPredictionEntry>;
  /**
   * Keys whose turn is settled for good (`done`). Kept apart from `entries` so eviction and
   * a window reload cannot bring back a suggestion the user already used, or ask again for
   * a turn the model had nothing for. Only these opaque keys are stored; suggestion text
   * never leaves memory.
   */
  readonly settledKeys: ReadonlySet<string>;
}

let entries: ReadonlyMap<string, ComposerPredictionEntry> = new Map();
let settledKeys: ReadonlySet<string> = readSettledKeys();
let snapshot: ComposerPredictionSnapshot = { entries, settledKeys };
const listeners = new Set<() => void>();

function announce(): void {
  snapshot = { entries, settledKeys };
  for (const listener of listeners) listener();
}

/**
 * One entry per key for the whole window, so a ready or consumed prediction survives a
 * remount. Suggestions live in memory only: nothing here reaches localStorage or the
 * composer draft store, and session storage holds just the settled keys.
 */
export const composerPredictionStore = {
  getSnapshot(): ComposerPredictionSnapshot {
    return snapshot;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  setEntry(key: string, entry: ComposerPredictionEntry): void {
    const next = new Map(entries);
    next.delete(key);
    next.set(key, entry);
    for (const [oldestKey, oldest] of next) {
      if (next.size <= COMPOSER_PREDICTION_STORE_LIMIT) break;
      if (oldest.status === "pending") oldest.controller.abort();
      next.delete(oldestKey);
    }
    entries = next;
    if (entry.status === "done" && !settledKeys.has(key)) {
      const nextSettled = new Set(settledKeys);
      nextSettled.add(key);
      for (const oldestKey of nextSettled) {
        if (nextSettled.size <= COMPOSER_PREDICTION_SETTLED_LIMIT) break;
        nextSettled.delete(oldestKey);
      }
      settledKeys = nextSettled;
      writeSettledKeys(nextSettled);
    }
    announce();
  },
  deleteEntry(key: string): void {
    if (!entries.has(key)) return;
    const next = new Map(entries);
    next.delete(key);
    entries = next;
    announce();
  },
};

/** Clears the in-memory store and settled keys; only tests call this. */
export function resetComposerPredictionStore(): void {
  entries = new Map();
  settledKeys = new Set();
  writeSettledKeys(settledKeys);
  announce();
}

/**
 * Whether a request may start for a key, and after how long: never for a settled one, at
 * once for a new one, and after the next retry delay for one that got no answer, until
 * the delays run out. Null when no request should start.
 */
export function nextComposerPredictionRequest(input: {
  readonly entry: ComposerPredictionEntry | undefined;
  readonly settled: boolean;
}): { readonly attempt: number; readonly delayMs: number } | null {
  const { entry, settled } = input;
  if (settled) return null;
  if (entry === undefined) return { attempt: 1, delayMs: 0 };
  if (entry.status !== "unavailable" || (entry.limitRetries && entry.attempts >= 2)) return null;
  const delayMs = COMPOSER_PREDICTION_RETRY_DELAYS_MS[entry.attempts - 1];
  return delayMs === undefined ? null : { attempt: entry.attempts + 1, delayMs };
}

/**
 * The entry a request's result leaves: a suggestion is ready to show; the model's own "none"
 * settles the turn. A failure that could only happen before any provider ran gets the full
 * retry schedule; one where a provider may have run is retried once at most.
 */
export function composerPredictionEntryForResult(
  result: ComposerPredictionResult,
  attempt: number,
): ComposerPredictionEntry {
  if (result.outcome === "suggested") {
    return { status: "ready", suggestion: result.suggestion };
  }
  if (result.outcome === "none") return { status: "done" };
  return {
    status: "unavailable",
    attempts: attempt,
    ...(result.providersMayHaveRun ? { limitRetries: true as const } : {}),
  };
}
