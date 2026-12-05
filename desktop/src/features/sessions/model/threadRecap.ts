// FILE: threadRecap.ts
// Purpose: Compact per-thread recaps for the environment panel: the transcript
//          slice a recap is written from, its prompt, the panel's text budget,
//          idle scheduling guards, and the persisted cache.
// Layer: Sessions model (pure)

import type { Block } from "./session";

const MAX_RECAP_MESSAGES = 6;
const MAX_DELTA_MESSAGES = 4;
const MAX_MESSAGE_CHARS = 600;
const MAX_MATERIAL_CHARS = 4_000;
const MAX_STATE_CHARS = 1_500;
const MAX_PREVIOUS_CHARS = 600;
const MAX_PROMPT_MATERIAL_CHARS = 5_000;
const MAX_RECAP_CHARS = 240;
const MAX_PERSISTED_RECAPS = 80;

export const DEFAULT_INITIAL_THREAD_RECAP_IDLE_MS = 12_000;
export const DEFAULT_REFRESH_THREAD_RECAP_IDLE_MS = 35_000;
export const THREAD_RECAP_STORAGE_KEY = "vibegrid.threadRecaps.v1";

export type ThreadRecapSource = {
  hasNewMaterial: boolean;
  latestBlockId: string | null;
  /** Changes whenever the material or the thread state does. */
  signature: string;
  newMaterial: string;
  currentState: string;
};

export type ThreadRecapSourceInput = {
  sessionId: string;
  title: string;
  blocks: readonly Block[];
  previousCoveredBlockId?: string | null;
  hasPreviousRecap: boolean;
  pendingApproval?: boolean;
  pendingInput?: boolean;
  planReady?: boolean;
  latestFailed?: boolean;
};

export type PersistedThreadRecap = {
  text: string;
  coveredBlockId: string | null;
  sourceSignature: string;
  updatedAt: number;
};

export type ThreadRecapCache = Record<string, PersistedThreadRecap>;

function compactText(value: string, maxChars: number): string {
  const compacted = value.replace(/\s+/g, " ").trim();
  if (compacted.length <= maxChars) return compacted;
  return `${compacted.slice(0, Math.max(0, maxChars - 15)).trimEnd()}... [truncated]`;
}

