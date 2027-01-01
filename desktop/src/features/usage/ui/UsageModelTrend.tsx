import { useMemo } from "react";
import type { ModelSeriesRow } from "../model/usageApi";
import { formatExactTokens, formatTokenCount } from "../model/usageAnalytics";
import { buildTimeline, niceScale } from "../model/usageTimeline";
import { Legend, useInspection, UsageColumns, type ColumnSeries } from "./UsageChart";
import { BusyNote, ChartTooltip, EmptyNote, SourceBadge, UsageCard } from "./UsagePrimitives";

const TOP_MODELS = 5;

export function UsageModelTrend({
  rows,
  fromDate = null,
  toDate = null,
  loading = false,
}: {
  rows: ModelSeriesRow[];
  fromDate?: string | null;
  toDate?: string | null;
  loading?: boolean;
}) {
  const { timeline, series, values } = useMemo(() => {
    const totals = new Map<string, number>();
    for (const row of rows) {
      totals.set(row.modelId, (totals.get(row.modelId) ?? 0) + row.totals.total);
    }
    const ranked = [...totals.entries()]
      .filter(([, total]) => total > 0)
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
      .map(([model]) => model);
    const top = ranked.slice(0, TOP_MODELS);
    const series: ColumnSeries[] = top.map((model, index) => ({
      key: `model:${model}`,
      label: model,
      color: `var(--usage-${index + 1})`,
    }));
    if (ranked.length > top.length) {
      series.push({ key: "other", label: "Other models", color: "var(--usage-other)" });
    }
    const timeline = buildTimeline(
      rows.map((row) => row.bucket),
      fromDate,
      toDate,
    );
    const values = timeline.buckets.map(() => series.map(() => 0));
    for (const row of rows) {
      if (!(row.totals.total > 0)) continue;
      const at = top.indexOf(row.modelId);
      const column = values[timeline.indexOf(row.bucket)];
      if (column) column[at < 0 ? top.length : at] += row.totals.total;
    }
    return { timeline, series, values };
  }, [rows, fromDate, toDate]);

  const inspection = useInspection(values.length);
  const scale = niceScale(
    Math.max(0, ...values.map((column) => column.reduce((sum, value) => sum + value, 0))),
  );

  return (
    <UsageCard
      title="Models over time"
      description={`Tokens per ${timeline.unit}, by model`}
      badge={<SourceBadge source="local-turn-log" />}
    >
      {series.length === 0 ? (
        loading ? (
          <BusyNote />
        ) : (
          <EmptyNote>No model usage in this range.</EmptyNote>
        )
      ) : (
        <>
          <UsageColumns
            label={`Tokens by model per ${timeline.unit}. Use arrow keys to inspect.`}
            labels={timeline.buckets.map((bucket) => bucket.label)}
            series={series}
            values={values}
            ticks={scale.ticks}
            max={scale.max}
            format={formatTokenCount}
            inspection={inspection}
            tooltip={(index) => (
              <ChartTooltip
                title={timeline.buckets[index].title}
                rows={series
                  .map((entry, at) => ({
                    label: entry.label,
                    value: formatTokenCount(values[index][at]),
                    color: entry.color,
                  }))
                  .filter((_, at) => values[index][at] > 0)}
                note={values[index].some((value) => value > 0) ? undefined : "No tokens recorded"}
              />
            )}
          />
          <div className="mt-3">
            <Legend entries={series} />
          </div>
          <span className="sr-only">
            <table>
              <caption>Tokens by model per {timeline.unit}</caption>
              <thead>
                <tr>
                  <th scope="col">Bucket</th>
                  {series.map((entry) => (
                    <th key={entry.key} scope="col">
                      {entry.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {timeline.buckets.map((bucket, index) => (
                  <tr key={bucket.key}>
                    <td>{bucket.key}</td>
                    {values[index].map((value, at) => (
                      <td key={series[at].key}>{formatExactTokens(value)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </span>
        </>
      )}
    </UsageCard>
  );
}
