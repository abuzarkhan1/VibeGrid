import type { ModelRow } from "../model/usageApi";
import { formatExactTokens, formatTokenCount, sumTotals } from "../model/usageAnalytics";
import { providerLabel, type UsageProviderId } from "../model/providerCapabilities";
import { HarnessIcon } from "../../sessions/ui/HarnessIcon";
import { BusyNote } from "./UsagePrimitives";

const MODEL_FILLS = [
  "bg-usage-accent",
  "bg-usage-accent/80",
  "bg-usage-accent/65",
  "bg-usage-accent/50",
  "bg-usage-accent/40",
  "bg-usage-accent/30",
];

export function UsageModelShare({ rows, loading = false }: { rows: ModelRow[]; loading?: boolean }) {
  const totals = sumTotals(rows.map((row) => row.totals));
  const ranked = [...rows].filter((row) => row.totals.total > 0).sort((a, b) => b.totals.total - a.totals.total);
  const shown = ranked.slice(0, 6);
  return (
    <section aria-label="Model usage" className="min-w-0">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-[13px] font-medium text-content/90">Model usage</h2>
        <span className="text-[11px] text-content-muted">By reported tokens</span>
      </div>
      {loading ? <BusyNote /> : totals.total === 0 ? (
        <p className="py-4 text-[12px] text-content/45">{totals.usageNotReported > 0 ? "Token counts were not reported for these turns." : "No model usage in this range."}</p>
      ) : (
        <div className="divide-y divide-content/8 overflow-hidden rounded-xl border border-content/10">
          {shown.map((row, index) => {
            const percent = row.totals.total / totals.total * 100;
            const label = `${providerLabel(row.provider)} · ${row.modelId}`;
            return (
              <div key={`${row.provider}:${row.modelId}`} className="min-w-0 px-4 py-3" title={`${label} · ${formatExactTokens(row.totals.total)} tokens`}>
                <div className="mb-1.5 flex min-w-0 items-center justify-between gap-3 text-[11px]">
                  <span className="flex min-w-0 items-center gap-2">
                    <HarnessIcon harness={row.provider as UsageProviderId} className="size-3.5 shrink-0" />
                    <span className="truncate text-content/75">{row.modelId}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-4 tabular-nums text-content-muted"><span>{formatTokenCount(row.totals.total)} tokens</span><span className="w-10 text-right">{percent < 1 ? "<1" : Math.round(percent)}%</span></span>
                </div>
                <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={`${formatExactTokens(row.totals.total)} tokens, ${percent.toFixed(1)}%`} className="h-1 overflow-hidden rounded-full bg-content/[0.06]">
                  <div className={`h-full rounded-full ${MODEL_FILLS[index % MODEL_FILLS.length]}`} style={{ width: `${percent}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      )}
      {!loading && ranked.length > shown.length ? <p className="mt-3 text-[10px] text-content-muted">{ranked.length - shown.length} more {ranked.length - shown.length === 1 ? "model" : "models"} in Models &amp; Cost</p> : null}
      {!loading && totals.usageNotReported > 0 ? <p className="mt-3 text-[10px] text-content-muted">{formatExactTokens(totals.usageNotReported)} turns without tokens</p> : null}
    </section>
  );
}
