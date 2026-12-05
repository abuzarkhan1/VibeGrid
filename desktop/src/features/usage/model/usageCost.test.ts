import { describe, expect, it } from "vitest";
import type { ModelRow, ModelSeriesRow, UsageTotals } from "./usageApi";
import {
  costSeries,
  modelCost,
  summarizeCosts,
  topCostModels,
} from "./usageCost";

function totals(overrides: Partial<UsageTotals> = {}): UsageTotals {
  const input = overrides.input ?? 0;
  const output = overrides.output ?? 0;
  return {
    turns: 1,
    input,
    output,
    cacheRead: 0,
    cacheWrite: 0,
    total: input + output,
    usageNotReported: 0,
    reportedCost: 0,
    ...overrides,
  };
}

function model(
  provider: string,
  modelId: string,
  overrides: Partial<UsageTotals> = {},
): ModelRow {
  return {
    provider,
    modelId,
    totals: totals(overrides),
    avgTokensPerSecond: 0,
    lastUsed: 0,
  };
}

describe("modelCost", () => {
  it("estimates cost from raw tokens with the resolved list price", () => {
    const cost = modelCost(
      model("claude", "opus-5-5", {
        input: 1_000_000,
        output: 1_000_000,
      }),
    );
    expect(cost.pricing?.nativeId).toBe("claude-opus-5-5");
    expect(cost.estimatedCostUsd).toBeCloseTo(24, 10);
  });

  it("keeps provider-reported cost out of the estimate", () => {
    const cost = modelCost(
      model("claude", "opus-5-5", {
        input: 1_000_000,
        reportedCost: 0.42,
      }),
    );
    expect(cost.estimatedCostUsd).toBeCloseTo(4, 10);
    expect(cost.reportedCostUsd).toBeCloseTo(0.42, 10);
  });

  it("returns no estimate for an unpriced model but keeps its tokens", () => {
    const cost = modelCost(
      model("cursor", "composer-1", {
        input: 120_000,
        output: 30_000,
        total: 150_000,
      }),
    );
    expect(cost.pricing).toBeNull();
    expect(cost.estimatedCostUsd).toBeNull();
    expect(cost.tokens.input).toBe(120_000);
    expect(cost.tokens.output).toBe(30_000);
    expect(cost.totalTokens).toBe(150_000);
  });
});

describe("summarizeCosts", () => {
  it("totals estimates and reported cost in separate columns", () => {
    const summary = summarizeCosts([
      model("claude", "opus-5-5", {
        input: 1_000_000,
        output: 1_000_000,
        reportedCost: 0.5,
      }),
      model("codex", "gpt-5.5", {
        input: 1_000_000,
        output: 1_000_000,
      }),
    ]);
    expect(summary.estimatedTotalUsd).toBeCloseTo(59, 10);
    expect(summary.reportedTotalUsd).toBeCloseTo(0.5, 10);
    expect(summary.reportedModels).toBe(1);
    expect(summary.pricedModels).toBe(2);
    expect(summary.unpricedModels).toBe(0);
    expect(summary.unpricedTokens).toBe(0);
  });

  it("excludes unpriced models from the estimate and reports their tokens", () => {
    const summary = summarizeCosts([
      model("claude", "opus-5-5", { input: 1_000_000 }),
      model("cursor", "composer-1", { input: 500_000, output: 500_000 }),
    ]);
    expect(summary.estimatedTotalUsd).toBeCloseTo(4, 10);
    expect(summary.pricedModels).toBe(1);
    expect(summary.unpricedModels).toBe(1);
    expect(summary.unpricedTokens).toBe(1_000_000);
    expect(summary.reportedModels).toBe(0);
  });

  it("counts a model as unpriced when a billed token category has no rate", () => {
    const summary = summarizeCosts([
      model("grok", "grok-4.6", { input: 1_000, cacheWrite: 1_000 }),
    ]);
    expect(summary.pricedModels).toBe(0);
    expect(summary.unpricedModels).toBe(1);
    expect(summary.unpricedTokens).toBe(2_000);
  });

  it("never invents baseline spend or savings for unknown prices", () => {
    const rows = [model("cursor", "private-model", {
      input: 100_000, output: 20_000, cacheRead: 50_000, cacheWrite: 5_000,
      total: 175_000, reportedCost: 0.83,
    })];
    const summary = summarizeCosts(rows);
    expect(summary.unpricedTokens).toBe(175_000);
    expect(summary.baselineTotalUsd).toBe(0);
    expect(summary.netSavingsUsd).toBe(0);
    expect(summary.reportedTotalUsd).toBe(0.83);
    expect(summary.models[0].estimatedCostUsd).toBeNull();
    const points = costSeries(rows.map((row) => ({ ...row, bucket: "2026-11-01" })));
    expect(points[0].unpricedTokens).toBe(175_000);
    expect(points[0].baselineUsd).toBe(0);
    expect(points[0].netSavingsUsd).toBe(0);
  });
});

describe("costSeries", () => {
  it("groups estimated and reported cost per bucket without mixing them", () => {
    const rows: ModelSeriesRow[] = [
      {
        bucket: "2026-11-03",
        provider: "claude",
        modelId: "opus-5-5",
        totals: totals({
          input: 1_000_000,
          output: 1_000_000,
          reportedCost: 0.25,
        }),
      },
      {
        bucket: "2026-11-03",
        provider: "cursor",
        modelId: "composer-1",
        totals: totals({ input: 200_000, output: 300_000 }),
      },
      {
        bucket: "2026-11-04",
        provider: "claude",
        modelId: "opus-5-5",
        totals: totals({ input: 500_000 }),
      },
    ];
    const series = costSeries(rows);
    expect(series.map((point) => point.bucket)).toEqual([
      "2026-11-03",
      "2026-11-04",
    ]);
    expect(series[0]?.estimatedUsd).toBeCloseTo(24, 10);
    expect(series[0]?.reportedUsd).toBeCloseTo(0.25, 10);
    expect(series[0]?.unpricedTokens).toBe(500_000);
    expect(series[1]?.estimatedUsd).toBeCloseTo(2, 10);
    expect(series[1]?.reportedUsd).toBe(0);
    expect(series[1]?.unpricedTokens).toBe(0);
  });
});

describe("topCostModels", () => {
  it("orders by estimated cost, then reported, then tokens", () => {
    const costs = [
      modelCost(model("cursor", "composer-1", { input: 9_000_000 })),
      modelCost(model("claude", "opus-5-5", { input: 100_000, output: 100_000 })),
      modelCost(
        model("opencode", "mystery-model", {
          input: 1_000,
          reportedCost: 12,
        }),
      ),
    ];
    const top = topCostModels(costs, 3);
    expect(top.map((cost) => cost.modelId)).toEqual([
      "mystery-model",
      "opus-5-5",
      "composer-1",
    ]);
  });

  it("respects the limit and drops zero-cost unpriced models", () => {
    const costs = [
      modelCost(model("claude", "opus-5-5", { input: 1_000 })),
      modelCost(model("cursor", "composer-1")),
    ];
    expect(topCostModels(costs, 1)).toHaveLength(1);
    expect(topCostModels(costs, 5)).toHaveLength(1);
  });
});
