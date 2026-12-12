import { fuzzyMatch } from "../../../shared/lib/fuzzy";
import type { Block, HarnessId } from "./session";

const STORAGE_KEY = "vibegrid.promptHistory";
const MAX_ENTRIES = 200;

export type PromptHistoryEntry = {
  text: string;
  timestamp: number;
  cwd?: string;
  harness?: HarnessId;
  sessionId?: string;
};

export type PromptHistoryMatch = PromptHistoryEntry & {
  inCurrentSession?: boolean;
};

function readStore(): PromptHistoryEntry[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is PromptHistoryEntry =>
        typeof entry === "object" &&
        entry !== null &&
        typeof entry.text === "string" &&
        entry.text.trim().length > 0 &&
        typeof entry.timestamp === "number" &&
        Number.isFinite(entry.timestamp),
    );
  } catch {
    return [];
  }
}

function writeStore(entries: PromptHistoryEntry[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_ENTRIES)));
  } catch {
    // Ignore storage quota errors in restricted webviews/tests.
  }
}

export function loadPromptHistory(): PromptHistoryEntry[] {
  return readStore();
}

export function clearPromptHistory(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

/** Record a submitted user prompt, keeping most-recent unique texts up to MAX_ENTRIES. */
export function recordPromptHistory(
  text: string,
  meta: Omit<PromptHistoryEntry, "text" | "timestamp"> & { timestamp?: number } = {},
): PromptHistoryEntry[] {
  const trimmed = text.trim();
  if (!trimmed) return readStore();
  const entry: PromptHistoryEntry = {
    text: text.trimEnd(),
    timestamp: meta.timestamp ?? Date.now(),
    ...(meta.cwd ? { cwd: meta.cwd } : {}),
    ...(meta.harness ? { harness: meta.harness } : {}),
    ...(meta.sessionId ? { sessionId: meta.sessionId } : {}),
  };
  const next = [
    entry,
    ...readStore().filter((item) => item.text.trim() !== trimmed),
  ].slice(0, MAX_ENTRIES);
  writeStore(next);
  return next;
}

/** Collect user prompts from the live session transcript, newest first. */
export function sessionPromptHistory(
  blocks: readonly Block[] | undefined,
  meta: { sessionId?: string; cwd?: string; harness?: HarnessId } = {},
): PromptHistoryMatch[] {
  if (!blocks || blocks.length === 0) return [];
  const results: PromptHistoryMatch[] = [];
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (!block || block.role !== "user" || block.internal || block.draft) continue;
    const trimmed = block.text.trim();
    if (!trimmed) continue;
    results.push({
      text: block.text.trimEnd(),
      timestamp: block.startedAt ?? block.sentAt ?? index,
      cwd: meta.cwd,
      harness: block.turnModel?.harness ?? meta.harness,
      sessionId: meta.sessionId,
      inCurrentSession: true,
    });
  }
  return results;
}

/**
 * Search prompt history across the current session and persisted global history.
 * Deduplicates by normalized text, keeping current-session & latest entries first.
 */
export function searchPromptHistory(input: {
  query: string;
  sessionBlocks?: readonly Block[];
  sessionId?: string;
  cwd?: string;
  harness?: HarnessId;
  limit?: number;
}): PromptHistoryMatch[] {
  const limit = input.limit ?? 30;
  const seen = new Set<string>();
  const combined: PromptHistoryMatch[] = [];

  for (const entry of sessionPromptHistory(input.sessionBlocks, {
    sessionId: input.sessionId,
    cwd: input.cwd,
    harness: input.harness,
  })) {
    const key = entry.text.trim();
    if (seen.has(key)) continue;
    seen.add(key);
    combined.push(entry);
  }

  for (const entry of readStore()) {
    const key = entry.text.trim();
    if (seen.has(key)) continue;
    seen.add(key);
    combined.push({
      ...entry,
      inCurrentSession:
        Boolean(input.sessionId && entry.sessionId === input.sessionId),
    });
  }

  const needle = input.query.trim().toLowerCase();
  if (!needle) {
    return combined
      .sort((a, b) => {
        const aScore =
          (a.inCurrentSession ? 2 : 0) +
          (input.cwd && a.cwd === input.cwd ? 1 : 0);
        const bScore =
          (b.inCurrentSession ? 2 : 0) +
          (input.cwd && b.cwd === input.cwd ? 1 : 0);
        if (bScore !== aScore) return bScore - aScore;
        return b.timestamp - a.timestamp;
      })
      .slice(0, limit);
  }

  const scored: { entry: PromptHistoryMatch; score: number }[] = [];
  for (const entry of combined) {
    const textLower = entry.text.toLowerCase();
    const substringIndex = textLower.indexOf(needle);
    let score: number | null = null;
    if (substringIndex >= 0) {
      score = 1000 - Math.min(substringIndex, 400);
    } else {
      const match = fuzzyMatch(needle, entry.text);
      if (match) score = match.score;
    }
    if (score === null) continue;
    if (entry.inCurrentSession) score += 120;
    if (input.cwd && entry.cwd === input.cwd) score += 60;
    scored.push({ entry, score });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.entry.timestamp - a.entry.timestamp;
  });

  return scored.slice(0, limit).map((item) => item.entry);
}
