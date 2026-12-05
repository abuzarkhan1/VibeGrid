import type { BreakdownRow, UsageTotals } from "../model/usageApi";
import {
  cacheHitPercent,
  formatExactTokens,
  formatTokenCount,
} from "../model/usageAnalytics";

export function UsageKpiStrip({
  totals,
  seriesRows,
  loading = false,
}: {
  totals: UsageTotals;
  seriesRows: BreakdownRow[];
  loading?: boolean;
}) {
  const tokensKnown = totals.turns === 0 || totals.usageNotReported < totals.turns;
  const hitRate = tokensKnown ? cacheHitPercent(totals) : null;
  const peak = seriesRows.reduce((best, row) => Math.max(best, row.totals.total), 0);
  const stats = [
    { label: "Total tokens", value: tokensKnown ? formatTokenCount(totals.total) : "—", detail: "Reported tokens in this range" },
    { label: "Peak day", value: tokensKnown ? formatTokenCount(peak) : "—", detail: "Most reported tokens in one day" },
    { label: "Total turns", value: formatExactTokens(totals.turns), detail: "Recorded turns in this range" },
    { label: "Active days", value: formatExactTokens(seriesRows.filter((row) => row.totals.turns > 0).length), detail: "Days with recorded turns" },
    { label: "Cache hit", value: hitRate == null ? "—" : `${hitRate}%`, detail: "Cached reads as a share of input plus cached reads" },
  ];
  return (
    <section aria-label="Usage summary" className="grid grid-cols-2 overflow-hidden rounded-xl border border-content/10 bg-content/[0.02] sm:grid-cols-5">
      {stats.map((stat) => (
        <div key={stat.label} data-usage-stat={stat.label} title={stat.detail} className="flex min-w-0 flex-col gap-2 border-content/10 px-4 py-4 max-sm:last:col-span-2 sm:border-l sm:first:border-l-0">
          <span className="text-[11px] font-medium text-content-muted">{stat.label}</span>
          {loading ? (
            <span aria-busy="true" className="my-1 h-5 w-16 animate-pulse rounded bg-content/10 motion-reduce:animate-none" />
          ) : (
            <span className="text-[22px] font-semibold leading-7 tracking-tight tabular-nums text-content/90">{stat.value}</span>
          )}
        </div>
      ))}
    </section>
  );
}
