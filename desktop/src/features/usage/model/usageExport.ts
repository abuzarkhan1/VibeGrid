import { modelCost, turnCost } from "./usageCost";
import type { ModelRow, TurnUsageRow, UsageFilter } from "./usageApi";
import type { SeriesGranularity, UsageSnapshot } from "./usageData";

export type UsageExportMeta = {
  generatedAt: number;
  from: number | null;
  to: number | null;
  tzOffsetMinutes: number;
  granularity: SeriesGranularity;
  filters: UsageFilter;
};

const CSV_COLUMNS = [
  "provider",
  "model",
  "input_tokens",
  "output_tokens",
  "cache_read_tokens",
  "cache_write_tokens",
  "total_tokens",
  "turns",
  "turns_without_tokens",
  "avg_tokens_per_second",
  "last_used",
  "estimated_cost_usd",
  "reported_cost_usd",
] as const;

function csvField(value: string): string {
  return /["\n\r,]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function numberField(value: number): string {
  return String(Math.round(value));
}

function decimalField(value: number): string {
  return String(Number(value.toFixed(2)));
}

function costField(value: number | null): string {
  return value == null ? "" : String(Number(value.toFixed(6)));
}

/** Blank when a provider did not report spend, never a claimed $0.00. */
function reportedField(value: number): string {
  return value > 0 ? costField(value) : "";
}

export function usageExportCsv(rows: ModelRow[]): string {
  const lines = [CSV_COLUMNS.join(",")];
  for (const row of rows) {
    const cost = modelCost(row);
    lines.push(
      [
        csvField(row.provider),
        csvField(row.modelId),
        numberField(cost.tokens.input),
        numberField(cost.tokens.output),
        numberField(cost.tokens.cacheRead),
        numberField(cost.tokens.cacheWrite),
        numberField(row.totals.total),
        numberField(row.totals.turns),
        numberField(row.totals.usageNotReported),
        decimalField(row.avgTokensPerSecond),
        new Date(row.lastUsed).toISOString(),
        costField(cost.estimatedCostUsd),
        reportedField(cost.reportedCostUsd),
      ].join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}

function isoOrNull(value: number | null): string | null {
  return value == null ? null : new Date(value).toISOString();
}

export function usageExportJson(
  snapshot: UsageSnapshot,
  meta: UsageExportMeta,
): string {
  return JSON.stringify(
    {
      app: "VibeGrid",
      generatedAt: new Date(meta.generatedAt).toISOString(),
      currency: "USD",
      tzOffsetMinutes: meta.tzOffsetMinutes,
      granularity: meta.granularity,
      filters: meta.filters,
      range: {
        from: isoOrNull(meta.from),
        to: isoOrNull(meta.to),
      },
      notes: [
        "Tokens and turns come from the local turn log.",
        "Estimated costs are API list-price equivalents, not billed spend.",
        "Provider-reported cost is 0 when a provider does not report spend.",
      ],
      providers: snapshot.providerRows,
      series: snapshot.seriesRows,
      models: snapshot.modelRows,
      turns: snapshot.turnRows,
      costSeries: snapshot.costRows,
      topSessions: snapshot.topSessions,
      topProjects: snapshot.topProjects,
      heatmap: {
        day: snapshot.dayCells,
        hour: snapshot.hourCells,
      },
    },
    null,
    2,
  );
}

export function usageExportFileName(
  meta: UsageExportMeta,
  extension: "csv" | "json",
  scope: "summary" | "turns" = "summary",
): string {
  const date = new Date(meta.generatedAt).toISOString().slice(0, 10);
  return scope === "turns"
    ? `vibegrid-usage-turns-${date}.${extension}`
    : `vibegrid-usage-${date}.${extension}`;
}

const TURN_CSV_COLUMNS = [
  "started_at",
  "provider",
  "model",
  "session_id",
  "session_title",
  "project",
  "duration_ms",
  "tokens_per_second",
  "input_tokens",
  "output_tokens",
  "cache_read_tokens",
  "cache_write_tokens",
  "total_tokens",
  "cache_hit_percent",
  "estimated_cost_usd",
  "reported_cost_usd",
  "attribution",
] as const;

export function usageTurnsExportCsv(rows: TurnUsageRow[]): string {
  const lines = [TURN_CSV_COLUMNS.join(",")];
  for (const row of rows) {
    const { estimatedCostUsd: estimated } = turnCost(row);
    lines.push(
      [
        new Date(row.startedAt).toISOString(),
        csvField(row.provider),
        csvField(row.modelId),
        csvField(row.sessionId),
        csvField(row.sessionTitle ?? ""),
        csvField(row.project ?? ""),
        row.durationMs != null ? numberField(row.durationMs) : "",
        row.tokensPerSecond > 0 ? decimalField(row.tokensPerSecond) : "",
        numberField(row.inputTokens),
        numberField(row.outputTokens),
        numberField(row.cacheReadTokens),
        numberField(row.cacheWriteTokens),
        numberField(row.totalTokens),
        row.cacheHit != null ? decimalField(row.cacheHit) : "",
        costField(estimated),
        reportedField(row.reportedCostUsd ?? 0),
        csvField(row.attribution),
      ].join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}
