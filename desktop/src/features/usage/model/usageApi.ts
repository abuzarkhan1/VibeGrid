import { invoke } from "@tauri-apps/api/core";

export type UsageFilter = {
  providers?: string[];
  models?: string[];
  from?: number | null;
  to?: number | null;
};

export type UsageTotals = {
  turns: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
  usageNotReported: number;
  reportedCost: number;
};

export type HeatmapCell = {
  date: string;
  hour: number | null;
  turns: number;
  input: number;
  output: number;
  cached: number;
  total: number;
  usageNotReported: number;
  value: number;
};

export type BreakdownRow = {
  key: string;
  provider?: string;
  modelId?: string;
  totals: UsageTotals;
  durationMs?: number;
};

export type TopRow = {
  key: string;
  project?: string;
  totals: UsageTotals;
  durationMs?: number;
  modelId?: string;
  provider?: string;
  lastActive?: number;
};

export type ModelRow = {
  provider: string;
  modelId: string;
  totals: UsageTotals;
  avgTokensPerSecond: number;
  lastUsed: number;
};

export type ModelSeriesRow = {
  bucket: string;
  provider: string;
  modelId: string;
  totals: UsageTotals;
};

export type TurnUsageRow = {
  source: string;
  sessionId: string;
  sessionTitle?: string;
  blockId: string;
  provider: string;
  modelId: string;
  accountId?: string;
  startedAt: number;
  durationMs?: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  cacheHit?: number;
  tokensPerSecond: number;
  reportedCostUsd?: number;
  project?: string;
  usageReported: boolean;
  attribution: string;
};

export type QuotaWindowInput = {
  key: string;
  minutes: number | null;
  usedPercent: number;
  resetsAt: number | null;
};

export type QuotaSnapshotInput = {
  provider: string;
  accountId: string;
  source: string;
  capturedAt: number;
  windows: QuotaWindowInput[];
};

export type QuotaSeriesFilter = {
  provider: string;
  accountId: string;
  windowKey: string;
  from: number | null;
  to: number | null;
};

export type QuotaPoint = {
  capturedAt: number;
  usedPercent: number;
  resetsAt: number | null;
};

export type BackfillStatus = {
  state: "idle" | "running" | "complete" | "failed" | string;
  processed: number;
  total: number;
  startedAt?: number;
  finishedAt?: number;
  error?: string;
};

export type HeatmapBucket = "day" | "hour";
export type HeatmapMetric = "turns" | "input" | "output" | "cached" | "total";
export type BreakdownGroup = "provider" | "model" | "day" | "week" | "month";
export type TopKind = "sessions" | "projects";

/** Rust buckets local dates with a minutes-east-of-UTC offset. */
export function localTzOffsetMinutes(date = new Date()): number {
  const inverted = date.getTimezoneOffset();
  return Number.isFinite(inverted) ? -inverted : 0;
}

export function usageQueryHeatmap(
  filters: UsageFilter,
  tzOffsetMinutes: number,
  bucket: HeatmapBucket,
  metric: HeatmapMetric,
): Promise<HeatmapCell[]> {
  return invoke("usage_query_heatmap", {
    filters,
    tzOffsetMinutes,
    bucket,
    metric,
  });
}

export function usageQueryBreakdown(
  filters: UsageFilter,
  groupBy: BreakdownGroup,
  tzOffsetMinutes: number,
): Promise<BreakdownRow[]> {
  return invoke("usage_query_breakdown", {
    filters,
    groupBy,
    tzOffsetMinutes,
  });
}

export function usageQueryTop(
  filters: UsageFilter,
  kind: TopKind,
  limit: number,
): Promise<TopRow[]> {
  return invoke("usage_query_top", { filters, kind, limit });
}

export function usageQueryModels(filters: UsageFilter): Promise<ModelRow[]> {
  return invoke("usage_query_models", { filters });
}

export function usageQueryModelSeries(
  filters: UsageFilter,
  tzOffsetMinutes: number,
  bucket: "day" | "week" | "month",
): Promise<ModelSeriesRow[]> {
  return invoke("usage_query_model_series", {
    filters,
    tzOffsetMinutes,
    bucket,
  });
}

export function usageQueryTurns(
  filters: UsageFilter,
  limit = 200,
): Promise<TurnUsageRow[]> {
  return invoke("usage_query_turns", { filters, limit });
}

export function usageBackfillStatus(): Promise<BackfillStatus> {
  return invoke("usage_backfill_status");
}

export function usageClearHistory(): Promise<number> {
  return invoke("usage_clear_history");
}

/** Deduped, retention-pruned samples for the quota trend. */
export function quotaRecordSnapshots(
  snapshots: QuotaSnapshotInput[],
): Promise<number> {
  return invoke("quota_record_snapshots", { snapshots });
}

export function quotaQuerySeries(filter: QuotaSeriesFilter): Promise<QuotaPoint[]> {
  return invoke("quota_query_series", { filter });
}