function limitSection(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, Math.max(0, maxChars - 15)).trimEnd()}... [truncated]`;
}

function isRecappable(block: Block): boolean {
  return (
    (block.role === "user" || block.role === "assistant") &&
    !block.streaming &&
    block.text.trim().length > 0
  );
}

function formatMessage(block: Block): string {
  const text = compactText(block.text, MAX_MESSAGE_CHARS);
  const attachments = block.attachments?.length
    ? ` Attachments: ${block.attachments.map((file) => file.name).join(", ")}.`
    : "";
  return `[${block.role}] ${text}${attachments}`;
}

function messageSignature(block: Block): string {
  return `${block.id}:${block.role}:${block.text.length}:${block.streaming ? "streaming" : "settled"}`;
}

export function deriveThreadRecapSource(
  input: ThreadRecapSourceInput,
): ThreadRecapSource {
  const recappable = input.blocks.filter(isRecappable);
  const latest = recappable[recappable.length - 1];
  const coveredIndex = input.previousCoveredBlockId
    ? recappable.findIndex((block) => block.id === input.previousCoveredBlockId)
    : -1;
  const delta = coveredIndex >= 0 ? recappable.slice(coveredIndex + 1) : recappable;
  const selected = input.hasPreviousRecap
    ? delta.slice(-MAX_DELTA_MESSAGES)
    : recappable.slice(-MAX_RECAP_MESSAGES);
  const hasNewMaterial =
    selected.length > 0 && coveredIndex < recappable.length - 1;

  return {
    hasNewMaterial,
    latestBlockId: latest?.id ?? null,
    signature: [
      input.sessionId,
      latest ? messageSignature(latest) : "empty",
      input.pendingApproval ? "approval" : "",
      input.pendingInput ? "input" : "",
      input.planReady ? "plan" : "",
      input.latestFailed ? "failed" : "",
    ].join("|"),
    newMaterial: limitSection(
      [
        `Thread: ${input.title}`,
        ...selected.map((block) => formatMessage(block)),
      ].join("\n"),
      MAX_MATERIAL_CHARS,
    ),
    currentState: buildCurrentState(input),
  };
}

function buildCurrentState(input: ThreadRecapSourceInput): string {
  const lines: string[] = [];
  if (input.pendingApproval) lines.push("Pending: approval required");
  if (input.pendingInput) lines.push("Pending: user input required");
  if (input.planReady) lines.push("Pending: actionable proposed plan");
  if (input.latestFailed) lines.push("Latest turn: failed");
  return limitSection(lines.join("\n"), MAX_STATE_CHARS);
}

export function buildThreadRecapPrompt(input: {
  previousRecap?: string;
  newMaterial: string;
  currentState?: string;
}): string {
  return [
    "You are writing a compact live recap for VibeGrid's chat side panel.",
    "",
    "Goal: help the user quickly remember what happened in this chat, especially the latest concrete work and the current next step.",
    "",
    "Rules:",
    "- Respond with only the recap as plain text: no JSON, no title, no prefix, no bullets, no markdown.",
    "- Use the same language as the active chat.",
    "- maximum 220 characters; prefer 150-190 characters.",
    "- Write one compact paragraph that fits in 3-4 narrow panel lines.",
    "- Mention the current work area first, and recent completed changes over old context.",
    "- Include the next step, blocker, or pending decision if useful.",
    "- Ignore tool noise unless it changed the outcome.",
    "- Do not invent completed work, files, tests, or decisions.",
    "- If there is no meaningful new information, repeat the previous recap unchanged.",
    "- Use only this conversation. Do not run git, inspect the working tree, read files, or call tools.",
    "",
    "Previous recap:",
    limitSection(input.previousRecap?.trim() || "(none)", MAX_PREVIOUS_CHARS),
    "",
    "New material:",
    limitSection(input.newMaterial, MAX_PROMPT_MATERIAL_CHARS),
    "",
    "Current state:",
    limitSection(input.currentState?.trim() || "(none)", MAX_STATE_CHARS),
  ].join("\n");
}

export function sanitizeThreadRecap(raw: string, previousRecap?: string): string {
  const stripped = raw
    .trim()
    .replace(/^recap\s*:\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
  const fallback = previousRecap?.replace(/\s+/g, " ").trim() ?? "";
  const candidate = stripped || fallback;
  if (!candidate) return "No meaningful recap yet.";
  if (candidate.length <= MAX_RECAP_CHARS) return candidate;
  return `${candidate.slice(0, MAX_RECAP_CHARS - 3).trimEnd()}...`;
}

/** First recaps should feel responsive; refreshes wait longer to avoid token churn. */
export function resolveThreadRecapIdleMs(input: {
  hasExistingRecap: boolean;
}): number {
  return input.hasExistingRecap
    ? DEFAULT_REFRESH_THREAD_RECAP_IDLE_MS
    : DEFAULT_INITIAL_THREAD_RECAP_IDLE_MS;
}

export function shouldGenerateThreadRecap(input: {
  enabled: boolean;
  settled: boolean;
  hasStreamingReply: boolean;
  hasNewMaterial: boolean;
  signature: string;
  cachedSignature?: string | null;
  failedSignature?: string | null;
  inFlightSignature?: string | null;
}): boolean {
  return (
    input.enabled &&
    input.settled &&
    !input.hasStreamingReply &&
    input.hasNewMaterial &&
    input.signature !== "" &&
    input.cachedSignature !== input.signature &&
    input.failedSignature !== input.signature &&
    input.inFlightSignature !== input.signature
  );
}

function sanitizePersistedEntry(value: unknown): PersistedThreadRecap | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entry = value as Record<string, unknown>;
  if (typeof entry.text !== "string") return null;
  const text = compactText(entry.text, MAX_RECAP_CHARS);
  if (!text) return null;
  if (typeof entry.sourceSignature !== "string" || !entry.sourceSignature) {
    return null;
  }
  if (typeof entry.updatedAt !== "number" || !Number.isFinite(entry.updatedAt)) {
    return null;
  }
  return {
    text,
    sourceSignature: entry.sourceSignature,
    updatedAt: entry.updatedAt,
    coveredBlockId:
      typeof entry.coveredBlockId === "string" && entry.coveredBlockId
        ? entry.coveredBlockId
        : null,
  };
}

export function pruneThreadRecapCache(cache: ThreadRecapCache): ThreadRecapCache {
  return Object.fromEntries(
    Object.entries(cache)
      .sort(([, left], [, right]) => right.updatedAt - left.updatedAt)
      .slice(0, MAX_PERSISTED_RECAPS),
  );
}

export function upsertThreadRecapCache(
  cache: ThreadRecapCache,
  sessionId: string,
  recap: PersistedThreadRecap,
): ThreadRecapCache {
  return pruneThreadRecapCache({ ...cache, [sessionId]: recap });
}

export function readThreadRecapCache(): ThreadRecapCache {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(THREAD_RECAP_STORAGE_KEY);
  } catch {
    return {};
  }
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const cache: ThreadRecapCache = {};
    for (const [sessionId, value] of Object.entries(parsed)) {
      const entry = sanitizePersistedEntry(value);
      if (entry) cache[sessionId] = entry;
    }
    return pruneThreadRecapCache(cache);
  } catch {
    return {};
  }
}

export function persistThreadRecapCache(cache: ThreadRecapCache): void {
  const pruned = pruneThreadRecapCache(cache);
  try {
    if (Object.keys(pruned).length === 0) {
      localStorage.removeItem(THREAD_RECAP_STORAGE_KEY);
      return;
    }
    localStorage.setItem(THREAD_RECAP_STORAGE_KEY, JSON.stringify(pruned));
  } catch {
    /* best-effort cache; quota failures must not affect chat */
  }
}
