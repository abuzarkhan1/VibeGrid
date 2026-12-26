import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Session } from "../../sessions/model/session";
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
};

export type TraceRollup = {
  readonly startMs: number;
  readonly endMs: number;
  readonly totalDurationMs: number;
  readonly totalCostUsd: number;
  readonly totalInputTokens: number;
  readonly totalOutputTokens: number;
  readonly failedCount: number;
};

export function computeTraceRollup(spans: readonly TraceSpan[]): TraceRollup {
  if (spans.length === 0) {
    return {
      startMs: 0,
      endMs: 0,
      totalDurationMs: 0,
      totalCostUsd: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      failedCount: 0,
    };
  }
  let startMs = Infinity;
  let endMs = 0;
  let totalCostUsd = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let failedCount = 0;
  for (const sp of spans) {
    if (sp.startedAt < startMs) startMs = sp.startedAt;
    const ended = sp.endedAt ?? sp.startedAt;
    if (ended > endMs) endMs = ended;
    totalCostUsd += sp.costUsd;
    totalInputTokens += sp.inputTokens;
    totalOutputTokens += sp.outputTokens;
    if (sp.failed) failedCount += 1;
  }
  return {
    startMs,
    endMs,
    totalDurationMs: Math.max(0, endMs - startMs),
    totalCostUsd,
    totalInputTokens,
    totalOutputTokens,
    failedCount,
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

export function deriveTraceSpansFromSession(
  task: TeammateTask,
  session: Session | undefined,
): TraceSpan[] {
  const baseStart = task.progress?.startedAt ?? task.createdAt;
  const baseEnd = task.progress?.endedAt ?? task.updatedAt;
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
    },
  ];
  if (!session) return spans;
  let cursor = baseStart;
  for (const block of session.blocks) {
    const start = block.startedAt ?? block.sentAt ?? cursor;
    const end = Math.max(start + 150, block.sentAt ?? start + 400);
    cursor = end;
    if (block.tool) {
      spans.push({
        spanId: `sp-${block.id}`,
        rootId: task.taskId,
        parentSpanId: `root-${task.taskId}`,
        teammateId: task.teammateId,
        kind: "tool",
        label: block.tool.title || block.tool.kind || "Tool call",
        startedAt: start,
        endedAt: end,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        failed: block.tool.status === "error",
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
        endedAt: end,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        failed: false,
      });
    } else if (block.role === "assistant" && block.text.trim()) {
      spans.push({
        spanId: `sp-${block.id}`,
        rootId: task.taskId,
        parentSpanId: `root-${task.taskId}`,
        teammateId: task.teammateId,
        kind: "model",
        label: block.text.trim().slice(0, 72),
        startedAt: start,
        endedAt: end,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        failed: false,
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
    await invoke("teammates_trace_record", { span });
  } catch {
  }
}
