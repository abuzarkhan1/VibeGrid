import { useEffect, useMemo } from "react";
import type { BreakdownRow } from "../model/usageApi";
import {
  emptyTotals,
  formatExactTokens,
  formatTokenCount,
  sumTotals,
} from "../model/usageAnalytics";
import { formatUsd } from "../model/modelPricing";
import type { CostSeriesPoint } from "../model/usageCost";
import { buildTimeline, niceScale } from "../model/usageTimeline";
import { Segmented } from "../../../shared/ui/Segmented";
import {
  Legend,
  useInspection,
  UsageColumns,
  type ColumnSeries,
} from "./UsageChart";
import {
  BusyNote,
  ChartTooltip,
  EmptyNote,
  SourceBadge,
  UsageCard,
} from "./UsagePrimitives";

export type ChartUnit = "tokens" | "cost";

const UNITS: { value: ChartUnit; label: string }[] = [
  { value: "tokens", label: "Tokens" },
  { value: "cost", label: "Cost" },
];

const TOKEN_KEYS = ["cacheRead", "input", "output", "cacheWrite"] as const;
const TOKEN_SERIES: ColumnSeries[] = [
  { key: "cacheRead", label: "Cache read", color: "var(--usage-tone-1)" },
  { key: "input", label: "Input", color: "var(--usage-tone-2)" },
  { key: "output", label: "Output", color: "var(--usage-tone-3)" },
  { key: "cacheWrite", label: "Cache write", color: "var(--usage-tone-4)" },
];
const COST_SERIES: ColumnSeries[] = [
  { key: "estimated", label: "Estimate", color: "var(--color-usage-accent)" },
];

