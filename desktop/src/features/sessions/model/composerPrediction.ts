import type { HarnessId } from "./session";
import { COMPOSER_PREDICTION_CONTEXT_BUDGET } from "./composerPredictionPrompt";
import {
  fastTextModelRequest,
  type TextModelRequest,
} from "./textModelRequest";

export interface ComposerPredictionTarget {
  readonly key: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly conversation: string;
}

export type ComposerPredictionEntry =
  | {
      readonly status: "pending";
      readonly controller: AbortController;
      readonly attempt: number;
    }
  | { readonly status: "ready"; readonly suggestion: string }
  | {
      readonly status: "unavailable";
      readonly attempts: number;
      readonly limitRetries?: true;
    }
  | { readonly status: "done" };

export interface VisibleComposerPrediction {
  readonly key: string;
  readonly suggestion: string;
}

export type ComposerPredictionResult =
  | { readonly outcome: "suggested"; readonly suggestion: string }
  | { readonly outcome: "none" }
  | { readonly outcome: "failed"; readonly providersMayHaveRun: boolean };

export const COMPOSER_PREDICTION_ACCEPT_KEY_LABEL = "Tab";

export const COMPOSER_PREDICTION_MAX_ROWS = 3;

export const COMPOSER_PREDICTION_RETRY_DELAYS_MS: ReadonlyArray<number> = [2_000, 5_000, 15_000];

export const COMPOSER_PREDICTION_STORE_LIMIT = 64;
export const COMPOSER_PREDICTION_SETTLED_LIMIT = 256;

const SETTLED_STORAGE_KEY = "vibegrid:composer-prediction-settled:v1";
const COMPOSER_PREDICTION_ELLIPSIS = "\u2026";
const OMITTED_MARKER = "[...]";
const USER_LABEL = "User: ";
const ASSISTANT_LABEL = "Assistant: ";
const MESSAGE_SEPARATOR = "\n\n";

export interface ComposerPredictionMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly streaming: boolean;
}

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
      current.reply = text;
    }
  }
  const latest = exchanges[exchanges.length - 1];
  if (!latest || latest.reply === null) return null;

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
  }
}

export interface ComposerPredictionSnapshot {
  readonly entries: ReadonlyMap<string, ComposerPredictionEntry>;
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

export function resetComposerPredictionStore(): void {
  entries = new Map();
  settledKeys = new Set();
  writeSettledKeys(settledKeys);
  announce();
}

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
