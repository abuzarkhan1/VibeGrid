import { estimateCost, resolveModelPricing, type ModelPricing } from "./modelPricing";
import type { ModelRow, ModelSeriesRow, TurnUsageRow, UsageTotals } from "./usageApi";

export type ModelCost = {
  provider: string;
  modelId: string;
  tokens: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
  };
  totalTokens: number;
  pricing: ModelPricing | null;
  estimatedCostUsd: number | null;
  baselineCostUsd: number | null;
  reportedCostUsd: number;
};

export type CostSummary = {
  models: ModelCost[];
  estimatedTotalUsd: number;
  reportedTotalUsd: number;
  /** Models with a positive provider-reported cost; 0 means none reported. */
  reportedModels: number;
  pricedModels: number;
  unpricedModels: number;
  unpricedTokens: number;
  baselineTotalUsd: number;
  netSavingsUsd: number;
  savingsMultiplier: number;
};

export type CostSeriesPoint = {
  bucket: string;
  estimatedUsd: number;
  reportedUsd: number;
  unpricedTokens: number;
  baselineUsd: number;
  netSavingsUsd: number;
  cumulativeEstimatedUsd?: number;
  cumulativeBaselineUsd?: number;
  cumulativeNetSavingsUsd?: number;
};

function tokenShape(totals: UsageTotals) {
  return {
    input: totals.input,
    output: totals.output,
    cacheRead: totals.cacheRead,
    cacheWrite: totals.cacheWrite,
  };
}

export function modelCost(row: ModelRow): ModelCost {
  const tokens = tokenShape(row.totals);
  const pricing = resolveModelPricing(row.provider, row.modelId);
  const prompt = tokens.input + tokens.cacheRead + tokens.cacheWrite;
  const baselineCostUsd = pricing
    ? prompt * pricing.input + Math.max(0, tokens.output) * pricing.output
    : null;
  return {
    provider: row.provider,
    modelId: row.modelId,
    tokens,
    totalTokens: tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite,
    pricing,
    estimatedCostUsd: pricing ? estimateCost(tokens, pricing) : null,
    baselineCostUsd,
    reportedCostUsd: Math.max(0, row.totals.reportedCost),
  };
}

export function summarizeCosts(rows: ModelRow[]): CostSummary {
  const models = rows.map(modelCost);
  let estimatedTotalUsd = 0;
  let reportedTotalUsd = 0;
  let reportedModels = 0;
  let pricedModels = 0;
  let unpricedModels = 0;
  let unpricedTokens = 0;
  let baselineTotalUsd = 0;
  for (const model of models) {
    reportedTotalUsd += model.reportedCostUsd;
    if (model.reportedCostUsd > 0) reportedModels += 1;
    if (model.estimatedCostUsd === null) {
      unpricedModels += 1;
      unpricedTokens += model.totalTokens;
    } else {
      pricedModels += 1;
      estimatedTotalUsd += model.estimatedCostUsd;
      baselineTotalUsd += model.baselineCostUsd ?? model.estimatedCostUsd;
    }
  }
  const netSavingsUsd = baselineTotalUsd - estimatedTotalUsd;
  const savingsMultiplier =
    estimatedTotalUsd > 0 ? Math.max(1.0, baselineTotalUsd / estimatedTotalUsd) : 1.0;
  return {
    models,
    estimatedTotalUsd,
    reportedTotalUsd,
    reportedModels,
    pricedModels,
    unpricedModels,
    unpricedTokens,
    baselineTotalUsd,
    netSavingsUsd,
    savingsMultiplier,
  };
}

export function costSeries(rows: ModelSeriesRow[]): CostSeriesPoint[] {
  const buckets = new Map<string, CostSeriesPoint>();
  for (const row of rows) {
    const point = buckets.get(row.bucket) ?? {
      bucket: row.bucket,
      estimatedUsd: 0,
      reportedUsd: 0,
      unpricedTokens: 0,
      baselineUsd: 0,
      netSavingsUsd: 0,
    };
    point.reportedUsd += Math.max(0, row.totals.reportedCost);
    const tokens = tokenShape(row.totals);
    const pricing = resolveModelPricing(row.provider, row.modelId);
    const estimate = pricing ? estimateCost(tokens, pricing) : null;
    if (!pricing || estimate === null) {
      point.unpricedTokens += tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite;
    } else {
      point.estimatedUsd += estimate;
      const prompt = tokens.input + tokens.cacheRead + tokens.cacheWrite;
      const baseline =
        prompt * pricing.input + Math.max(0, tokens.output) * pricing.output;
      point.baselineUsd += baseline;
    }
    point.netSavingsUsd = point.baselineUsd - point.estimatedUsd;
    buckets.set(row.bucket, point);
  }
  const sorted = [...buckets.values()].sort((left, right) =>
    left.bucket.localeCompare(right.bucket),
  );
  let cumEst = 0;
  let cumBase = 0;
  for (const p of sorted) {
    cumEst += p.estimatedUsd;
    cumBase += p.baselineUsd;
    p.cumulativeEstimatedUsd = cumEst;
    p.cumulativeBaselineUsd = cumBase;
    p.cumulativeNetSavingsUsd = cumBase - cumEst;
  }
  return sorted;
}

function costScore(cost: ModelCost): number {
  if (cost.estimatedCostUsd !== null) return cost.estimatedCostUsd;
  return cost.reportedCostUsd > 0 ? cost.reportedCostUsd : -1;
}

export function topCostModels(costs: ModelCost[], limit: number): ModelCost[] {
  return costs
    .filter((cost) => costScore(cost) > 0 || cost.totalTokens > 0)
    .sort(
      (left, right) =>
        costScore(right) - costScore(left) ||
        right.reportedCostUsd - left.reportedCostUsd ||
        right.totalTokens - left.totalTokens ||
        `${left.provider}/${left.modelId}`.localeCompare(
          `${right.provider}/${right.modelId}`,
        ),
    )
    .slice(0, Math.max(0, limit));
}

export function turnCost(row: TurnUsageRow): {
  pricing: ModelPricing | null;
  estimatedCostUsd: number | null;
} {
  const pricing = resolveModelPricing(row.provider, row.modelId);
  return {
    pricing,
    estimatedCostUsd: pricing
      ? estimateCost(
          {
            input: row.inputTokens,
            output: row.outputTokens,
            cacheRead: row.cacheReadTokens,
            cacheWrite: row.cacheWriteTokens,
          },
          pricing,
        )
      : null,
  };
}
