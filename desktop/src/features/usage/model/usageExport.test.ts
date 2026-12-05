import { describe, expect, it } from "vitest";
import type { UsageSnapshot } from "./usageData";
import type { ModelRow, UsageFilter } from "./usageApi";
import {
  usageExportCsv,
  usageExportFileName,
  usageExportJson,
  type UsageExportMeta,
} from "./usageExport";

const meta: UsageExportMeta = {
  generatedAt: Date.UTC(2026, 10, 3, 9, 30),
  from: Date.UTC(2026, 9, 5),
  to: Date.UTC(2026, 10, 3),
  tzOffsetMinutes: 330,
  granularity: "day",
  filters: {
    providers: ["claude"],
    models: [],
    from: Date.UTC(2026, 9, 5),
    to: Date.UTC(2026, 10, 3),
  } satisfies UsageFilter,
};

const TOTALS = {
  turns: 4,
  input: 1_000_000,
  output: 100_000,
  cacheRead: 500_000,
  cacheWrite: 0,
  total: 1_600_000,
  usageNotReported: 0,
  reportedCost: 0,
};

function modelRow(overrides: Partial<ModelRow> = {}): ModelRow {
  return {
    provider: "claude",
    modelId: "claude-sonnet-5-5",
    totals: TOTALS,
    avgTokensPerSecond: 42.5,
    lastUsed: Date.UTC(2026, 10, 1),
    ...overrides,
  };
}

describe("usage export", () => {
  it("writes one CSV row per model with list-price estimates", () => {
    const csv = usageExportCsv([modelRow()]);
    const [header, row] = csv.trimEnd().split("\n");
    expect(header).toBe(
      "provider,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,total_tokens,turns,turns_without_tokens,avg_tokens_per_second,last_used,estimated_cost_usd,reported_cost_usd",
    );
    expect(row).toBe(
      "claude,claude-sonnet-5-5,1000000,100000,500000,0,1600000,4,0,42.5,2026-11-01T00:00:00.000Z,3.05,",
    );
  });

  it("leaves unavailable estimates and unreported cost blank", () => {
    const csv = usageExportCsv([
      modelRow({
        provider: "cursor",
        modelId: "gpt-5",
        totals: { ...TOTALS, reportedCost: 0 },
      }),
    ]);
    expect(csv).toContain(
      "cursor,gpt-5,1000000,100000,500000,0,1600000,4,0,42.5,2026-11-01T00:00:00.000Z,,",
    );
  });

  // The two export buttons are labeled after their payloads: the CSV export
  // is the filtered model rows only; the JSON export carries every section.
  it("scopes CSV to model rows and JSON to the whole snapshot", () => {
    const snapshot: UsageSnapshot = {
      providerRows: [{ key: "claude", provider: "claude", totals: TOTALS }],
      seriesRows: [{ key: "2026-11-01", totals: TOTALS }],
      modelRows: [modelRow()],
      costRows: [],
      topSessions: [],
      topProjects: [],
      dayCells: [
        {
          date: "2026-11-01",
          hour: null,
          turns: 4,
          input: 1_000_000,
          output: 100_000,
          cached: 500_000,
          total: 1_600_000,
          usageNotReported: 0,
          value: 1_600_000,
        },
      ],
      hourCells: [],
    };
    const csv = usageExportCsv(snapshot.modelRows);
    // One CSV row per model; nothing else in the payload.
    // CSV is the model-rows schema, one data row; the series buckets and
    // heatmap live only in the JSON payload.
    expect(csv.trimEnd().split("\n")).toHaveLength(2);
    expect(csv.startsWith("provider,model,")).toBe(true);
    const parsed = JSON.parse(usageExportJson(snapshot, meta));
    expect(parsed.models).toHaveLength(1);
    expect(parsed.series).toHaveLength(1);
    expect(parsed.providers).toHaveLength(1);
    expect(parsed.heatmap.day).toHaveLength(1);
    expect(parsed.topSessions).toEqual([]);
  });

  it("quotes separators, quotes and newlines in model ids", () => {
    const csv = usageExportCsv([
      modelRow({ modelId: 'weird,"model"\nline' }),
    ]);
    expect(csv).toContain('"weird,""model""\nline"');
  });

  it("exports the filtered snapshot as JSON with dated metadata", () => {
    const snapshot: UsageSnapshot = {
      providerRows: [{ key: "claude", provider: "claude", totals: TOTALS }],
      seriesRows: [{ key: "2026-11-01", totals: TOTALS }],
      modelRows: [modelRow()],
      costRows: [
        {
          bucket: "2026-11-01",
          provider: "claude",
          modelId: "claude-sonnet-5-5",
          totals: TOTALS,
        },
      ],
      topSessions: [{ key: "session-1", project: "/repo", totals: TOTALS }],
      topProjects: [{ key: "/repo", totals: TOTALS }],
      dayCells: [],
      hourCells: [],
    };
    const parsed = JSON.parse(usageExportJson(snapshot, meta));
    expect(parsed).toMatchObject({
      app: "VibeGrid",
      generatedAt: "2026-11-03T09:30:00.000Z",
      currency: "USD",
      tzOffsetMinutes: 330,
      granularity: "day",
      filters: { providers: ["claude"], models: [] },
      range: {
        from: "2026-10-05T00:00:00.000Z",
        to: "2026-11-03T00:00:00.000Z",
      },
    });
    expect(parsed.notes).toEqual([
      "Tokens and turns come from the local turn log.",
      "Estimated costs are API list-price equivalents, not billed spend.",
      "Provider-reported cost is 0 when a provider does not report spend.",
    ]);
    expect(parsed.models[0]).toMatchObject({
      provider: "claude",
      modelId: "claude-sonnet-5-5",
      avgTokensPerSecond: 42.5,
    });
    expect(parsed.models[0].totals.input).toBe(1_000_000);
    expect(parsed.providers).toHaveLength(1);
    expect(parsed.topSessions[0].key).toBe("session-1");
    expect(parsed.heatmap).toEqual({ day: [], hour: [] });
  });

  it("names files by the export date", () => {
    expect(usageExportFileName(meta, "csv")).toBe(
      "vibegrid-usage-2026-11-03.csv",
    );
    expect(usageExportFileName(meta, "json")).toBe(
      "vibegrid-usage-2026-11-03.json",
    );
  });
});
