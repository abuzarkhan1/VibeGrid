import type { CacheObservation } from "./claudeCache";

/**
 * How much of the model context window the session is currently occupying.
 *
 * This is a level, not a running total: every harness reports the size of the
 * prompt it just sent, so the newest reading replaces the previous one. That
 * keeps compaction free — once the harness compacts, its next report is simply
 * smaller.
 */
export type ContextUsage = {
  /** Tokens in the context window as of the last request. */
  used: number;
  /** Context window for the active model, when the harness reports one. */
  window?: number;
  /** Prompt-cache accounting of the last request, when the provider reports it. */
  cache?: CacheObservation;
};

/** Fraction of the window in use, or null when the window is unknown. */
export function contextRatio(usage: ContextUsage | undefined): number | null {
  if (!usage || !usage.window || usage.window <= 0) return null;
  if (!Number.isFinite(usage.used) || usage.used < 0) return null;
  return Math.min(1, usage.used / usage.window);
}

/** Whole-percent context used, or null when the window is unknown. */
export function contextPercent(usage: ContextUsage | undefined): number | null {
  const ratio = contextRatio(usage);
  if (ratio === null) return null;
  return Math.round(ratio * 100);
}

/** Compact token count for chrome: 980, 176K, 1.2M. */
export function formatTokens(count: number): string {
  if (!Number.isFinite(count) || count < 0) return "0";
  if (count < 1000) return String(Math.round(count));
  if (count < 1_000_000) {
    const thousands = count / 1000;
    return `${thousands < 10 ? thousands.toFixed(1).replace(/\.0$/, "") : Math.round(thousands)}K`;
  }
  const millions = count / 1_000_000;
  return `${millions < 10 ? millions.toFixed(1).replace(/\.0$/, "") : Math.round(millions)}M`;
}

/** Two-line hover text: "69% context used" over "176K / 256K tokens". */
export function contextTooltip(usage: ContextUsage): {
  headline: string;
  detail: string;
} {
  const percent = contextPercent(usage);
  return {
    headline:
      percent === null ? "Context used" : `${percent}% context used`,
    detail: usage.window
      ? `${formatTokens(usage.used)} / ${formatTokens(usage.window)} tokens`
      : `${formatTokens(usage.used)} tokens`,
  };
}

/**
 * Merge a fresh reading into what we already know.
 *
 * Harnesses split the two halves across different messages — Claude reports the
 * window only on the turn `result`, well after the first usage arrives — so a
 * reading without a window keeps the last known one. The cache observation
 * ages on its own clock, so a reading that omits it keeps the last one.
 */
export function mergeContextUsage(
  previous: ContextUsage | undefined,
  next: { used?: number; window?: number; cache?: CacheObservation },
): ContextUsage {
  const used = next.used ?? previous?.used ?? 0;
  const window = next.window ?? previous?.window;
  const cache = next.cache ?? previous?.cache;
  const merged: ContextUsage = window ? { used, window } : { used };
  return cache ? { ...merged, cache } : merged;
}

/**
 * Forget the window while keeping the level.
 *
 * The window is a property of the model, so switching models invalidates it.
 * The level still roughly holds — it describes the transcript, not the model —
 * and the next turn re-reports both.
 */
export function dropContextWindow(
  usage: ContextUsage | undefined,
): ContextUsage | undefined {
  if (!usage) return undefined;
  return { used: usage.used };
}


/**
 * How urgent the context window is, for the warning shown in the transcript.
 *
 * `warn` is the first point worth interrupting the user: a quarter of the
 * window left. `full` is where the next turn is likely to be refused. Both are
 * only levels — the harness still owns whether it can compact at all, so the
 * caller decides what action to offer.
 */
export type ContextWarningLevel = "warn" | "full";

/** The ratio at which the warning appears. */
export const CONTEXT_WARN_RATIO = 0.75;

/** The ratio at which the window is treated as full. */
export const CONTEXT_FULL_RATIO = 0.9;

/**
 * The warning level for a reading, or null when there is nothing to say.
 *
 * A reading without a window is silent rather than guessed at: an unknown window
 * cannot say how close it is, and a warning that fires on every Cursor session
 * regardless of size is worse than no warning.
 */
export function contextWarningLevel(
  usage: ContextUsage | undefined,
): ContextWarningLevel | null {
  const ratio = contextRatio(usage);
  if (ratio === null) return null;
  if (ratio >= CONTEXT_FULL_RATIO) return "full";
  if (ratio >= CONTEXT_WARN_RATIO) return "warn";
  return null;
}

/**
 * One line for the banner. Says what happened and what to do, not the numbers:
 * the ring beside it already shows those.
 */
export function contextWarningText(
  level: ContextWarningLevel,
  compactSupported: boolean,
): string {
  const head =
    level === "full"
      ? "This conversation has almost filled the context window."
      : "This conversation is close to filling the context window.";
  return compactSupported
    ? `${head} Compact it to keep working.`
    : `${head} The next turn may drop earlier messages.`;
}
