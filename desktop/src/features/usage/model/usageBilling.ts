// FILE: usageBilling.ts
// Purpose: The Billing tab's rows: what each provider plan would cost at list
//          price for the tokens this machine logged, and where that provider
//          publishes its own prices. VibeGrid sells nothing, so nothing here is
//          an invoice — every number is an estimate or what the provider itself
//          reported, and the row says which.
// Layer: Usage model (no UI)
// Exports: BillingRow, billingRows, billingTotals, BILLING_NOTE
// Depends on: the provider capability table and the verified pricing catalog.

import { MODEL_PRICING, type ModelPricing } from "./modelPricing";
import {
  PROVIDER_CAPABILITIES,
  USAGE_PROVIDERS,
  type CapabilitySource,
  type UsageProviderId,
} from "./providerCapabilities";
import { modelCost } from "./usageCost";
import type { ModelRow } from "./usageApi";

/** Said once, above the table: this page is about the reader's provider plans. */
export const BILLING_NOTE =
  "Estimates use published provider rates; they are not your bill.";

export type BillingRow = {
  provider: string;
  label: string;
  /** What the provider's plan settles, in the words of the capability table. */
  planNote: string | null;
  quotaScope: "account" | "per-model" | "none";
  /** Where the listed rates come from: an estimate, a report, or no source. */
  source: CapabilitySource;
  tokens: number;
  estimatedUsd: number | null;
  reportedUsd: number;
  /** Tokens whose model has no verified rate, so no estimate covers them. */
  unpricedTokens: number;
  unpricedModels: number;
  pricingUrl?: string;
};

/** The provider's own published price page, taken from a verified catalog row. */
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

/**
 * One row per provider that ran a turn, priced from its own models. A provider
 * with no priced model keeps its tokens and says its estimate is missing rather
 * than showing a misleading $0.00.
 */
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

/** Totals across every row, for the line under the table. */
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
