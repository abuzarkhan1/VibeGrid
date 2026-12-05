import { HarnessIcon } from "../../sessions/ui/HarnessIcon";
import type { BreakdownRow } from "../model/usageApi";
import { formatExactTokens } from "../model/usageAnalytics";
import { providerShare } from "../model/usageComparison";
import type { UsageProviderId } from "../model/providerCapabilities";

const FILLS = ["bg-accent/80", "bg-accent/55", "bg-accent/35", "bg-content/30"];

/** One 100% stacked bar: where the range's tokens went, by provider. */
export function UsageShareStrip({
  rows,
  loading = false,
}: {
  rows: BreakdownRow[];
  loading?: boolean;
}) {
  const share = providerShare(rows);
  if (!loading && share.length < 2) return null;
  const total = share.reduce((sum, entry) => sum + entry.tokens, 0);
  const description = share
    .map((entry) => `${entry.label} ${Math.round(entry.fraction * 100)}%`)
    .join(" · ");

  return (
    <section
      aria-label="Provider share"
      className="min-w-0 rounded-xl border border-content/10 bg-content/3 px-4 py-2.5"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="shrink-0 text-[10px] font-medium uppercase tracking-wide text-content/60">
          Provider share
        </h2>
        <span className="shrink-0 text-[10px] text-content-muted">
          by total tokens
        </span>
        {loading ? (
          <div
            aria-busy="true"
            className="h-2 min-w-24 flex-1 animate-pulse rounded-full bg-content/10 motion-reduce:animate-none"
          />
        ) : (
          <>
            <div
              role="img"
              aria-label={`${description}. ${formatExactTokens(total)} tokens in total.`}
              className="flex h-2 min-w-24 flex-1 overflow-hidden rounded-full bg-content/10"
              title={description}
            >
              {share.map((entry, index) => (
                <span
                  key={entry.provider}
                  className={`h-full ${entry.provider === "other" ? "bg-content/15" : FILLS[index] ?? "bg-content/25"}`}
                  style={{ width: `${entry.fraction * 100}%` }}
                />
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-content-muted">
              {share.map((entry) => (
                <span
                  key={entry.provider}
                  className="inline-flex items-center gap-1.5"
                >
                  {entry.provider !== "other" ? (
                    <HarnessIcon
                      harness={entry.provider as UsageProviderId}
                      className="size-3 shrink-0"
                    />
                  ) : null}
                  {entry.label}
                  <span className="tabular-nums text-content/60">
                    {Math.round(entry.fraction * 100)}%
                  </span>
                </span>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
