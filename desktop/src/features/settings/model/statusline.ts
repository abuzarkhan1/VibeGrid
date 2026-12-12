import { useSyncExternalStore } from "react";
import { displayPath } from "../../../shared/lib/paths";
import { contextPercent, formatTokens, type ContextUsage } from "../../sessions/model/contextUsage";
import { HARNESS_TITLE, type Block, type HarnessId, type RuntimeMode } from "../../sessions/model/session";

const CUSTOM_STATUSLINE_KEY = "vibegrid.customStatusline";
export const CUSTOM_STATUSLINE_CHANGE_EVENT = "vibegrid:customstatuslinechange";
export const CUSTOM_STATUSLINE_MAX = 160;
export const CUSTOM_STATUSLINE_DEFAULT_PRESET =
  "{provider} · {model} · {branch} · {context}";

export const STATUSLINE_PRESETS: { label: string; template: string }[] = [
  { label: "Off", template: "" },
  { label: "Compact", template: "{provider} · {model} · {branch}" },
  { label: "Metrics", template: "{provider} · {model} · {context} · {turns}t" },
  { label: "Full", template: "{provider} · {model} · {branch} · {project} · {context} · {cost}" },
];

export const STATUSLINE_TOKENS = [
  "{provider}",
  "{model}",
  "{branch}",
  "{project}",
  "{cwd}",
  "{context}",
  "{turns}",
  "{tokens}",
  "{cost}",
  "{mode}",
] as const;

let unsavedStatusline: string | null = null;

export function loadCustomStatusline(): string {
  if (unsavedStatusline !== null) return unsavedStatusline;
  try {
    return localStorage.getItem(CUSTOM_STATUSLINE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveCustomStatusline(template: string): string {
  const next = template.slice(0, CUSTOM_STATUSLINE_MAX);
  try {
    if (next) localStorage.setItem(CUSTOM_STATUSLINE_KEY, next);
    else localStorage.removeItem(CUSTOM_STATUSLINE_KEY);
    unsavedStatusline =
      (localStorage.getItem(CUSTOM_STATUSLINE_KEY) ?? "") === next ? null : next;
  } catch {
    unsavedStatusline = next;
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<string>(CUSTOM_STATUSLINE_CHANGE_EVENT, { detail: next }),
    );
  }
  return next;
}

export function subscribeCustomStatusline(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key !== CUSTOM_STATUSLINE_KEY && event.key !== null) return;
    unsavedStatusline = null;
    onStoreChange();
  };
  window.addEventListener(CUSTOM_STATUSLINE_CHANGE_EVENT, onStoreChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CUSTOM_STATUSLINE_CHANGE_EVENT, onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function useCustomStatusline(): string {
  return useSyncExternalStore(
    subscribeCustomStatusline,
    loadCustomStatusline,
    () => "",
  );
}

export type StatuslineContext = {
  harness?: HarnessId;
  model?: string;
  branch?: string;
  cwd?: string;
  runtimeMode?: RuntimeMode;
  context?: ContextUsage;
  blocks?: readonly Block[];
};

function shortProjectName(cwd: string | undefined): string {
  if (!cwd) return "";
  const formatted = displayPath(cwd).replace(/[\\/]+$/, "");
  const parts = formatted.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? formatted;
}

function summarizeBlocks(blocks: readonly Block[] | undefined) {
  let turns = 0;
  let totalTokens = 0;
  let totalCost = 0;
  for (const block of blocks ?? []) {
    if (block.role !== "user" || block.internal || block.draft) continue;
    turns += 1;
    const m = block.turnMetrics;
    if (!m) continue;
    totalTokens +=
      (m.inputTokens ?? 0) +
      (m.outputTokens ?? 0) +
      (m.cacheReadTokens ?? 0) +
      (m.cacheWriteTokens ?? 0);
    if (m.reportedCostUsd != null && Number.isFinite(m.reportedCostUsd)) {
      totalCost += m.reportedCostUsd;
    }
  }
  return { turns, totalTokens, totalCost };
}

/**
 * Evaluate a user-defined statusline template against the active session.
 * Empty tokens and adjacent separators (` · `, ` | `, ` / `, ` - `) collapse
 * cleanly so incomplete metadata never leaves trailing punctuation.
 */
export function formatCustomStatusline(
  template: string,
  ctx: StatuslineContext,
): string {
  const trimmed = template.trim();
  if (!trimmed) return "";

  const pct = contextPercent(ctx.context);
  const contextText =
    pct !== null
      ? `${pct}%`
      : ctx.context?.used
        ? formatTokens(ctx.context.used)
        : "";
  const { turns, totalTokens, totalCost } = summarizeBlocks(ctx.blocks);

  const values: Record<string, string> = {
    provider: ctx.harness ? HARNESS_TITLE[ctx.harness] : "",
    model: ctx.model?.trim() ?? "",
    branch: ctx.branch?.trim() ?? "",
    project: shortProjectName(ctx.cwd),
    cwd: ctx.cwd ? displayPath(ctx.cwd) : "",
    context: contextText,
    turns: ctx.blocks ? String(turns) : "",
    tokens: totalTokens > 0 ? formatTokens(totalTokens) : "",
    cost: totalCost > 0 ? `$${totalCost.toFixed(totalCost >= 1 ? 2 : 4)}` : "",
    mode: ctx.runtimeMode ?? "",
  };

  const EMPTY = "\0";
  let output = trimmed.replace(/\{([a-z]+)\}/gi, (whole, key: string) => {
    const normalized = key.toLowerCase();
    if (!(normalized in values)) return whole;
    const val = values[normalized]!;
    return val.length > 0 ? val : EMPTY;
  });

  // Only collapse separator punctuation adjacent to replaced empty tokens so
  // hyphens/slashes inside model IDs, branch names, or paths stay intact.
  const SEP = "(?:·|\\||\\/|—|–|-)";
  let prev = "";
  while (output !== prev) {
    prev = output;
    output = output
      .replace(new RegExp(`^\\s*${EMPTY}\\s*(?:${SEP}\\s*)?`), "")
      .replace(new RegExp(`(?:\\s*${SEP})?\\s*${EMPTY}\\s*$`), "")
      .replace(new RegExp(`\\s*${SEP}\\s*${EMPTY}(?=\\s|$)`, "g"), "")
      .replace(new RegExp(`(?:^|\\s)${EMPTY}\\s*${SEP}\\s*`, "g"), " ")
      .replace(/\0/g, "");
  }

  return output.replace(/\s{2,}/g, " ").trim();
}
