import { MODEL_PRICING, type ModelPricing } from "./modelPricing";
import {
  PROVIDER_CAPABILITIES,
  USAGE_PROVIDERS,
  type CapabilitySource,
  type UsageProviderId,
} from "./providerCapabilities";
import { modelCost } from "./usageCost";
import type { ModelRow } from "./usageApi";

export const BILLING_NOTE =
  "Estimates use published provider rates; they are not your bill.";

export type BillingRow = {
  provider: string;
  label: string;
  planNote: string | null;
  quotaScope: "account" | "per-model" | "none";
  source: CapabilitySource;
  tokens: number;
  estimatedUsd: number | null;
  reportedUsd: number;
  unpricedTokens: number;
  unpricedModels: number;
  pricingUrl?: string;
};

function pricingUrlFor(provider: string): string | undefined {
  const row: ModelPricing | undefined = MODEL_PRICING.find(
    (pricing) => pricing.provider === provider,
  );
  return row?.source;
}

function capabilityRow(provider: string) {
  const id = provider as UsageProviderId;
  return USAGE_PROVIDERS.includes(id) ? PROVIDER_CAPABILITIES[id] : undefined;
}

export function billingRows(rows: ModelRow[]): BillingRow[] {
  const byProvider = new Map<string, ModelRow[]>();
  for (const row of rows) {
    const list = byProvider.get(row.provider);
    if (list) list.push(row);
    else byProvider.set(row.provider, [row]);
  }
  const out: BillingRow[] = [];
  for (const [provider, models] of byProvider) {
    const capability = capabilityRow(provider);
    let tokens = 0;
    let estimatedUsd: number | null = null;
    let reportedUsd = 0;
    let unpricedTokens = 0;
    let unpricedModels = 0;
    for (const row of models) {
      const cost = modelCost(row);
      const total =
        row.totals.input +
        row.totals.output +
        row.totals.cacheRead +
        row.totals.cacheWrite;
      tokens += total;
      reportedUsd += cost.reportedCostUsd;
      if (cost.estimatedCostUsd == null) {
        unpricedModels += 1;
        unpricedTokens += total;
      } else {
        estimatedUsd = (estimatedUsd ?? 0) + cost.estimatedCostUsd;
      }
    }
    out.push({
      provider,
      label: capability?.label ?? provider,
      planNote: capability?.cost.note ?? null,
      quotaScope: capability?.quota.scope ?? "none",
      source: capability?.cost.source ?? "estimate",
      tokens,
      estimatedUsd,
      reportedUsd,
      unpricedTokens,
      unpricedModels,
      pricingUrl: pricingUrlFor(provider),
    });
  }
  return out.sort((a, b) => {
    if (b.tokens !== a.tokens) return b.tokens - a.tokens;
    return a.label.localeCompare(b.label);
  });
}

export function billingTotals(rows: BillingRow[]): {
  tokens: number;
  estimatedUsd: number;
  reportedUsd: number;
  unpricedTokens: number;
  pricedProviders: number;
} {
  let tokens = 0;
  let estimatedUsd = 0;
  let reportedUsd = 0;
  let unpricedTokens = 0;
  let pricedProviders = 0;
  for (const row of rows) {
    tokens += row.tokens;
    reportedUsd += row.reportedUsd;
    unpricedTokens += row.unpricedTokens;
    if (row.estimatedUsd != null) {
      estimatedUsd += row.estimatedUsd;
      pricedProviders += 1;
    }
  }
  return { tokens, estimatedUsd, reportedUsd, unpricedTokens, pricedProviders };
}
