import { HarnessIcon } from "../../sessions/ui/HarnessIcon";
import type { BreakdownRow } from "../model/usageApi";
import { formatExactTokens, formatTokenCount } from "../model/usageAnalytics";
import { providerColors, providerShare } from "../model/usageComparison";
import type { UsageProviderId } from "../model/providerCapabilities";
import { BusyNote, UsageCard } from "./UsagePrimitives";

export function UsageProviderShare({
  rows,
  loading = false,
}: {
  rows: BreakdownRow[];
  loading?: boolean;
}) {
  const share = providerShare(rows);
  const color = providerColors(share.filter((entry) => entry.provider !== "other"));
  const total = share.reduce((sum, entry) => sum + entry.tokens, 0);
  const description = share
    .map((entry) => `${entry.label} ${Math.round(entry.fraction * 100)}%`)
    .join(" · ");

  return (
    <UsageCard title="Provider share" description="By reported tokens">
      {loading && share.length === 0 ? (
        <BusyNote />
      ) : (
        <>
          <div
            role="img"
            aria-label={`${description}. ${formatExactTokens(total)} tokens in total.`}
            className="usage-reveal flex h-3 gap-[3px] overflow-hidden rounded-full"
          >
            {share.map((entry) => (
              <span
                key={entry.provider}
                title={`${entry.label} · ${formatExactTokens(entry.tokens)} tokens`}
                className="min-w-1.5 rounded-[2px]"
                style={{ flex: `${entry.fraction} 1 0`, background: color(entry.provider) }}
              />
            ))}
          </div>
          <ul className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-6 gap-y-4">
            {share.map((entry) => (
              <li key={entry.provider} className="min-w-0">
                <div className="flex min-w-0 items-center gap-2 text-[12px] text-content-muted">
                  <span
                    aria-hidden
                    className="size-2 shrink-0 rounded-[3px]"
                    style={{ background: color(entry.provider) }}
                  />
                  {entry.provider === "other" ? null : (
                    <HarnessIcon harness={entry.provider as UsageProviderId} className="size-3.5 shrink-0" />
                  )}
                  <span className="truncate">{entry.label}</span>
                </div>
                <div className="mt-0.5 flex items-baseline gap-2 tabular-nums">
                  <span className="text-[15px] font-semibold leading-6 text-content">
                    {entry.fraction > 0 && entry.fraction < 0.01 ? "<1" : Math.round(entry.fraction * 100)}%
                  </span>
                  <span className="text-[11px] text-content-muted">{formatTokenCount(entry.tokens)}</span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </UsageCard>
  );
}
