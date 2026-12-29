import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Block, Session, TurnMetrics } from "../../sessions/model/session";
import { estimateTurnCostUsd } from "./teammateSpend";
import type { TeammateTask } from "./types";

export type TraceSpanKind = "model" | "tool" | "waiting" | "handoff";

export type TraceSpan = {
  readonly spanId: string;
  readonly rootId: string;
  readonly parentSpanId?: string | null | undefined;
  readonly teammateId: string;
  readonly kind: TraceSpanKind;
  readonly label: string;
  readonly startedAt: number;
  readonly endedAt?: number | null | undefined;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedTokens: number;
  readonly costUsd: number;
  readonly failed: boolean;
  readonly estimated?: boolean | undefined;
};

export type TraceRollup = {
  readonly startMs: number;
  readonly endMs: number;
  readonly totalDurationMs: number;
  readonly totalCostUsd: number;
  readonly totalInputTokens: number;
  readonly totalOutputTokens: number;
  readonly totalCachedTokens: number;
  readonly failedCount: number;
  readonly hasEstimated: boolean;
};

export type ResolvedTurnTraceMetrics = {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedTokens: number;
  readonly costUsd: number;
  readonly estimated: boolean;
};

function isFiniteNonNeg(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function resolveTurnTraceMetrics(input: {
  readonly turnMetrics?: TurnMetrics | undefined;
  readonly model?: string | undefined;
  readonly contextUsed?: number | undefined;
  readonly preContextUsed?: number | undefined;
  readonly contextCacheReadTokens?: number | undefined;
  readonly promptText?: string | undefined;
  readonly assistantText?: string | undefined;
}): ResolvedTurnTraceMetrics {
  const tm = input.turnMetrics;
  const hasRealInput = isFiniteNonNeg(tm?.inputTokens);
  const hasRealOutput = isFiniteNonNeg(tm?.outputTokens);
  const hasRealCost = isFiniteNonNeg(tm?.reportedCostUsd);
  const hasContextUsed = isFiniteNonNeg(input.contextUsed);
  const preUsed = isFiniteNonNeg(input.preContextUsed) ? input.preContextUsed : 0;

  const inputTokens = hasRealInput
    ? Math.round(tm!.inputTokens!)
    : hasContextUsed
      ? Math.max(0, Math.round(input.contextUsed! - preUsed))
      : Math.max(0, Math.round((input.promptText ?? "").trim().length / 4));

  const trimmedReply = (input.assistantText ?? "").trim();
  const outputTokens = hasRealOutput
    ? Math.round(tm!.outputTokens!)
    : trimmedReply.length > 0
      ? Math.max(1, Math.round(input.assistantText!.length / 4))
      : 0;

  const cachedTokens = isFiniteNonNeg(tm?.cacheReadTokens)
    ? Math.round(tm!.cacheReadTokens!)
    : isFiniteNonNeg(input.contextCacheReadTokens)
      ? Math.round(input.contextCacheReadTokens!)
      : 0;

  const costUsd = hasRealCost
    ? Number(tm!.reportedCostUsd!.toFixed(6))
    : input.model
      ? estimateTurnCostUsd({
          model: input.model,
          inputTokens,
          outputTokens,
          cacheReadTokens: cachedTokens,
        })
      : 0;

  const estimated = !(hasRealInput && hasRealOutput);

  return {
    inputTokens,
    outputTokens,
    cachedTokens,
    costUsd,
    estimated,
  };
}

export function computeTraceRollup(spans: readonly TraceSpan[]): TraceRollup {
  if (spans.length === 0) {
    return {
      startMs: 0,
      endMs: 0,
      totalDurationMs: 0,
      totalCostUsd: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCachedTokens: 0,
      failedCount: 0,
      hasEstimated: false,
    };
  }
  let startMs = Infinity;
  let endMs = 0;
  let totalCostUsd = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCachedTokens = 0;
  let failedCount = 0;
  let hasEstimated = false;
  for (const sp of spans) {
    if (sp.startedAt < startMs) startMs = sp.startedAt;
    const ended = sp.endedAt ?? sp.startedAt;
    if (ended > endMs) endMs = ended;
    totalCostUsd += sp.costUsd;
    totalInputTokens += sp.inputTokens;
    totalOutputTokens += sp.outputTokens;
    totalCachedTokens += sp.cachedTokens;
    if (sp.failed) failedCount += 1;
    if (sp.estimated) hasEstimated = true;
  }
  return {
    startMs,
    endMs,
    totalDurationMs: Math.max(0, endMs - startMs),
    totalCostUsd,
    totalInputTokens,
    totalOutputTokens,
    totalCachedTokens,
    failedCount,
    hasEstimated,
  };
}

export function stepReplayTime(
  currentMs: number,
  startMs: number,
  endMs: number,
  deltaMs: number,
  speed: 1 | 2 | 5 | 10,
): number {
  if (endMs <= startMs) return startMs;
  return Math.min(endMs, Math.max(startMs, currentMs + deltaMs * speed));
}

function realBlockStart(block: Block): number | null {
  if (isFiniteNonNeg(block.startedAt) && block.startedAt > 0) return block.startedAt;
  if (isFiniteNonNeg(block.sentAt) && block.sentAt > 0) return block.sentAt;
  return null;
}

function realBlockEnd(block: Block, start: number): number | null {
  if (isFiniteNonNeg(block.durationMs)) {
    return start + Math.round(block.durationMs);
  }
  if (
    isFiniteNonNeg(block.startedAt) &&
    isFiniteNonNeg(block.sentAt) &&
    block.sentAt >= block.startedAt
  ) {
    return block.sentAt;
  }
  return null;
}

export function deriveTraceSpansFromSession(
  task: TeammateTask,
  session: Session | undefined,
): TraceSpan[] {
  const baseStart = task.progress?.startedAt ?? task.createdAt;
  const terminal =
    task.state === "completed" || task.state === "failed" || task.state === "cancelled";
  const baseEnd = task.progress?.endedAt ?? (terminal ? task.updatedAt : null);
  const spans: TraceSpan[] = [
    {
      spanId: `root-${task.taskId}`,
      rootId: task.taskId,
      parentSpanId: null,
      teammateId: task.teammateId,
      kind: "handoff",
      label: task.title,
      startedAt: baseStart,
      endedAt: baseEnd,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      costUsd: 0,
      failed: task.state === "failed",
      estimated: false,
    },
  ];
  if (!session) return spans;
  let activeUserBlock: Block | undefined;
  let consumedTurnMetrics = false;

  for (const block of session.blocks) {
    if (block.role === "user" && !block.draft && !block.internal) {
      activeUserBlock = block;
      consumedTurnMetrics = false;
      continue;
    }
    const start = realBlockStart(block);
    if (start === null) continue;
    const end = realBlockEnd(block, start);

    if (block.tool) {
      spans.push({
        spanId: `sp-${block.id}`,
        rootId: task.taskId,
        parentSpanId: `root-${task.taskId}`,
        teammateId: task.teammateId,
        kind: "tool",
        label: block.tool.title || block.tool.kind || "Tool call",
        startedAt: start,
        endedAt: block.tool.status === "running" ? null : end,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        failed: block.tool.status === "error",
        estimated: false,
      });
    } else if (block.approval) {
      spans.push({
        spanId: `sp-${block.id}`,
        rootId: task.taskId,
        parentSpanId: `root-${task.taskId}`,
        teammateId: task.teammateId,
        kind: "waiting",
        label: `Approval #${block.approval.requestId}`,
        startedAt: start,
        endedAt: block.approval.decided ? end : null,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        failed:
          block.approval.decided === "deny" || block.approval.decided === "cancelled",
        estimated: false,
      });
    } else if (block.role === "assistant" && !block.internal && block.text.trim()) {
      const tm = (!consumedTurnMetrics ? activeUserBlock?.turnMetrics : undefined) ?? block.turnMetrics;
      const hasAnyTurnMetrics =
        tm != null &&
        (isFiniteNonNeg(tm.inputTokens) ||
          isFiniteNonNeg(tm.outputTokens) ||
          isFiniteNonNeg(tm.cacheReadTokens) ||
          isFiniteNonNeg(tm.reportedCostUsd));
      const metrics = hasAnyTurnMetrics
        ? resolveTurnTraceMetrics({
            turnMetrics: tm,
            model: session.model,
            promptText: activeUserBlock?.text,
            assistantText: block.text,
          })
        : {
            inputTokens: 0,
            outputTokens: 0,
            cachedTokens: 0,
            costUsd: 0,
            estimated: false,
          };
      if (hasAnyTurnMetrics) consumedTurnMetrics = true;
      spans.push({
        spanId: `sp-${block.id}`,
        rootId: task.taskId,
        parentSpanId: `root-${task.taskId}`,
        teammateId: task.teammateId,
        kind: "model",
        label: block.text.trim().slice(0, 72),
        startedAt: start,
        endedAt: end,
        inputTokens: metrics.inputTokens,
        outputTokens: metrics.outputTokens,
        cachedTokens: metrics.cachedTokens,
        costUsd: metrics.costUsd,
        failed: false,
        estimated: metrics.estimated,
      });
    }
  }
  return spans;
}

export async function loadTraceSpans(rootId: string): Promise<TraceSpan[]> {
  if (!isTauri()) return [];
  try {
    return await invoke<TraceSpan[]>("teammates_trace_list", { rootId });
  } catch {
    return [];
  }
}

export async function recordTraceSpan(span: TraceSpan): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke("teammates_trace_record", {
      span: {
        ...span,
        estimated: Boolean(span.estimated),
      },
    });
  } catch {
  }
}
