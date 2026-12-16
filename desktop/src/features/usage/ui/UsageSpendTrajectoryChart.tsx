import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import type { CostSeriesPoint, CostSummary } from "../model/usageCost";
import { formatUsd } from "../model/modelPricing";
import {
  BusyNote,
  ChartTooltip,
  EmptyNote,
  SourceBadge,
  UsageCard,
} from "./UsagePrimitives";
import type { UsageBudget } from "../../settings/model/usageBudget";

const HEIGHT = 240;
const PAD_TOP = 14;
const PAD_BOTTOM = 26;
const PAD_LEFT = 52;
const PAD_RIGHT = 12;

type TrajectoryPoint = {
  key: string;
  label: string;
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
  const wrap = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(600);
  const [inspected, setInspected] = useState<number | null>(null);
  const hintId = useId();

  useEffect(() => {
    const element = wrap.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width;
      if (next && next > 0) setWidth(Math.round(next));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const points = useMemo<TrajectoryPoint[]>(() => {
    return costPoints.map((point) => ({
      key: point.bucket,
      label: point.bucket,
      actualUsd: point.cumulativeEstimatedUsd ?? point.estimatedUsd,
      baselineUsd: point.cumulativeBaselineUsd ?? (point.baselineUsd || point.estimatedUsd),
      netSavingsUsd: point.cumulativeNetSavingsUsd ?? (point.netSavingsUsd || 0),
      unpricedTokens: point.unpricedTokens,
    }));
  }, [costPoints]);

  const budgetLimit = budget?.enabled && budget.monthlyBudgetUsd ? budget.monthlyBudgetUsd : null;

  const maxCost = useMemo(() => {
    let peak = budgetLimit ?? 0;
    for (const p of points) {
      if (p.actualUsd > peak) peak = p.actualUsd;
      if (p.baselineUsd > peak) peak = p.baselineUsd;
    }
    return peak > 0 ? peak * 1.15 : 10;
  }, [points, budgetLimit]);

  const plotWidth = Math.max(1, width - PAD_LEFT - PAD_RIGHT);
  const plotHeight = Math.max(1, HEIGHT - PAD_TOP - PAD_BOTTOM);

  const xFor = (index: number) => {
    if (points.length <= 1) return PAD_LEFT + plotWidth / 2;
    return PAD_LEFT + (index / (points.length - 1)) * plotWidth;
  };

  const yFor = (value: number) => {
    const fraction = Math.max(0, Math.min(1, value / maxCost));
    return PAD_TOP + plotHeight * (1 - fraction);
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
    const zeroY = (PAD_TOP + plotHeight).toFixed(1);
    return `${line} L ${xFor(points.length - 1).toFixed(1)} ${zeroY} L ${xFor(0).toFixed(1)} ${zeroY} Z`;
  }, [points, plotWidth, maxCost]);

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (points.length === 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left - PAD_LEFT;
    const index = Math.round((x / plotWidth) * (points.length - 1));
    const clamped = Math.max(0, Math.min(points.length - 1, index));
    setInspected(clamped);
  };

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (points.length === 0) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setInspected((curr) => (curr == null ? points.length - 1 : Math.max(0, curr - 1)));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setInspected((curr) => (curr == null ? 0 : Math.min(points.length - 1, curr + 1)));
    } else if (event.key === "Home") {
      event.preventDefault();
      setInspected(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setInspected(points.length - 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setInspected(null);
    }
  };

  const inspectedPoint = inspected != null ? points[inspected] : null;

  return (
    <UsageCard
      title="Spend & Savings Trajectory"
      badge={<SourceBadge source="estimate" />}
      action={
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-content/60">
          {costSummary.netSavingsUsd >= 0 ? (
            <span className="rounded bg-state-done/10 px-1.5 py-0.5 font-medium text-state-done">
              Saved {formatUsd(costSummary.netSavingsUsd)} ({costSummary.savingsMultiplier.toFixed(1)}x ROI)
            </span>
          ) : (
            <span className="rounded bg-state-waiting/10 px-1.5 py-0.5 font-medium text-state-waiting-fg">
              +{formatUsd(Math.abs(costSummary.netSavingsUsd))} cache write overhead
            </span>
          )}
          <span className="flex items-center gap-1.5">
            <span className="inline-block size-2 rounded-full bg-[var(--color-chart-1)]" />
            Actual spend
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block size-2 rounded-full border border-dashed border-content-muted" />
            Baseline (no cache)
          </span>
          {budgetLimit ? (
            <span className="flex items-center gap-1.5 text-state-danger">
              <span className="inline-block h-0.5 w-3 bg-state-danger" />
              Budget (${budgetLimit})
            </span>
          ) : null}
        </div>
      }
    >
      <div ref={wrap} className="relative flex flex-col gap-2">
        {loading ? (
          <BusyNote />
        ) : points.length === 0 ? (
          <EmptyNote>No spend records for this period.</EmptyNote>
        ) : (
          <>
            <svg
              viewBox={`0 0 ${width} ${HEIGHT}`}
              width={width}
              height={HEIGHT}
              role="img"
              tabIndex={0}
              aria-describedby={hintId}
              onPointerMove={onPointerMove}
              onPointerLeave={() => setInspected(null)}
              onKeyDown={onKeyDown}
              className="select-none focus-visible:outline-2 focus-visible:outline-ring"
            >
              <defs>
                <linearGradient id="spend-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-chart-1)" stopOpacity="0.25" />
                  <stop offset="100%" stopColor="var(--color-chart-1)" stopOpacity="0.0" />
                </linearGradient>
                <linearGradient id="savings-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-state-done)" stopOpacity="0.18" />
                  <stop offset="100%" stopColor="var(--color-chart-1)" stopOpacity="0.08" />
                </linearGradient>
                <linearGradient id="surcharge-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-state-danger)" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="var(--color-warn-fg)" stopOpacity="0.08" />
                </linearGradient>
              </defs>

              {/* Y Grid Ticks */}
              {[0, 0.5, 1].map((pct) => {
                const y = PAD_TOP + plotHeight * (1 - pct);
                const value = maxCost * pct;
                return (
                  <g key={pct}>
                    <line
                      x1={PAD_LEFT}
                      y1={y}
                      x2={PAD_LEFT + plotWidth}
                      y2={y}
                      stroke="currentColor"
                      strokeOpacity="0.08"
                    />
                    <text
                      x={PAD_LEFT - 8}
                      y={y + 3}
                      textAnchor="end"
                      className="fill-content/40 text-[9px] tabular-nums font-mono"
                    >
                      {formatUsd(value)}
                    </text>
                  </g>
                );
              })}

              {/* Budget Limit Reference Line */}
              {budgetLimit && yFor(budgetLimit) >= PAD_TOP ? (
                <g>
                  <line
                    x1={PAD_LEFT}
                    y1={yFor(budgetLimit)}
                    x2={PAD_LEFT + plotWidth}
                    y2={yFor(budgetLimit)}
                    stroke="var(--color-state-danger)"
                    strokeWidth="1.5"
                    strokeDasharray="4 3"
                  />
                  <text
                    x={PAD_LEFT + plotWidth - 4}
                    y={yFor(budgetLimit) - 4}
                    textAnchor="end"
                    className="fill-state-danger text-[9px] font-medium"
                  >
                    Budget Cap (${budgetLimit})
                  </text>
                </g>
              ) : null}

              {/* Savings Cross-over Area */}
              {savingsArea ? (
                <path d={savingsArea} fill="url(#savings-fill)" />
              ) : null}

              {/* Surcharge Cross-over Area */}
              {surchargeArea ? (
                <path d={surchargeArea} fill="url(#surcharge-fill)" />
              ) : null}

              {/* Billed Spend Gradient Fill */}
              {actualArea ? <path d={actualArea} fill="url(#spend-grad)" /> : null}

              {/* Baseline Cost Line (Dotted Slate) */}
              {baselinePath ? (
                <path
                  d={baselinePath}
                  fill="none"
                  stroke="var(--color-content-muted)"
                  strokeWidth="1.5"
                  strokeDasharray="3 3"
                />
              ) : null}

              {/* Actual Billed Spend Line (Solid Cyan) */}
              {actualPath ? (
                <path
                  d={actualPath}
                  fill="none"
                  stroke="var(--color-chart-1)"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : null}

              {/* Scrubber Crosshair */}
              {inspectedPoint && inspected != null ? (
                <g data-usage-crosshair>
                  <line
                    x1={xFor(inspected)}
                    y1={PAD_TOP}
                    x2={xFor(inspected)}
                    y2={PAD_TOP + plotHeight}
                    stroke="currentColor"
                    strokeOpacity="0.25"
                    strokeDasharray="2 2"
                  />
                  <circle
                    cx={xFor(inspected)}
                    cy={yFor(inspectedPoint.actualUsd)}
                    r="4"
                    fill="var(--color-chart-1)"
                    stroke="var(--color-background-base)"
                    strokeWidth="2"
                  />
                  <circle
                    cx={xFor(inspected)}
                    cy={yFor(inspectedPoint.baselineUsd)}
                    r="3.5"
                    fill="var(--color-content-muted)"
                    stroke="var(--color-background-base)"
                    strokeWidth="1.5"
                  />
                </g>
              ) : null}
            </svg>

            {/* Boundary-Clamped Tooltip */}
            {inspectedPoint && inspected != null ? (
              <div
                data-usage-tooltip
                className="absolute z-10 pointer-events-none"
                style={{
                  left: Math.max(
                    12,
                    Math.min(width - 230, xFor(inspected) - 110),
                  ),
                  top:
                    yFor(inspectedPoint.actualUsd) > 130
                      ? Math.max(10, yFor(inspectedPoint.actualUsd) - 115)
                      : yFor(inspectedPoint.actualUsd) + 16,
                }}
              >
                <ChartTooltip
                  title={inspectedPoint.label}
                  rows={[
                    {
                      label: "Actual Spend",
                      value: formatUsd(inspectedPoint.actualUsd),
                      swatch: "bg-[var(--color-chart-1)]",
                    },
                    {
                      label: "Baseline Cost (no cache)",
                      value: formatUsd(inspectedPoint.baselineUsd),
                      swatch: "bg-content-muted",
                    },
                    {
                      label:
                        inspectedPoint.netSavingsUsd >= 0
                          ? "Net Savings"
                          : "Cache Overhead",
                      value:
                        inspectedPoint.netSavingsUsd >= 0
                          ? formatUsd(inspectedPoint.netSavingsUsd)
                          : `+${formatUsd(Math.abs(inspectedPoint.netSavingsUsd))} surcharge`,
                      swatch:
                        inspectedPoint.netSavingsUsd >= 0
                          ? "bg-state-done"
                          : "bg-state-danger",
                    },
                  ]}
                  note={
                    inspectedPoint.netSavingsUsd < 0
                      ? `+${formatUsd(Math.abs(inspectedPoint.netSavingsUsd))} cache write penalty (write surcharges exceeded read hits; 0 reads)`
                      : inspectedPoint.unpricedTokens > 0
                        ? "*Includes unpriced fallback estimates"
                        : undefined
                  }
                />
              </div>
            ) : null}
          </>
        )}

        {/* Screen Reader Table */}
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
                  <td>{p.label}</td>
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