export function UsageDailyChart({
  seriesRows,
  costPoints,
  unit,
  onUnitChange,
  fromDate = null,
  toDate = null,
  loading = false,
  bare = false,
  headline,
}: {
  seriesRows: BreakdownRow[];
  costPoints: CostSeriesPoint[];
  unit: ChartUnit;
  onUnitChange: (unit: ChartUnit) => void;
  fromDate?: string | null;
  toDate?: string | null;
  loading?: boolean;
  bare?: boolean;
  headline?: string;
}) {
  const { timeline, rows } = useMemo(() => {
    const timeline = buildTimeline(
      [...seriesRows.map((row) => row.key), ...costPoints.map((point) => point.bucket)],
      fromDate,
      toDate,
    );
    const rows = timeline.buckets.map((bucket) => ({
      ...bucket,
      totals: emptyTotals(),
      estimatedUsd: 0,
      reportedUsd: 0,
      unpricedTokens: 0,
    }));
    for (const row of seriesRows) {
      const bucket = rows[timeline.indexOf(row.key)];
      if (bucket) bucket.totals = sumTotals([bucket.totals, row.totals]);
    }
    for (const point of costPoints) {
      const bucket = rows[timeline.indexOf(point.bucket)];
      if (!bucket) continue;
      bucket.estimatedUsd += point.estimatedUsd;
      bucket.reportedUsd += point.reportedUsd;
      bucket.unpricedTokens += point.unpricedTokens;
    }
    return { timeline, rows };
  }, [seriesRows, costPoints, fromDate, toDate]);

  const tokens = unit === "tokens";
  const inspection = useInspection(rows.length);
  const { setIndex } = inspection;
  useEffect(() => setIndex(null), [unit, rows, setIndex]);

  const values = rows.map((row) =>
    tokens ? TOKEN_KEYS.map((key) => row.totals[key]) : [row.estimatedUsd],
  );
  const sums = values.map((column) => column.reduce((sum, value) => sum + value, 0));
  const peak = Math.max(0, ...sums);
  const scale = niceScale(peak);
  const average =
    rows.length > 2 ? sums.reduce((sum, value) => sum + value, 0) / rows.length : null;
  const unpriced = rows.reduce((sum, row) => sum + row.unpricedTokens, 0);
  const format = tokens ? formatTokenCount : formatUsd;
  const active = inspection.index == null ? null : rows[inspection.index];
  const shownTotal = active
    ? tokens
      ? active.totals.total
      : active.estimatedUsd
    : rows.reduce((sum, row) => sum + (tokens ? row.totals.total : row.estimatedUsd), 0);
  const caption = `${tokens ? "Token usage" : "Estimated cost"} per ${timeline.unit}`;
  const hasData = peak > 0 || (!tokens && rows.some((row) => row.reportedUsd > 0));

  return (
    <UsageCard
      bare={bare}
      title={timeline.unit === "week" ? "Weekly usage" : "Daily usage"}
      badge={<SourceBadge source={tokens ? "local-turn-log" : "estimate"} />}
      action={
        <Segmented
          label="Chart unit"
          value={unit}
          options={UNITS}
          onChange={onUnitChange}
          fitContent
        />
      }
    >
      {!hasData ? (
        loading ? (
          <BusyNote />
        ) : (
          <EmptyNote>
            {tokens
              ? "No tokens recorded in this range."
              : "No estimated or reported cost in this range."}
          </EmptyNote>
        )
      ) : (
        <>
          {headline ? (
            <div data-usage-headline className="-mt-2 mb-1 flex flex-wrap items-baseline gap-x-2.5">
              <span className="text-[20px] font-semibold leading-7 tracking-[-0.02em] tabular-nums text-content">
                {format(shownTotal)}
              </span>
              <span className="text-[12px] text-content-muted">
                {active ? active.title : headline}
              </span>
            </div>
          ) : null}
          <UsageColumns
            height={200}
            key={unit}
            label={`${caption}. Use arrow keys to inspect buckets.`}
            labels={rows.map((row) => row.label)}
            series={tokens ? TOKEN_SERIES : COST_SERIES}
            values={values}
            ticks={scale.ticks}
            max={scale.max}
            format={format}
            average={average}
            inspection={inspection}
            tooltip={(index) => {
              const row = rows[index];
              return (
                <ChartTooltip
                  title={row.title}
                  rows={
                    tokens
                      ? [
                          ...TOKEN_SERIES.map((entry, at) => ({
                            label: entry.label,
                            value: formatExactTokens(row.totals[TOKEN_KEYS[at]]),
                            color: entry.color,
                          })),
                          { label: "Total", value: formatExactTokens(row.totals.total) },
                          { label: "Turns", value: formatExactTokens(row.totals.turns) },
                        ]
                      : [
                          {
                            label: "Estimate",
                            value: formatUsd(row.estimatedUsd),
                            color: COST_SERIES[0].color,
                          },
                          {
                            label: "Reported",
                            value: row.reportedUsd > 0 ? formatUsd(row.reportedUsd) : "—",
                          },
                        ]
                  }
                  note={
                    !tokens && row.unpricedTokens > 0
                      ? `${formatTokenCount(row.unpricedTokens)} unpriced tokens are excluded from the estimate.`
                      : undefined
                  }
                />
              );
            }}
          />
          <span className="sr-only">
            <table>
              <caption>{caption}</caption>
              <thead>
                <tr>
                  <th scope="col">Bucket</th>
                  {(tokens
                    ? ["Input", "Output", "Cache read", "Cache write", "Total", "Turns"]
                    : ["Estimated", "Reported", "Unpriced tokens"]
                  ).map((heading) => (
                    <th key={heading} scope="col">
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.key}>
                    <td>{row.key}</td>
                    {(tokens
                      ? [
                          formatExactTokens(row.totals.input),
                          formatExactTokens(row.totals.output),
                          formatExactTokens(row.totals.cacheRead),
                          formatExactTokens(row.totals.cacheWrite),
                          formatExactTokens(row.totals.total),
                          formatExactTokens(row.totals.turns),
                        ]
                      : [
                          formatUsd(row.estimatedUsd),
                          row.reportedUsd > 0 ? formatUsd(row.reportedUsd) : "—",
                          formatExactTokens(row.unpricedTokens),
                        ]
                    ).map((value, index) => (
                      <td key={index}>{value}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </span>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            {tokens ? <Legend entries={TOKEN_SERIES} /> : <span />}
            <span aria-live="polite" className="text-[11px] tabular-nums text-content-muted">
              {active
                ? `${active.key} · ${tokens ? `${formatExactTokens(active.totals.total)} tokens` : formatUsd(active.estimatedUsd)}`
                : `Peak ${format(peak)}${!tokens && unpriced > 0 ? ` · ${formatTokenCount(unpriced)} unpriced tokens excluded` : ""}`}
            </span>
          </div>
        </>
      )}
    </UsageCard>
  );
}
