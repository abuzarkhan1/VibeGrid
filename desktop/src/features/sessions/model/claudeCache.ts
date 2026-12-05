import { formatTokens } from "./contextUsage";

/**
 * The prompt-cache accounting of one completed Claude request, taken from the
 * turn `result`. The provider reports cache lifetimes only in the nested
 * `cache_creation` breakdown; the scalar totals carry no TTL.
 */
export type CacheObservation = {
  /** Epoch ms when the request's usage was reported. */
  at: number;
  /** Fresh input tokens billed outside the cache. */
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Longest prompt-cache lifetime the request wrote, in seconds. */
  ttlSeconds?: number;
  /** A shorter lifetime also written, when the request wrote both buckets. */
  partialTtlSeconds?: number;
  /** Provider message id, used to ignore a duplicate report of one request. */
  messageId?: string;
};

export type CacheState = "warm" | "expired" | "unknown";

export type CacheAssessment = {
  state: CacheState;
  idleSeconds: number;
  ttlSeconds?: number;
  partialTtlSeconds?: number;
  /** Cacheable tokens in the last request: read + written. */
  contextTokens: number;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function tokenCount(rec: Record<string, unknown> | null, key: string): number {
  const value = rec?.[key];
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : 0;
}

/** Lifetimes written by a request, read from the nested `cache_creation` object. */
export function observedTtl(usage: unknown): {
  ttlSeconds?: number;
  partialTtlSeconds?: number;
} {
  const breakdown = asRecord(asRecord(usage)?.cache_creation);
  const oneHour = tokenCount(breakdown, "ephemeral_1h_input_tokens") > 0;
  const fiveMinutes = tokenCount(breakdown, "ephemeral_5m_input_tokens") > 0;
  if (oneHour) {
    // The 1h bucket outlives the 5m one; both were written, so both reported.
    return fiveMinutes
      ? { ttlSeconds: 3600, partialTtlSeconds: 300 }
      : { ttlSeconds: 3600 };
  }
  return fiveMinutes ? { ttlSeconds: 300 } : {};
}

/**
 * A cache observation from one usage object, or undefined when the provider
 * reported no cache fields at all.
 */
export function cacheObservationFromUsage(
  usage: unknown,
  at: number,
  messageId?: string,
): CacheObservation | undefined {
  const rec = asRecord(usage);
  if (!rec) return undefined;
  const reported =
    "cache_read_input_tokens" in rec || "cache_creation_input_tokens" in rec;
  if (!reported) return undefined;
  return {
    at,
    inputTokens: tokenCount(rec, "input_tokens"),
    cacheReadTokens: tokenCount(rec, "cache_read_input_tokens"),
    cacheWriteTokens: tokenCount(rec, "cache_creation_input_tokens"),
    ...observedTtl(rec),
    ...(messageId ? { messageId } : {}),
  };
}

/** Keeps the first reading of a provider message; a repeated report changes nothing. */
export function mergeCacheObservation(
  previous: CacheObservation,
  next: CacheObservation,
): CacheObservation {
  if (next.messageId && next.messageId === previous.messageId) return previous;
  return next;
}

/**
 * Whether the prompt cache is probably still alive. Warm is claimed only
 * inside the observed lifetime; expired only once the longest written
 * lifetime has certainly elapsed. Without a lifetime, no claim is made.
 */
export function assessCache(
  observation: CacheObservation,
  nowMs: number,
): CacheAssessment {
  const idleSeconds = Math.max(
    0,
    Math.floor((nowMs - observation.at) / 1000),
  );
  const ttlSeconds = observation.ttlSeconds;
  const state: CacheState =
    ttlSeconds == null ? "unknown" : idleSeconds < ttlSeconds ? "warm" : "expired";
  return {
    state,
    idleSeconds,
    ...(ttlSeconds != null ? { ttlSeconds } : {}),
    ...(observation.partialTtlSeconds != null
      ? { partialTtlSeconds: observation.partialTtlSeconds }
      : {}),
    contextTokens: observation.cacheReadTokens + observation.cacheWriteTokens,
  };
}

export function cacheStateLabel(state: CacheState): string {
  switch (state) {
    case "warm":
      return "Prompt cache likely warm";
    case "expired":
      return "Prompt cache likely expired";
    case "unknown":
      return "Prompt cache lifetime unknown";
  }
}

/** 3600 → "1h", 300 → "5m", 90 → "90s", unknown → null. */
export function ttlLabel(seconds: number | undefined): string | null {
  if (seconds == null) return null;
  if (seconds >= 3600 && seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds >= 60 && seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}

/** "Cache read 12.9K · written 200 · 1.5K outside cache" */
export function cacheBreakdownLabel(
  tokens: Pick<
    CacheObservation,
    "inputTokens" | "cacheReadTokens" | "cacheWriteTokens"
  >,
): string {
  return `Cache read ${formatTokens(tokens.cacheReadTokens)} · written ${formatTokens(tokens.cacheWriteTokens)} · ${formatTokens(tokens.inputTokens)} outside cache`;
}

/** "just now", "42s ago", "2m ago", "1h 5m ago", "1d ago" */
export function formatIdleSeconds(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  if (total < 5) return "just now";
  if (total < 60) return `${total}s ago`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest === 0 ? `${hours}h ago` : `${hours}h ${rest}m ago`;
  }
  return `${Math.floor(hours / 24)}d ago`;
}

export const CACHE_ESTIMATE_NOTE =
  "Estimated from the last turn's token report, not a provider guarantee.";
