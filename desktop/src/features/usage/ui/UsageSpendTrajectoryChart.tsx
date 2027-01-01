import { useMemo } from "react";
import type { CostSeriesPoint, CostSummary } from "../model/usageCost";
import { formatUsd } from "../model/modelPricing";
import { formatDay, niceScale } from "../model/usageTimeline";
import type { UsageBudget } from "../../settings/model/usageBudget";
import {
  ChartFrame,
  Crosshair,
  Legend,
  PLOT,
  useChartWidth,
  useInspection,
  XAxis,
  YAxis,
} from "./UsageChart";
import {
  BusyNote,
  ChartTooltip,
  EmptyNote,
  SourceBadge,
  UsageCard,
} from "./UsagePrimitives";

const HEIGHT = 240;
const SPEND = "var(--usage-1)";
const BASELINE = "var(--color-content-muted)";

type TrajectoryPoint = {
  key: string;
  label: string;
  title: string;
  actualUsd: number;
  baselineUsd: number;
  netSavingsUsd: number;
  unpricedTokens: number;
};

export function UsageSpendTrajectoryChart({
  costPoints,
  costSummary,
  budget,
  loading = false,
}: {
  costPoints: CostSeriesPoint[];
  costSummary: CostSummary;
  budget?: UsageBudget;
  loading?: boolean;
}) {
  const [measure, width] = useChartWidth();
  const points = useMemo<TrajectoryPoint[]>(() => {
    return costPoints.map((point) => ({
      key: point.bucket,
      label: formatDay(point.bucket),
      title: formatDay(point.bucket),
      actualUsd: point.cumulativeEstimatedUsd ?? point.estimatedUsd,
      baselineUsd: point.cumulativeBaselineUsd ?? (point.baselineUsd || point.estimatedUsd),
      netSavingsUsd: point.cumulativeNetSavingsUsd ?? (point.netSavingsUsd || 0),
      unpricedTokens: point.unpricedTokens,
    }));
  }, [costPoints]);

  const peak = points.reduce(
    (best, point) => Math.max(best, point.actualUsd, point.baselineUsd),
    0,
  );
  const budgetLimit =
    budget?.enabled && budget.monthlyBudgetUsd ? budget.monthlyBudgetUsd : null;
  const budgetInView = budgetLimit != null && budgetLimit <= peak * 1.6;
  const scale = niceScale(budgetInView ? Math.max(peak, budgetLimit) : peak);
  const maxCost = scale.max;
  const plotWidth = Math.max(1, width - PLOT.left - PLOT.right);
  const plotHeight = HEIGHT - PLOT.top - PLOT.bottom;

  const xFor = (index: number) => {
    if (points.length <= 1) return PLOT.left + plotWidth / 2;
    return PLOT.left + (index / (points.length - 1)) * plotWidth;
  };

  const yFor = (value: number) => {
    const fraction = Math.max(0, Math.min(1, value / maxCost));
    return PLOT.top + plotHeight * (1 - fraction);
  };

  const actualPath = useMemo(() => {
    if (points.length === 0) return "";
    return points
      .map((p, i) => `${i === 0 ? "M" : "L"} ${xFor(i).toFixed(1)} ${yFor(p.actualUsd).toFixed(1)}`)
      .join(" ");
  }, [points, plotWidth, maxCost]);

  const baselinePath = useMemo(() => {
    if (points.length === 0) return "";
    return points
      .map((p, i) => `${i === 0 ? "M" : "L"} ${xFor(i).toFixed(1)} ${yFor(p.baselineUsd).toFixed(1)}`)
      .join(" ");
  }, [points, plotWidth, maxCost]);

  const { savingsArea, surchargeArea } = useMemo(() => {
    if (points.length < 2) return { savingsArea: "", surchargeArea: "" };
    const savingsPolys: string[] = [];
    const surchargePolys: string[] = [];

    for (let i = 0; i < points.length - 1; i++) {
      const p1 = points[i];
      const p2 = points[i + 1];
      const x1 = xFor(i).toFixed(1);
      const x2 = xFor(i + 1).toFixed(1);
      const yActual1 = yFor(p1.actualUsd).toFixed(1);
      const yActual2 = yFor(p2.actualUsd).toFixed(1);
      const yBase1 = yFor(p1.baselineUsd).toFixed(1);
      const yBase2 = yFor(p2.baselineUsd).toFixed(1);

      const d1 = p1.actualUsd - p1.baselineUsd;
      const d2 = p2.actualUsd - p2.baselineUsd;

      if (d1 <= 0 && d2 <= 0) {
        savingsPolys.push(
          `M ${x1} ${yBase1} L ${x2} ${yBase2} L ${x2} ${yActual2} L ${x1} ${yActual1} Z`,
        );
      } else if (d1 > 0 && d2 > 0) {
        surchargePolys.push(
          `M ${x1} ${yActual1} L ${x2} ${yActual2} L ${x2} ${yBase2} L ${x1} ${yBase1} Z`,
        );
      } else {
        const t = -d1 / (d2 - d1);
        const xCross = (xFor(i) + t * (xFor(i + 1) - xFor(i))).toFixed(1);
        const valCross = p1.actualUsd + t * (p2.actualUsd - p1.actualUsd);
        const yCross = yFor(valCross).toFixed(1);

        if (d1 <= 0) {
          savingsPolys.push(
            `M ${x1} ${yBase1} L ${xCross} ${yCross} L ${x1} ${yActual1} Z`,
          );
          surchargePolys.push(
            `M ${xCross} ${yCross} L ${x2} ${yActual2} L ${x2} ${yBase2} Z`,
          );
        } else {
          surchargePolys.push(
            `M ${x1} ${yActual1} L ${xCross} ${yCross} L ${x1} ${yBase1} Z`,
          );
          savingsPolys.push(
            `M ${xCross} ${yCross} L ${x2} ${yBase2} L ${x2} ${yActual2} Z`,
          );
        }
      }
    }

    return {
      savingsArea: savingsPolys.join(" "),
      surchargeArea: surchargePolys.join(" "),
    };
  }, [points, plotWidth, maxCost]);

  const actualArea = useMemo(() => {
    if (points.length < 2) return "";
    const line = points
      .map((p, i) => `${i === 0 ? "M" : "L"} ${xFor(i).toFixed(1)} ${yFor(p.actualUsd).toFixed(1)}`)
      .join(" ");
    const zeroY = (PLOT.top + plotHeight).toFixed(1);
    return `${line} L ${xFor(points.length - 1).toFixed(1)} ${zeroY} L ${xFor(0).toFixed(1)} ${zeroY} Z`;
  }, [points, plotWidth, maxCost]);

  const xs = points.map((_, index) => xFor(index));
  const inspection = useInspection(points.length);
  const inspected = inspection.index;
  const inspectedPoint = inspected != null ? points[inspected] : null;

  return (
    <UsageCard
      title="Spend & Savings Trajectory"
      description="Running total across this range"
      badge={<SourceBadge source="estimate" />}
      action={
        costSummary.netSavingsUsd >= 0 ? (
          <span className="usage-good rounded-full px-2.5 py-1 text-[11px] font-medium">
            Saved {formatUsd(costSummary.netSavingsUsd)} ({costSummary.savingsMultiplier.toFixed(1)}x cheaper)
          </span>
        ) : (
          <span className="rounded-full bg-state-waiting/12 px-2.5 py-1 text-[11px] font-medium text-state-waiting-fg">
            +{formatUsd(Math.abs(costSummary.netSavingsUsd))} cache write overhead
          </span>
        )
      }
    >
      <div>
        {points.length === 0 ? (
          loading ? <BusyNote /> : <EmptyNote>No spend records for this period.</EmptyNote>
        ) : (
          <>
            <ChartFrame
              label="Estimated running spend against the same work without caching. Use arrow keys to inspect."
              height={HEIGHT}
              width={width}
              measure={measure}
              count={points.length}
              xs={xs}
              inspection={inspection}
              tooltip={(index) => {
                const point = points[index];
                return (
                  <ChartTooltip
                    title={point.title}
                    rows={[
                      { label: "Actual spend", value: formatUsd(point.actualUsd), color: SPEND },
                      { label: "Without cache", value: formatUsd(point.baselineUsd), color: BASELINE },
                      {
                        label: point.netSavingsUsd >= 0 ? "Saved" : "Cache overhead",
                        value:
                          point.netSavingsUsd >= 0
                            ? formatUsd(point.netSavingsUsd)
                            : `+${formatUsd(Math.abs(point.netSavingsUsd))}`,
                      },
                    ]}
                    note={
                      point.netSavingsUsd < 0
                        ? "Writing to the cache has cost more than reading from it saved."
                        : point.unpricedTokens > 0
                          ? "Some tokens have no published price and are excluded."
                          : undefined
                    }
                  />
                );
              }}
            >
              <defs>
                <linearGradient id="spend-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--usage-1)" stopOpacity="0.25" />
                  <stop offset="100%" stopColor="var(--usage-1)" stopOpacity="0.0" />
                </linearGradient>
                <linearGradient id="savings-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-state-done)" stopOpacity="0.18" />
                  <stop offset="100%" stopColor="var(--usage-1)" stopOpacity="0.08" />
                </linearGradient>
                <linearGradient id="surcharge-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-state-danger)" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="var(--color-warn-fg)" stopOpacity="0.08" />
                </linearGradient>
              </defs>

              <YAxis ticks={scale.ticks} y={yFor} width={width} format={formatUsd} />

              <g className="usage-reveal">
              {savingsArea ? (
                <path d={savingsArea} fill="url(#savings-fill)" />
              ) : null}

              {surchargeArea ? (
                <path d={surchargeArea} fill="url(#surcharge-fill)" />
              ) : null}

              {actualArea ? <path d={actualArea} fill="url(#spend-grad)" /> : null}

              {baselinePath ? (
                <path
                  d={baselinePath}
                  fill="none"
                  stroke="var(--color-content-muted)"
                  strokeWidth="1.5"
                  strokeDasharray="5 4"
                />
              ) : null}

              {actualPath ? (
                <path
                  d={actualPath}
                  fill="none"
                  stroke="var(--usage-1)"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : null}

              </g>

              {budgetInView && budgetLimit ? (
                <g>
                  <line
                    x1={PLOT.left}
                    x2={width - PLOT.right}
                    y1={yFor(budgetLimit)}
                    y2={yFor(budgetLimit)}
                    className="stroke-content-muted"
                    strokeWidth={1.5}
                    strokeDasharray="6 4"
                  />
                  <text
                    x={PLOT.left + 4}
                    y={yFor(budgetLimit) - 6}
                    className="fill-content text-[10px] font-medium"
                  >
                    Monthly budget ${budgetLimit}
                  </text>
                </g>
              ) : null}
              <XAxis
                labels={points.map((point) => point.label)}
                xs={xs}
                width={width}
                height={HEIGHT}
              />
              {inspectedPoint && inspected != null ? (
                <Crosshair
                  x={xs[inspected]}
                  height={HEIGHT}
                  points={[
                    { y: yFor(inspectedPoint.baselineUsd), color: BASELINE },
                    { y: yFor(inspectedPoint.actualUsd), color: SPEND },
                  ]}
                />
              ) : null}
            </ChartFrame>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <Legend
                entries={[
                  { label: "Actual spend", color: SPEND, line: true },
                  { label: "Same work without caching", color: BASELINE, line: true },
                ]}
              />
              {budgetLimit && !budgetInView ? (
                <span className="text-[11px] text-content-muted">
                  Well under your ${budgetLimit} monthly budget
                </span>
              ) : null}
            </div>
          </>
        )}

        <span className="sr-only">
          <table>
            <caption>Cumulative spend trajectory vs counterfactual baseline</caption>
            <thead>
              <tr>
                <th scope="col">Bucket</th>
                <th scope="col">Actual Spend</th>
                <th scope="col">Baseline Cost</th>
                <th scope="col">Net Savings</th>
              </tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={p.key}>
                  <td>{p.key}</td>
                  <td>{formatUsd(p.actualUsd)}</td>
                  <td>{formatUsd(p.baselineUsd)}</td>
                  <td>{formatUsd(p.netSavingsUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </span>
      </div>
    </UsageCard>
  );
}
