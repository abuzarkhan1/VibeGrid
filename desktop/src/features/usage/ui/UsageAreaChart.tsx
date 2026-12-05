import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import type { BreakdownRow } from "../model/usageApi";
import type { SeriesGranularity } from "../model/usageData";
import { formatExactTokens, formatTokenCount } from "../model/usageAnalytics";
import { formatUsd } from "../model/modelPricing";
import type { CostSeriesPoint } from "../model/usageCost";
import { Segmented } from "../../../shared/ui/Segmented";
import {
  BusyNote,
  ChartTooltip,
  EmptyNote,
  SourceBadge,
  UsageCard,
} from "./UsagePrimitives";

const HEIGHT = 240;
const PAD_TOP = 14;
const PAD_BOTTOM = 24;
const PAD_LEFT = 46;
const PAD_RIGHT = 8;

export type ChartUnit = "tokens" | "cost";

const UNITS: { value: ChartUnit; label: string }[] = [
  { value: "tokens", label: "Tokens" },
  { value: "cost", label: "Cost" },
];

const TOKEN_SERIES = [
  {
    key: "input",
    label: "Input",
    fill: "fill-amber-500/60 dark:fill-amber-400/60",
    swatch: "bg-amber-400",
  },
  {
    key: "output",
    label: "Output",
    fill: "fill-emerald-500/70 dark:fill-emerald-400/70",
    swatch: "bg-state-done",
  },
  {
    key: "cacheRead",
    label: "Cache read",
    fill: "fill-sky-500/50 dark:fill-sky-400/50",
    swatch: "bg-sky-400",
  },
  {
    key: "cacheWrite",
    label: "Cache write",
    fill: "fill-indigo-500/40 dark:fill-indigo-400/40",
    swatch: "bg-indigo-400",
  },
] as const;

const COST_SERIES = [
  {
    key: "estimated",
    label: "Estimate",
    fill: "fill-accent/60",
    swatch: "bg-accent/60",
  },
  {
    key: "reported",
    label: "Reported",
    fill: "fill-content/35",
    swatch: "bg-content/35",
  },
] as const;

type SeriesDef = { key: string; label: string; fill: string; swatch: string };

type Bucket = {
  key: string;
  label: string;
  segments: { key: string; value: number }[];
  total: number;
  turns: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  estimatedUsd: number;
  reportedUsd: number;
  unpricedTokens: number;
};

function formatBucket(key: string, includeYear: boolean): string {
  if (key.length === 7) {
    const date = new Date(`${key}-01T12:00:00`);
    if (Number.isNaN(date.getTime())) return key;
    return date.toLocaleDateString(undefined, {
      month: "short",
      year: includeYear ? "numeric" : undefined,
    });
  }
  const date = new Date(`${key}T12:00:00`);
  if (Number.isNaN(date.getTime())) return key;
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(includeYear ? { year: "numeric" as const } : {}),
  });
}

function buildBuckets(
  seriesRows: BreakdownRow[],
  costPoints: CostSeriesPoint[],
  unit: ChartUnit,
  includeYear: boolean,
): Bucket[] {
  if (unit === "tokens") {
    return [...seriesRows]
      .sort((left, right) => left.key.localeCompare(right.key))
      .map((row) => {
        const totals = row.totals;
        return {
          key: row.key,
          label: formatBucket(row.key, includeYear),
          segments: TOKEN_SERIES.map((series) => ({
            key: series.key,
            value: totals[series.key],
          })),
          total: totals.total,
          turns: totals.turns,
          input: totals.input,
          output: totals.output,
          cacheRead: totals.cacheRead,
          cacheWrite: totals.cacheWrite,
          estimatedUsd: 0,
          reportedUsd: 0,
          unpricedTokens: 0,
        };
      });
  }
  return [...costPoints]
    .sort((left, right) => left.bucket.localeCompare(right.bucket))
    .map((point) => ({
      key: point.bucket,
      label: formatBucket(point.bucket, includeYear),
      segments: [
        { key: "estimated", value: point.estimatedUsd },
        { key: "reported", value: point.reportedUsd },
      ],
      total: point.estimatedUsd + point.reportedUsd,
      turns: 0,
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      estimatedUsd: point.estimatedUsd,
      reportedUsd: point.reportedUsd,
      unpricedTokens: point.unpricedTokens,
    }));
}

