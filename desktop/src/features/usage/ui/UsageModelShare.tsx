import type { ModelRow } from "../model/usageApi";
import { formatExactTokens, formatTokenCount, modelShortName, sumTotals } from "../model/usageAnalytics";
import { providerLabel, type UsageProviderId } from "../model/providerCapabilities";
import { HarnessIcon } from "../../sessions/ui/HarnessIcon";
import { BusyNote, EmptyNote, UsageCard } from "./UsagePrimitives";

export function UsageModelShare({
  rows,
  loading = false,
  description = "By reported tokens",
  elsewhere = "in Models & Cost",
}: {
  rows: ModelRow[];
  loading?: boolean;
  description?: string;
  elsewhere?: string;
}) {
  const totals = sumTotals(rows.map((row) => row.totals));
  const ranked = [...rows].filter((row) => row.totals.total > 0).sort((a, b) => b.totals.total - a.totals.total);
  const shown = ranked.slice(0, 6);
  const more = ranked.length - shown.length;
  return (
    <section aria-label="Model usage" className="flex min-w-0">
      <UsageCard title="Model usage" description={description} className="flex-1">
        {loading ? <BusyNote /> : totals.total === 0 ? (
          <EmptyNote>{totals.usageNotReported > 0 ? "Token counts were not reported for these turns." : "No model usage in this range."}</EmptyNote>
        ) : (
          <ol className="flex flex-col">
            {shown.map((row) => {
              const percent = row.totals.total / totals.total * 100;
              const provider = providerLabel(row.provider);
              const label = `${provider} · ${row.modelId}`;
              return (
                <li
                  key={`${row.provider}:${row.modelId}`}
                  data-model-row
                  className="flex min-w-0 items-center gap-3 py-2"
                >
                  <span
                    aria-hidden
                    className="grid size-7 shrink-0 place-items-center rounded-lg border border-content/8 bg-content/5"
                  >
                    <HarnessIcon harness={row.provider as UsageProviderId} className="size-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-baseline gap-2 text-[12px] leading-4">
                      <span title={row.modelId} className="min-w-0 truncate font-medium text-content">
                        {modelShortName(row.modelId, row.provider)}
                      </span>
                      <span className="shrink-0 text-[11px] text-content-muted">{provider}</span>
                      <span className="ml-auto shrink-0 text-[11px] tabular-nums text-content-muted">
                        {formatTokenCount(row.totals.total)}
                      </span>
                      <span className="w-8 shrink-0 text-right font-semibold tabular-nums text-content">
                        {percent < 1 ? "<1" : Math.round(percent)}%
                      </span>
                    </div>
                    <div
                      role="meter"
                      aria-label={label}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={percent}
                      aria-valuetext={`${formatExactTokens(row.totals.total)} tokens, ${percent.toFixed(1)}%`}
                      className="mt-1.5 h-1 overflow-hidden rounded-full bg-content/8"
                    >
                      <div
                        className="usage-fill h-full min-w-1 rounded-full bg-usage-accent"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        {!loading && (more > 0 || totals.usageNotReported > 0) ? (
          <div className="mt-2 flex flex-wrap justify-between gap-x-4 gap-y-1 border-t border-content/8 pt-3 text-[11px] text-content-muted">
            {more > 0 ? <span>{more} more {more === 1 ? "model" : "models"} {elsewhere}</span> : null}
            {totals.usageNotReported > 0 ? <span>{formatExactTokens(totals.usageNotReported)} turns without tokens</span> : null}
          </div>
        ) : null}
      </UsageCard>
    </section>
  );
}
