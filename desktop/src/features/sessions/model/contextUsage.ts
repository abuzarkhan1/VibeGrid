import type { Block } from "./session";
import type { CacheObservation } from "./claudeCache";

export type ContextBreakdown = {
  system: number;
  tools: number;
  files: number;
  chat: number;
};

export type ContextUsage = {
  used: number;
  window?: number;
  cache?: CacheObservation;
  breakdown?: Partial<ContextBreakdown>;
};

export function contextRatio(usage: ContextUsage | undefined): number | null {
  if (!usage || !usage.window || usage.window <= 0) return null;
  if (!Number.isFinite(usage.used) || usage.used < 0) return null;
  return Math.min(1, usage.used / usage.window);
}

export function contextPercent(usage: ContextUsage | undefined): number | null {
  const ratio = contextRatio(usage);
  if (ratio === null) return null;
  return Math.round(ratio * 100);
}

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

export function formatTokensShort(count: number): string {
  return formatTokens(count).replace(/K$/, "k").replace(/M$/, "m");
}

const SYSTEM_WINDOW_SHARE = 0.04;
const TOOLS_WINDOW_SHARE = 0.07;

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

export function countContextTurns(blocks: readonly Block[] | undefined): number {
  if (!blocks) return 0;
  let turns = 0;
  for (const block of blocks) {
    if (block.internal || block.draft) continue;
    if (block.role === "user") turns += 1;
  }
  return turns;
}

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

// EXTERNAL(Claude CLI): Claude CLI splits context metrics across stream messages, reporting the
// context `window` size only on the final turn `result` event after initial token usage has
// already arrived.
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

export function dropContextWindow(
  usage: ContextUsage | undefined,
): ContextUsage | undefined {
  if (!usage) return undefined;
  return { used: usage.used };
}

export type ContextWarningLevel = "warn" | "full";

export const CONTEXT_WARN_RATIO = 0.75;

export const CONTEXT_FULL_RATIO = 0.9;

export function contextWarningLevel(
  usage: ContextUsage | undefined,
): ContextWarningLevel | null {
  const ratio = contextRatio(usage);
  if (ratio === null) return null;
  if (ratio >= CONTEXT_FULL_RATIO) return "full";
  if (ratio >= CONTEXT_WARN_RATIO) return "warn";
  return null;
}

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