/** The hero chart: stacked area buckets with pointer and keyboard inspection. */
export function UsageAreaChart({
  seriesRows,
  costPoints,
  granularity,
  unit,
  onUnitChange,
  includeYear = false,
  loading = false,
}: {
  seriesRows: BreakdownRow[];
  costPoints: CostSeriesPoint[];
  granularity: SeriesGranularity;
  unit: ChartUnit;
  onUnitChange: (unit: ChartUnit) => void;
  includeYear?: boolean;
  loading?: boolean;
}) {
  const wrap = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(960);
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

  const buckets = useMemo(
    () => buildBuckets(seriesRows, costPoints, unit, includeYear),
    [seriesRows, costPoints, unit, includeYear],
  );
  const max = useMemo(
    () => buckets.reduce((best, bucket) => Math.max(best, bucket.total), 0),
    [buckets],
  );
  const hasData = buckets.length > 0 && max > 0;
  const unpriced = useMemo(
    () => buckets.reduce((sum, bucket) => sum + bucket.unpricedTokens, 0),
    [buckets],
  );
  const series: readonly SeriesDef[] = unit === "tokens" ? TOKEN_SERIES : COST_SERIES;
  const active = inspected == null ? null : (buckets[inspected] ?? null);

  // A filter change can leave the inspected index past the new series.
  useEffect(() => {
    setInspected(null);
  }, [unit, granularity]);

  const moveInspection = (step: number | "first" | "last") => {
    if (buckets.length === 0) return;
    const current = inspected ?? buckets.length - 1;
    const next =
      step === "first"
        ? 0
        : step === "last"
          ? buckets.length - 1
          : Math.min(buckets.length - 1, Math.max(0, current + step));
    setInspected(next);
  };

  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      moveInspection(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      moveInspection(1);
    } else if (event.key === "Home") {
      event.preventDefault();
      moveInspection("first");
    } else if (event.key === "End") {
      event.preventDefault();
      moveInspection("last");
    } else if (event.key === "Escape") {
      setInspected(null);
    }
  };

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (buckets.length === 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(
      1,
      Math.max(0, (event.clientX - rect.left) / rect.width),
    );
    const plotRatio = Math.min(
      1,
      Math.max(
        0,
        (ratio * width - PAD_LEFT) / Math.max(1, width - PAD_LEFT - PAD_RIGHT),
      ),
    );
    const index =
      buckets.length === 1
        ? 0
        : Math.round(plotRatio * (buckets.length - 1));
    setInspected(index);
  };

  const formatter = (value: number) =>
    unit === "tokens" ? formatTokenCount(value) : formatUsd(value);
  const tooltip =
    active == null ? null : (
      <div
        data-usage-tooltip
        className="pointer-events-none absolute top-1 z-10"
        style={tooltipPlacement(active, buckets, width)}
      >
        <ChartTooltip
          title={active.key}
          rows={
            unit === "tokens"
              ? [
                  { label: "Input", value: formatExactTokens(active.input), swatch: TOKEN_SERIES[0].swatch },
                  { label: "Output", value: formatExactTokens(active.output), swatch: TOKEN_SERIES[1].swatch },
                  { label: "Cache read", value: formatExactTokens(active.cacheRead), swatch: TOKEN_SERIES[2].swatch },
                  { label: "Cache write", value: formatExactTokens(active.cacheWrite), swatch: TOKEN_SERIES[3].swatch },
                  { label: "Total", value: formatExactTokens(active.total) },
                ]
              : [
                  { label: "Estimate", value: formatUsd(active.estimatedUsd), swatch: COST_SERIES[0].swatch },
                  { label: "Reported", value: active.reportedUsd > 0 ? formatUsd(active.reportedUsd) : "—", swatch: COST_SERIES[1].swatch },
                ]
          }
          note={
            unit === "cost" && active.unpricedTokens > 0
              ? `${formatTokenCount(active.unpricedTokens)} unpriced tokens are excluded from the estimate.`
              : undefined
          }
        />
      </div>
    );

  return (
    <UsageCard
      title="Daily usage"
      badge={
        <SourceBadge source={unit === "tokens" ? "local-turn-log" : "estimate"} />
      }
      action={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Segmented
            label="Chart unit"
            value={unit}
            options={UNITS}
            onChange={onUnitChange}
            fitContent
          />
        </div>
      }
    >
      {!hasData ? (
        loading ? (
          <BusyNote />
        ) : (
          <EmptyNote>
            {unit === "tokens"
              ? "No tokens recorded in this range."
              : "No estimated or reported cost in this range."}
          </EmptyNote>
        )
      ) : (
        <>
          <span id={hintId} className="sr-only">
            Use the left and right arrow keys to inspect each time bucket. Home
            and End jump to the first and last bucket, and Escape clears the
            inspection.
          </span>
          <div ref={wrap} className="relative">
            <svg
              viewBox={`0 0 ${width} ${HEIGHT}`}
              style={{ height: HEIGHT }}
              className="block w-full max-w-[960px] focus-visible:outline-2 focus-visible:outline-ring"
              role="img"
              tabIndex={0}
              aria-label={`${unit === "tokens" ? "Token usage" : "Estimated cost"} per ${granularity}. Use arrow keys to inspect buckets.`}
              aria-describedby={hintId}
              onKeyDown={handleKeyDown}
              onPointerMove={handlePointerMove}
              onPointerLeave={() => setInspected(null)}
            >
              <title>
                {unit === "tokens" ? "Token usage" : "Estimated cost"} per{" "}
                {granularity}
              </title>
              <Plot
                buckets={buckets}
                width={width}
                max={max}
                series={series}
                inspected
                inspectedIndex={inspected}
                format={formatter}
              />
            </svg>
            {tooltip}
          </div>
          <span className="sr-only"><table>
            <caption>
              {unit === "tokens"
                ? "Token usage"
                : "Estimated cost"}{" "}
              per {granularity}
            </caption>
            <thead>
              <tr>
                <th scope="col">Bucket</th>
                {unit === "tokens" ? (
                  <>
                    <th scope="col">Input</th>
                    <th scope="col">Output</th>
                    <th scope="col">Cache read</th>
                    <th scope="col">Cache write</th>
                    <th scope="col">Total</th>
                    <th scope="col">Turns</th>
                  </>
                ) : (
                  <>
                    <th scope="col">Estimated</th>
                    <th scope="col">Reported</th>
                    <th scope="col">Unpriced tokens</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {buckets.map((bucket) => (
                <tr key={bucket.key}>
                  <td>{bucket.key}</td>
                  {unit === "tokens" ? (
                    <>
                      <td>{formatExactTokens(bucket.input)}</td>
                      <td>{formatExactTokens(bucket.output)}</td>
                      <td>{formatExactTokens(bucket.cacheRead)}</td>
                      <td>{formatExactTokens(bucket.cacheWrite)}</td>
                      <td>{formatExactTokens(bucket.total)}</td>
                      <td>{bucket.turns}</td>
                    </>
                  ) : (
                    <>
                      <td>{formatUsd(bucket.estimatedUsd)}</td>
                      <td>
                        {bucket.reportedUsd > 0
                          ? formatUsd(bucket.reportedUsd)
                          : "—"}
                      </td>
                      <td>{formatExactTokens(bucket.unpricedTokens)}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table></span>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-content-muted">
            {series.map((entry) => (
              <span key={entry.key} className="inline-flex items-center gap-1.5">
                <span
                  className={`size-2 rounded-[2px] ${entry.swatch}`}
                  aria-hidden
                />
                {entry.label}
              </span>
            ))}
            <span className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1">
              <span aria-live="polite">
                {active ? (
                  <>
                    <span className="tabular-nums text-content/70">
                      {active.key}
                    </span>{" "}
                    ·{" "}
                    <span className="tabular-nums text-content/60">
                      {unit === "tokens"
                        ? formatExactTokens(active.total)
                        : formatUsd(active.total)}
                    </span>{" "}
                    {unit === "tokens" ? "tokens" : "cost"}
                  </>
                ) : (
                  <>
                    Latest{" "}
                    <span className="tabular-nums text-content/60">
                      {formatter(buckets[buckets.length - 1]?.total ?? 0)}
                    </span>{" "}
                    {unit === "tokens" ? "tokens" : "estimated"}
                  </>
                )}
              </span>
              <span className="tabular-nums">
                Peak {formatter(max)} {unit === "tokens" ? "tokens" : "USD"}
              </span>
              {unit === "cost" && unpriced > 0 ? (
                <span>{formatTokenCount(unpriced)} unpriced tokens excluded</span>
              ) : null}
            </span>
          </div>
        </>
      )}
    </UsageCard>
  );
}

function tooltipPlacement(
  bucket: Bucket,
  buckets: Bucket[],
  width: number,
): { left: string; transform: string } {
  const index = buckets.indexOf(bucket);
  const plotWidth = Math.max(1, width - PAD_LEFT - PAD_RIGHT);
  const x =
    buckets.length === 1
      ? PAD_LEFT + plotWidth / 2
      : PAD_LEFT + (index / (buckets.length - 1)) * plotWidth;
  const tooltipWidth = 230;
  const PAD_MARGIN = 12;
  const clampedX = Math.max(
    PAD_MARGIN,
    Math.min(width - tooltipWidth - PAD_MARGIN, x - tooltipWidth / 2),
  );
  return {
    left: `${clampedX}px`,
    transform: "none",
  };
}

function Plot({
  buckets,
  width,
  max,
  series,
  inspected,
  inspectedIndex,
  format,
}: {
  buckets: Bucket[];
  width: number;
  max: number;
  series: readonly SeriesDef[];
  inspected: boolean;
  inspectedIndex: number | null;
  format: (value: number) => string;
}) {
  const plotWidth = Math.max(1, width - PAD_LEFT - PAD_RIGHT);
  const plotHeight = HEIGHT - PAD_TOP - PAD_BOTTOM;
  const xs = buckets.map((_, index) =>
    buckets.length === 1
      ? PAD_LEFT + plotWidth / 2
      : PAD_LEFT + (index / (buckets.length - 1)) * plotWidth,
  );
  const y = (value: number) =>
    PAD_TOP + plotHeight * (1 - Math.min(1, value / Math.max(1, max)));

  const bands: { key: string; d: string; className: string }[] = [];
  let lower = buckets.map(() => 0);
  for (const entry of series) {
    const upper = lower.map(
      (value, index) =>
        value + (buckets[index].segments.find((s) => s.key === entry.key)?.value ?? 0),
    );
    bands.push({
      key: entry.key,
      d: bandPath(buckets, xs, upper, lower, y, width),
      className: entry.fill,
    });
    lower = upper;
  }
  const topLine =
    buckets.length === 1
      ? `M${PAD_LEFT},${y(lower[0]).toFixed(1)} L${width - PAD_RIGHT},${y(lower[0]).toFixed(1)}`
      : xs
          .map(
            (x, index) =>
              `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y(lower[index]).toFixed(1)}`,
          )
          .join(" ");
  const inspectedX =
    inspectedIndex == null ? null : xs[inspectedIndex] ?? null;
  const inspectedY =
    inspectedIndex == null ? null : y(buckets[inspectedIndex]?.total ?? 0);

  return (
    <g>
      {[0, 0.5, 1].map((fraction) => {
        const gridY = PAD_TOP + plotHeight * (1 - fraction);
        return (
          <g key={fraction}>
            <line
              x1={PAD_LEFT}
              x2={width - PAD_RIGHT}
              y1={gridY}
              y2={gridY}
              stroke="currentColor"
              strokeOpacity={fraction === 0 ? 0.18 : 0.08}
              strokeWidth={1}
            />
            <text
              x={PAD_LEFT - 6}
              y={gridY + 3}
              textAnchor="end"
              fontSize={10}
              fill="currentColor"
              fillOpacity={0.55}
            >
              {format(max * fraction)}
            </text>
          </g>
        );
      })}
      {bands.map((band) =>
        band.d ? (
          <path key={band.key} d={band.d} className={band.className} />
        ) : null,
      )}
      <path
        d={topLine}
        className="fill-none stroke-accent"
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {inspected && inspectedX != null && inspectedY != null ? (
        <g data-usage-crosshair>
          <line
            x1={inspectedX}
            x2={inspectedX}
            y1={PAD_TOP}
            y2={PAD_TOP + plotHeight}
            stroke="currentColor"
            strokeOpacity={0.25}
            strokeDasharray="3 3"
          />
          <circle
            cx={inspectedX}
            cy={inspectedY}
            r={3.5}
            className="fill-accent"
          />
        </g>
      ) : null}
      {buckets.map((bucket, index) => {
        const isFirst = index === 0;
        const isLast = index === buckets.length - 1;
        const isMiddle = index === Math.floor(buckets.length / 2);
        if (!isFirst && !isLast && !isMiddle) return null;
        return (
          <text
            key={bucket.key}
            x={
              isFirst
                ? PAD_LEFT
                : isLast
                  ? width - PAD_RIGHT
                  : xs[index]
            }
            y={HEIGHT - 4}
            textAnchor={isFirst ? "start" : isLast ? "end" : "middle"}
            fontSize={10}
            fill="currentColor"
            fillOpacity={0.55}
          >
            {bucket.label}
          </text>
        );
      })}
    </g>
  );
}

function bandPath(
  buckets: Bucket[],
  xs: number[],
  upper: number[],
  lower: number[],
  y: (value: number) => number,
  width: number,
): string {
  if (upper.every((value) => value <= 0)) return "";
  if (buckets.length === 1) {
    return `M${PAD_LEFT},${y(upper[0]).toFixed(1)} L${width - PAD_RIGHT},${y(upper[0]).toFixed(1)} L${width - PAD_RIGHT},${y(lower[0]).toFixed(1)} L${PAD_LEFT},${y(lower[0]).toFixed(1)} Z`;
  }
  const forward = xs
    .map(
      (x, index) =>
        `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y(upper[index]).toFixed(1)}`,
    )
    .join(" ");
  const backward = xs
    .map((_, index) => xs.length - 1 - index)
    .map(
      (index) =>
        `L${xs[index].toFixed(1)},${y(lower[index]).toFixed(1)}`,
    )
    .join(" ");
  return `${forward} ${backward} Z`;
}
