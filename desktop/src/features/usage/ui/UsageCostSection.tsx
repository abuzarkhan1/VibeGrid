import { useRef, useState } from "react";
import { HarnessIcon } from "../../sessions/ui/HarnessIcon";
import { Popover } from "../../../shared/ui/Popover";
import { COST_DISCLAIMER, formatUsd } from "../model/modelPricing";
import {
  providerCapability,
  providerLabel,
  USAGE_PROVIDERS,
  type ProviderCapability,
  type UsageProviderId,
} from "../model/providerCapabilities";
import { formatTokenCount } from "../model/usageAnalytics";
import {
  topCostModels,
  type CostSummary,
  type ModelCost,
} from "../model/usageCost";
import { BusyNote, EmptyNote, UsageCard } from "./UsagePrimitives";

/**
 * Top spenders for the range. Costs are a read-time list-price estimate, so
 * an unpriced model shows a quiet reason instead of a fabricated number.
 */
export function TopModelsCard({
  summary,
  loading = false,
}: {
  summary: CostSummary;
  loading?: boolean;
}) {
  const costs = topCostModels(summary.models, 5);
  const max = costs.reduce(
    (best, cost) => Math.max(best, displayCost(cost)),
    0,
  );
  return (
    <UsageCard title="Top models" badge={<CostCoverageBadge />}>
      {costs.length === 0 ? (
        loading ? (
          <BusyNote />
        ) : (
          <EmptyNote>No model usage in this range.</EmptyNote>
        )
      ) : (
        <div className="flex flex-col gap-3">
          {costs.map((cost) => (
            <ModelCostRow
              key={`${cost.provider}:${cost.modelId}`}
              cost={cost}
              max={max}
            />
          ))}
        </div>
      )}
      <p className="mt-3 text-[10px] text-content-muted">{COST_DISCLAIMER}</p>
    </UsageCard>
  );
}

function displayCost(cost: ModelCost): number {
  return cost.estimatedCostUsd ?? cost.reportedCostUsd;
}

function ModelCostRow({ cost, max }: { cost: ModelCost; max: number }) {
  const estimated = cost.estimatedCostUsd;
  const reported = cost.reportedCostUsd;
  const score = displayCost(cost);
  const priced = estimated !== null;
  return (
    <div data-model-cost={`${cost.provider}:${cost.modelId}`}>
      <div className="flex items-baseline gap-2">
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <HarnessIcon
            harness={cost.provider as UsageProviderId}
            className="size-3 shrink-0 self-center"
          />
          <span
            className="min-w-0 truncate font-mono text-[12px] text-content/80"
            title={`${providerLabel(cost.provider)} · ${cost.modelId}`}
          >
            {cost.modelId}
          </span>
        </span>
        <span
          className="shrink-0 tabular-nums text-[12px] text-content/80"
          title={
            priced
              ? "List-price estimate"
              : "No published list price for this model"
          }
        >
          {priced || reported > 0 ? formatUsd(score) : "—"}
        </span>
      </div>
      <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-content/10">
        <span
          data-model-bar-fill={cost.modelId}
          className={`block h-full rounded-full ${
            priced ? "bg-accent/60" : "bg-content/25"
          }`}
          style={{ width: `${max > 0 ? (score / max) * 100 : 0}%` }}
        />
      </span>
      <div className="mt-1 flex items-baseline justify-between gap-2 text-[10px] text-content-muted">
        <span className="text-[10px] text-content/45">
          {priced
            ? `${formatTokenCount(cost.totalTokens)} tokens`
            : reported > 0
              ? `Reported ${formatUsd(reported)}`
              : "pricing unavailable"}
        </span>
        {priced && reported > 0 ? (
          <span className="shrink-0 tabular-nums">
            Reported {formatUsd(reported)}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The header badge is the door to the coverage note: which providers price
 * from a list, which report a cost, and which cannot price at all.
 */
export function CostCoverageBadge() {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement | null>(null);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="shrink-0 rounded-full border border-content/10 bg-content/[0.04] px-1.5 py-px text-[10px] leading-3 text-content-muted transition-colors hover:text-content/75 focus-visible:outline-2 focus-visible:outline-ring"
      >
        Estimate
      </button>
      {open ? (
        <Popover
          anchor={anchor}
          align="end"
          className="w-80 p-3"
          autoFocus
          onDismiss={() => setOpen(false)}
        >
          <div role="dialog" aria-label="Cost coverage">
            <h3 className="text-[12px] font-semibold text-content/85">
              Cost coverage
            </h3>
            <CoverageSection
              title="Estimated from list price"
              providers={USAGE_PROVIDERS.map(providerCapability).filter(
                (entry) => entry.cost.source === "estimate",
              )}
            />
            <CoverageSection
              title="Reported by provider"
              providers={USAGE_PROVIDERS.map(providerCapability).filter(
                (entry) => entry.cost.source === "provider-api",
              )}
            />
            <CoverageSection
              title="No cost source"
              providers={USAGE_PROVIDERS.map(providerCapability).filter(
                (entry) =>
                  entry.cost.source !== "estimate" &&
                  entry.cost.source !== "provider-api",
              )}
            />
          </div>
        </Popover>
      ) : null}
    </>
  );
}

function CoverageSection({
  title,
  providers,
}: {
  title: string;
  providers: ProviderCapability[];
}) {
  return providers.length > 0 ? (
    <div className="mt-2.5 border-t border-stroke/60 pt-2">
      <h4 className="text-[10px] font-medium uppercase tracking-wide text-content/60">
        {title}
      </h4>
      {providers.map((entry) => (
        <div key={entry.id} className="mt-1.5 flex min-w-0 items-start gap-1.5">
          <HarnessIcon harness={entry.id} className="mt-px size-3 shrink-0" />
          <div className="min-w-0">
            <div className="text-[11px] text-content/75">{entry.label}</div>
            {entry.cost.note ? (
              <div className="text-[10px] leading-snug text-content-muted">
                {entry.cost.note}
              </div>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  ) : null;
}
