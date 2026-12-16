import type { Block } from "./session";
import type { CacheObservation } from "./claudeCache";

/**
 * How the tokens currently in the context window divide up. Every provider
 * bills the window as a whole; the split is the app's best reading of what
 * occupies it, so the four parts always add up to `used`.
 */
export type ContextBreakdown = {
  system: number;
  tools: number;
  files: number;
  chat: number;
};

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
  /** Provider-reported split of the window, when one is available. */
  breakdown?: Partial<ContextBreakdown>;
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

/** Lower-case chrome count: 172k, 8k, 1.2m. Matches the context card's voice. */
export function formatTokensShort(count: number): string {
  return formatTokens(count).replace(/K$/, "k").replace(/M$/, "m");
}

/** The fixed prompt overhead, as a share of the window, that most harnesses send. */
const SYSTEM_WINDOW_SHARE = 0.04;
const TOOLS_WINDOW_SHARE = 0.07;

/** Tool kinds whose payload lands in the context as file content. */
const FILE_TOOL_KINDS = new Set([
  "read",
  "read_file",
  "write",
  "write_file",
  "edit",
  "edit_file",
  "multiedit",
  "apply_patch",
  "patch",
  "search",
  "grep",
  "glob",
  "list",
  "ls",
  "view",
]);

function wholeTokens(value: number | undefined): number {
  if (value == null || !Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value);
}

/** User turns that actually entered the transcript; drafts and hidden prompts do not count. */
export function countContextTurns(blocks: readonly Block[] | undefined): number {
  if (!blocks) return 0;
  let turns = 0;
  for (const block of blocks) {
    if (block.internal || block.draft) continue;
    if (block.role === "user") turns += 1;
  }
  return turns;
}

/** File-content tokens visible in the transcript, at the usual four characters per token. */
function fileTokensFromBlocks(blocks: readonly Block[] | undefined): number {
  if (!blocks) return 0;
  let characters = 0;
  for (const block of blocks) {
    if (block.internal || block.draft || block.role !== "tool") continue;
    const kind = (block.tool?.kind ?? "").toLowerCase();
    const touchesFiles =
      FILE_TOOL_KINDS.has(kind) || (block.tool?.paths?.length ?? 0) > 0;
    if (!touchesFiles) continue;
    characters += (block.text?.length ?? 0) + (block.tool?.detail?.length ?? 0);
  }
  return Math.ceil(characters / 4);
}

/**
 * Split the used window into the four buckets the context card shows.
 *
 * A provider-reported breakdown wins. Otherwise the fixed system/tool prompt
 * overhead is estimated from the window, file content is measured from file
 * tool payloads, and the conversation takes whatever remains. The parts always
 * add up to `used`, so the bar and the legend never disagree.
 */
export function contextBreakdown(
  usage: ContextUsage | undefined,
  blocks?: readonly Block[],
): ContextBreakdown | null {
  if (
    !usage ||
    !usage.window ||
    usage.window <= 0 ||
    !Number.isFinite(usage.used) ||
    usage.used < 0
  ) {
    return null;
  }
  const used = Math.round(usage.used);
  if (used === 0) return { system: 0, tools: 0, files: 0, chat: 0 };

  if (usage.breakdown) {
    let system = wholeTokens(usage.breakdown.system);
    let tools = wholeTokens(usage.breakdown.tools);
    let files = wholeTokens(usage.breakdown.files);
    const fixed = system + tools + files;
    if (fixed > used) {
      const scale = used / fixed;
      system = Math.floor(system * scale);
      tools = Math.floor(tools * scale);
      files = Math.max(0, used - system - tools);
    }
    return {
      system,
      tools,
      files,
      chat: Math.max(0, used - system - tools - files),
    };
  }

  const system = Math.min(Math.round(usage.window * SYSTEM_WINDOW_SHARE), used);
  const tools = Math.min(
    Math.round(usage.window * TOOLS_WINDOW_SHARE),
    Math.max(0, used - system),
  );
  const afterOverhead = Math.max(0, used - system - tools);
  const files = Math.min(fileTokensFromBlocks(blocks), afterOverhead);
  return {
    system,
    tools,
    files,
    chat: afterOverhead - files,
  };
}

/**
 * How many full turns the remaining window buys at the session's average
 * burn per user turn. Null until at least one turn has been recorded.
 */
export function estimateTurnsLeft(
  used: number,
  window: number | undefined,
  turns: number,
): number | null {
  if (
    !window ||
    window <= 0 ||
    !Number.isFinite(used) ||
    used <= 0 ||
    !Number.isFinite(turns) ||
    turns <= 0
  ) {
    return null;
  }
  const remaining = Math.max(0, window - used);
  if (remaining <= 0) return 0;
  const perTurn = used / turns;
  return Math.max(0, Math.round(remaining / perTurn));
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
