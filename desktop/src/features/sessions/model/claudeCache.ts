import { formatTokens } from "./contextUsage";

// EXTERNAL(Claude CLI): Claude's turn result usage payload reports prompt-cache TTL lifetimes
// only inside the nested cache_creation breakdown, while top-level scalar token counts carry no
// TTL.
export type CacheObservation = {
  at: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  ttlSeconds?: number;
  partialTtlSeconds?: number;
  messageId?: string;
};

export type CacheState = "warm" | "expired" | "unknown";

export type CacheAssessment = {
  state: CacheState;
  idleSeconds: number;
  ttlSeconds?: number;
  partialTtlSeconds?: number;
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

export function observedTtl(usage: unknown): {
  ttlSeconds?: number;
  partialTtlSeconds?: number;
} {
  const breakdown = asRecord(asRecord(usage)?.cache_creation);
  const oneHour = tokenCount(breakdown, "ephemeral_1h_input_tokens") > 0;
  const fiveMinutes = tokenCount(breakdown, "ephemeral_5m_input_tokens") > 0;
  if (oneHour) {
    return fiveMinutes
      ? { ttlSeconds: 3600, partialTtlSeconds: 300 }
      : { ttlSeconds: 3600 };
  }
  return fiveMinutes ? { ttlSeconds: 300 } : {};
}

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

export function mergeCacheObservation(
  previous: CacheObservation,
  next: CacheObservation,
): CacheObservation {
  if (next.messageId && next.messageId === previous.messageId) return previous;
  return next;
}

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

export function ttlLabel(seconds: number | undefined): string | null {
  if (seconds == null) return null;
  if (seconds >= 3600 && seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds >= 60 && seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}

export function cacheBreakdownLabel(
  tokens: Pick<
    CacheObservation,
    "inputTokens" | "cacheReadTokens" | "cacheWriteTokens"
  >,
): string {
  return `Cache read ${formatTokens(tokens.cacheReadTokens)} · written ${formatTokens(tokens.cacheWriteTokens)} · ${formatTokens(tokens.inputTokens)} outside cache`;
}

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
