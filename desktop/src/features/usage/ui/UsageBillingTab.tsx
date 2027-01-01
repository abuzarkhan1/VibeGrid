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
import { providerColors } from "../model/usageComparison";
import type { ModelRow } from "../model/usageApi";
import { UsageDonut } from "./UsageChart";
import { BusyNote, EmptyNote, SourceBadge, StatTile, UsageCard } from "./UsagePrimitives";

const DONUT_PLANS = 5;

function money(value: number | null): string {
  return value == null ? "—" : formatUsd(value);
}

function BillingTableRow({ row }: { row: BillingRow }) {
  return (
    <tr
      data-billing-row={row.provider}
      className="border-t border-content/5 first:border-t-0"
    >
      <td className="px-5 py-2.5 align-top">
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
      <td className="whitespace-nowrap px-5 py-2.5 text-right align-top text-[12px] tabular-nums text-content/70">
        {formatTokenCount(row.tokens)}
      </td>
      <td className="whitespace-nowrap px-5 py-2.5 text-right align-top text-[12px] tabular-nums text-content">
        {money(row.estimatedUsd)}
        {row.unpricedTokens > 0 ? (
          <span className="ml-1 text-[10px] text-content-muted">
            (+{formatTokenCount(row.unpricedTokens)} unpriced)
          </span>
        ) : null}
      </td>
      <td className="whitespace-nowrap px-5 py-2.5 text-right align-top text-[12px] tabular-nums text-content/70">
        {row.reportedUsd > 0 ? formatUsd(row.reportedUsd) : "—"}
      </td>
      <td className="whitespace-nowrap px-5 py-2.5 text-right align-top">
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

export function UsageBillingTab({
  models,
  loading = false,
}: {
  models: ModelRow[];
  loading?: boolean;
}) {
  const rows = billingRows(models);
  const totals = billingTotals(rows);
  const estimate =
    loading || totals.pricedProviders === 0 ? "—" : formatUsd(totals.estimatedUsd);
  const reported =
    loading || totals.reportedUsd <= 0 ? "—" : formatUsd(totals.reportedUsd);
  const color = providerColors(rows);
  const priced = rows
    .filter((row) => (row.estimatedUsd ?? 0) > 0)
    .sort((left, right) => (right.estimatedUsd ?? 0) - (left.estimatedUsd ?? 0));
  const otherUsd = priced
    .slice(DONUT_PLANS)
    .reduce((sum, row) => sum + (row.estimatedUsd ?? 0), 0);
  const shares = [
    ...priced.slice(0, DONUT_PLANS).map((row) => ({
      key: row.provider as string,
      label: row.label,
      value: row.estimatedUsd ?? 0,
      color: color(row.provider),
    })),
    ...(otherUsd > 0
      ? [{ key: "other", label: "Other plans", value: otherUsd, color: "var(--usage-other)" }]
      : []),
  ];
  return (
    <div className="flex flex-col gap-4" data-usage-billing>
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
      {shares.length > 1 ? (
        <UsageCard title="Where the estimate goes" description="List-price estimate by plan">
          <div className="mx-auto max-w-2xl py-2">
            <UsageDonut
              segments={shares}
              caption="estimated"
              total={formatUsd(totals.estimatedUsd)}
              format={formatUsd}
              label={shares.map((entry) => `${entry.label} ${formatUsd(entry.value)}`).join(" · ")}
            />
          </div>
        </UsageCard>
      ) : null}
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
          <div className="-mx-5 overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse">
              <thead>
                <tr className="text-[11px] text-content-muted">
                  <th scope="col" className="px-5 py-2 text-left font-medium">Plan</th>
                  <th scope="col" className="px-5 py-2 text-right font-medium">Tokens</th>
                  <th scope="col" className="px-5 py-2 text-right font-medium">
                    List price
                  </th>
                  <th scope="col" className="px-5 py-2 text-right font-medium">Reported</th>
                  <th scope="col" className="px-5 py-2 text-right font-medium">Source</th>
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
