import type { UsageBudget } from "../../settings/model/usageBudget";
import type { CostSummary } from "../model/usageCost";
import { formatBudgetUsd } from "../model/usageBudgetAlert";
import { formatTokenCount } from "../model/usageAnalytics";

/**
 * Month-to-date budget line. It replaces the separate budget banner: the
 * colour carries the same severity (accent → amber ≥80% → red ≥100%) and the
 * caption states the unpriced exclusion once.
 */
export function UsageBudgetGauge({
  budget,
  summary,
  loading = false,
}: {
  budget: UsageBudget;
  summary: CostSummary | null;
  loading?: boolean;
}) {
  if (!budget.enabled) return null;
  const spent = summary?.estimatedTotalUsd ?? 0;
  const ratio = budget.monthlyBudgetUsd > 0 ? spent / budget.monthlyBudgetUsd : 0;
  const percent = Math.min(100, Math.round(ratio * 100));
  const fill =
    ratio >= 1
      ? "bg-state-danger"
      : ratio >= 0.8
        ? "bg-warn-fg"
        : "bg-accent/70";
  const unpriced = summary?.unpricedTokens ?? 0;
  return (
    <section
      aria-label="Monthly budget"
      className="min-w-0 rounded-xl border border-content/10 bg-content/3 px-4 py-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[10px] font-medium uppercase tracking-wide text-content/60">
          Estimated spend this month
        </h2>
        <span className="text-[11px] tabular-nums text-content/70">
          {loading && !summary
            ? "Reading this month…"
            : `${formatBudgetUsd(spent)} of ${formatBudgetUsd(budget.monthlyBudgetUsd)}`}
        </span>
      </div>
      <div
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-content/10"
        role="progressbar"
        aria-label="Estimated spend this month against the monthly budget"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span
          className={`block h-full rounded-full transition-[width] duration-300 ${fill}`}
          style={{ width: `${percent}%` }}
        />
      </div>
      {unpriced > 0 || ratio >= 1 ? (
        <p className="mt-1.5 text-[10px] leading-relaxed text-content/45">
          {unpriced > 0
            ? `${formatTokenCount(unpriced)} tokens have no published price and are excluded.`
            : ""}
          {ratio >= 1 ? " This month is over the budget." : ""}
        </p>
      ) : null}
    </section>
  );
}
