import type { BuiltinSkill } from "../../skills/model/skills";
import {
  contextPercent,
  contextRatio,
  contextWarningLevel,
  formatTokens,
  type ContextUsage,
  type ContextWarningLevel,
} from "./contextUsage";
import { addCredits } from "./credits";
import type { Block } from "./session";

export const CONTEXT_COMMAND: BuiltinSkill = {
  kind: "builtin",
  name: "context",
  invocation: "context",
  description: "Inspect context window, token, and prompt cache usage.",
  scope: "builtin",
  source: "vibegrid",
};

export function isContextCommand(text: string): boolean {
  return /^\s*\/context\s*$/i.test(text);
}

export type SessionContextSummary = {
  usedTokens: number;
  windowTokens: number | null;
  percentUsed: number | null;
  ratio: number | null;
  warningLevel: ContextWarningLevel | null;
  userTurns: number;
  assistantBlocks: number;
  toolCalls: number;
  reasoningBlocks: number;
  recordedInputTokens: number;
  recordedOutputTokens: number;
  recordedCacheReadTokens: number;
  recordedCacheWriteTokens: number;
  recordedCostUsd: number;
  recordedCredits: number;
  hasRecordedMetrics: boolean;
  windowLabel: string;
};

export function summarizeSessionContextUsage(input: {
  context?: ContextUsage;
  blocks?: readonly Block[];
}): SessionContextSummary {
  const { context, blocks = [] } = input;
  const ratio = contextRatio(context);
  const percentUsed = contextPercent(context);
  const warningLevel = contextWarningLevel(context);
  const usedTokens = context?.used ?? 0;
  const windowTokens = context?.window && context.window > 0 ? context.window : null;

  let userTurns = 0;
  let assistantBlocks = 0;
  let toolCalls = 0;
  let reasoningBlocks = 0;
  let recordedInputTokens = 0;
  let recordedOutputTokens = 0;
  let recordedCacheReadTokens = 0;
  let recordedCacheWriteTokens = 0;
  let recordedCostUsd = 0;
  let recordedCredits = 0;
  let hasRecordedMetrics = false;

  for (const block of blocks) {
    if (block.internal || block.draft) continue;
    if (block.role === "user") {
      userTurns += 1;
      const metrics = block.turnMetrics;
      if (metrics) {
        if (metrics.inputTokens != null) {
          recordedInputTokens += metrics.inputTokens;
          hasRecordedMetrics = true;
        }
        if (metrics.outputTokens != null) {
          recordedOutputTokens += metrics.outputTokens;
          hasRecordedMetrics = true;
        }
        if (metrics.cacheReadTokens != null) {
          recordedCacheReadTokens += metrics.cacheReadTokens;
          hasRecordedMetrics = true;
        }
        if (metrics.cacheWriteTokens != null) {
          recordedCacheWriteTokens += metrics.cacheWriteTokens;
          hasRecordedMetrics = true;
        }
        if (metrics.reportedCostUsd != null && Number.isFinite(metrics.reportedCostUsd)) {
          recordedCostUsd += metrics.reportedCostUsd;
          hasRecordedMetrics = true;
        }
        if (metrics.credits != null) {
          recordedCredits = addCredits(recordedCredits, metrics.credits);
        }
      }
    } else if (block.role === "assistant") {
      assistantBlocks += 1;
    } else if (block.role === "tool") {
      toolCalls += 1;
    } else if (block.role === "reasoning") {
      reasoningBlocks += 1;
    }
  }

  const windowLabel =
    windowTokens !== null
      ? `${formatTokens(usedTokens)} / ${formatTokens(windowTokens)} tokens`
      : usedTokens > 0
        ? `${formatTokens(usedTokens)} tokens (model window not reported)`
        : "No context usage reported yet";

  return {
    usedTokens,
    windowTokens,
    percentUsed,
    ratio,
    warningLevel,
    userTurns,
    assistantBlocks,
    toolCalls,
    reasoningBlocks,
    recordedInputTokens,
    recordedOutputTokens,
    recordedCacheReadTokens,
    recordedCacheWriteTokens,
    recordedCostUsd,
    recordedCredits,
    hasRecordedMetrics,
    windowLabel,
  };
}
