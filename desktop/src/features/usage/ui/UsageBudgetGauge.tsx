import type { UsageBudget } from "../../settings/model/usageBudget";
import type { CostSummary } from "../model/usageCost";
import { formatBudgetUsd } from "../model/usageBudgetAlert";
import { formatTokenCount } from "../model/usageAnalytics";
import { UsageRing } from "./UsageChart";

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
  const percent = Math.round(ratio * 100);
  const color =
    ratio >= 1
      ? "var(--color-state-danger)"
      : ratio >= 0.8
        ? "var(--color-state-working)"
        : "var(--color-usage-accent)";
  const unpriced = summary?.unpricedTokens ?? 0;
  const pending = loading && !summary;
  return (
    <section
      aria-label="Monthly budget"
      className="usage-card flex min-w-0 flex-col rounded-2xl border border-content/10 bg-content/3 px-5 pb-5 pt-4"
    >
      <h2 className="text-[14px] font-semibold tracking-tight text-content">
        Estimated spend this month
      </h2>
      <div className="flex flex-1 flex-col items-center justify-center gap-4 pt-5 text-center">
        <div
          role="progressbar"
          aria-label="Estimated spend this month against the monthly budget"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.min(100, percent)}
          aria-valuetext={`${percent}% used`}
        >
          <UsageRing fraction={ratio} color={color} size={112}>
            <span className="text-[18px] font-semibold leading-6 tracking-tight text-content">
              {pending ? "—" : ratio > 0 && percent < 1 ? "<1%" : `${percent}%`}
            </span>
            <span className="text-[11px] text-content-muted">used</span>
          </UsageRing>
        </div>
        <p className="text-[12px] tabular-nums text-content">
          {pending
            ? "Reading this month…"
            : `${formatBudgetUsd(spent)} of ${formatBudgetUsd(budget.monthlyBudgetUsd)}`}
        </p>
        {unpriced > 0 || ratio >= 1 ? (
          <p className="max-w-60 text-[11px] leading-relaxed text-content-muted">
            {ratio >= 1 ? "This month is over the budget. " : ""}
            {unpriced > 0
              ? `${formatTokenCount(unpriced)} tokens have no published price and are excluded.`
              : ""}
          </p>
        ) : null}
      </div>
    </section>
  );
}
