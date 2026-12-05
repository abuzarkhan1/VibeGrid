// FILE: UsageBillingTab.tsx
// Purpose: The Billing tab: one row per provider plan this machine used, with
//          the list-price estimate for its tokens, what the provider itself
//          reported, and a link to that provider's own price page. VibeGrid
//          bills nothing, so the tab never shows an invoice or a checkout.
// Layer: Usage UI
// Exports: UsageBillingTab
// Depends on: the billing model, formatting helpers, house usage primitives.

import { openUrl } from "@tauri-apps/plugin-opener";
import { ExternalLink } from "../../../shared/ui/icons";
import { COST_DISCLAIMER, formatUsd } from "../model/modelPricing";
import { formatTokenCount } from "../model/usageAnalytics";
import {
  BILLING_NOTE,
  billingRows,
  billingTotals,
  type BillingRow,
} from "../model/usageBilling";
import type { ModelRow } from "../model/usageApi";
import { BusyNote, EmptyNote, SourceBadge, StatTile, UsageCard } from "./UsagePrimitives";

function money(value: number | null): string {
  return value == null ? "—" : formatUsd(value);
}

function BillingTableRow({ row }: { row: BillingRow }) {
  return (
    <tr
      data-billing-row={row.provider}
      className="border-t border-content/5 first:border-t-0"
    >
      <td className="px-4 py-2.5 align-top">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[12px] font-medium text-content">
            {row.label}
          </span>
          <SourceBadge source={row.source} reason={row.planNote} />
        </div>
        {row.planNote ? (
          <p className="mt-0.5 max-w-[40ch] text-[11px] leading-relaxed text-content-muted">
            {row.planNote}
          </p>
        ) : null}
      </td>
      <td className="whitespace-nowrap px-4 py-2.5 text-right align-top text-[12px] tabular-nums text-content/70">
        {formatTokenCount(row.tokens)}
      </td>
      <td className="whitespace-nowrap px-4 py-2.5 text-right align-top text-[12px] tabular-nums text-content">
        {money(row.estimatedUsd)}
        {row.unpricedTokens > 0 ? (
          <span className="ml-1 text-[10px] text-content-muted">
            (+{formatTokenCount(row.unpricedTokens)} unpriced)
          </span>
        ) : null}
      </td>
      <td className="whitespace-nowrap px-4 py-2.5 text-right align-top text-[12px] tabular-nums text-content/70">
        {row.reportedUsd > 0 ? formatUsd(row.reportedUsd) : "—"}
      </td>
      <td className="whitespace-nowrap px-4 py-2.5 text-right align-top">
        {row.pricingUrl ? (
          <button
            type="button"
            onClick={() => void openUrl(row.pricingUrl!)}
            className="inline-flex items-center gap-1 text-[11px] text-content-muted transition-colors hover:text-content focus-visible:outline-2 focus-visible:outline-ring"
            data-billing-price-link={row.provider}
            aria-label={`Prices for ${row.label}`}
          >
            Prices
            <ExternalLink className="size-3" strokeWidth={1.75} />
          </button>
        ) : (
          <span className="text-[11px] text-content-muted">—</span>
        )}
      </td>
    </tr>
  );
}

/**
 * Billing: what the logged tokens would cost at list price, per provider plan.
 * A range with no turns says so; a provider whose models have no verified rate
 * keeps its tokens visible and its estimate empty instead of showing $0.00.
 */
export function UsageBillingTab({
  models,
  loading = false,
}: {
  models: ModelRow[];
  loading?: boolean;
}) {
  const rows = billingRows(models);
  const totals = billingTotals(rows);
  // Nothing priced is not the same as costing nothing.
  const estimate =
    loading || totals.pricedProviders === 0 ? "—" : formatUsd(totals.estimatedUsd);
  const reported =
    loading || totals.reportedUsd <= 0 ? "—" : formatUsd(totals.reportedUsd);
  return (
    <div className="flex flex-col gap-6" data-usage-billing>
      <p className="max-w-[72ch] text-[12px] leading-relaxed text-content-muted">
        {BILLING_NOTE}
      </p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile
          label="List-price estimate"
          value={estimate}
          detail={COST_DISCLAIMER}
        />
        <StatTile
          label="Provider reported"
          value={reported}
          detail="What the provider said it charged, when it says"
        />
        <StatTile
          label="Tokens"
          value={loading ? "—" : formatTokenCount(totals.tokens)}
          detail="Every token this machine logged"
        />
        <StatTile
          label="Plans in use"
          value={loading ? "—" : String(rows.length)}
          detail="One row per provider plan"
        />
      </div>
      <UsageCard title="Plans and list prices">
        {rows.length === 0 ? (
          loading ? (
            <BusyNote />
          ) : (
            <EmptyNote>
              No turns in this range yet, so there is nothing to price.
            </EmptyNote>
          )
        ) : (
          <div className="-mx-4 overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse">
              <thead>
                <tr className="text-[10px] uppercase tracking-wide text-content-muted">
                  <th scope="col" className="px-4 py-2 text-left font-medium">Plan</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">Tokens</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    List price
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">Reported</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">Source</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <BillingTableRow key={row.provider} row={row} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </UsageCard>
      {totals.unpricedTokens > 0 ? (
        <p
          data-billing-unpriced
          className="text-[11px] leading-relaxed text-content-muted"
        >
          {formatTokenCount(totals.unpricedTokens)} tokens ran on models with no
          verified rate, so no estimate covers them. Their rows still show the
          token count, never a made-up cost.
        </p>
      ) : null}
    </div>
  );
}
