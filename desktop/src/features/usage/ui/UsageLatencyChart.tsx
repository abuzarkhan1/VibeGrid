import { useMemo } from "react";
import type { BreakdownRow, TurnUsageRow } from "../model/usageApi";
import {
  calculateType7Percentile,
  formatDurationMs,
  formatExactTokens,
} from "../model/usageAnalytics";
import { buildTimeline, niceScale } from "../model/usageTimeline";
import {
  ChartFrame,
  Crosshair,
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

const HEIGHT = 220;
const COLOR = "var(--usage-1)";

export function UsageLatencyChart({
  seriesRows,
  turnRows = [],
  fromDate = null,
  toDate = null,
  loading = false,
}: {
  seriesRows: BreakdownRow[];
  turnRows?: TurnUsageRow[];
  fromDate?: string | null;
  toDate?: string | null;
  loading?: boolean;
}) {
  const { timeline, rows } = useMemo(() => {
    const timeline = buildTimeline(
      seriesRows.map((row) => row.key),
      fromDate,
      toDate,
    );
    const sums = timeline.buckets.map((bucket) => ({
      ...bucket,
      turns: 0,
      durationMs: 0,
      output: 0,
    }));
    for (const row of seriesRows) {
      const bucket = sums[timeline.indexOf(row.key)];
      if (!bucket || !(row.durationMs && row.durationMs > 0)) continue;
      bucket.turns += row.timedTurns ?? row.totals.turns;
      bucket.durationMs += row.durationMs;
      bucket.output += row.timedOutput ?? row.totals.output;
    }
    return {
      timeline,
      rows: sums.map((row) => ({
        ...row,
        averageMs: row.turns > 0 ? row.durationMs / row.turns : null,
        outputPerSecond:
          row.output > 0 && row.durationMs > 0
            ? row.output / (row.durationMs / 1000)
            : null,
      })),
    };
  }, [seriesRows, fromDate, toDate]);

  const durations = useMemo(
    () =>
      turnRows
        .map((row) => row.durationMs ?? 0)
        .filter((value) => value > 0)
        .sort((left, right) => left - right),
    [turnRows],
  );
  const stats = [
    { label: "Median turn", value: calculateType7Percentile(durations, 50) },
    { label: "Slowest 5% take over", value: calculateType7Percentile(durations, 95) },
  ];

  const [measure, width] = useChartWidth();
  const inspection = useInspection(rows.length);
  const peakSeconds =
    Math.max(0, ...rows.map((row) => row.averageMs ?? 0)) / 1000;
  const scale = niceScale(peakSeconds, 3);
  const plotWidth = Math.max(1, width - PLOT.left - PLOT.right);
  const band = plotWidth / Math.max(1, rows.length);
  const xs = rows.map((_, index) => PLOT.left + band * (index + 0.5));
  const baseline = HEIGHT - PLOT.bottom;
  const y = (seconds: number) =>
    baseline - (seconds / scale.max) * (baseline - PLOT.top);

  const runs: { x: number; y: number }[][] = [];
  rows.forEach((row, index) => {
    if (row.averageMs == null) return;
    const point = { x: xs[index], y: y(row.averageMs / 1000) };
    if (index > 0 && rows[index - 1].averageMs != null) {
      runs[runs.length - 1].push(point);
    } else {
      runs.push([point]);
    }
  });
  const active = inspection.index == null ? null : rows[inspection.index];

  return (
    <UsageCard
      title="Turn speed"
      description={`Average time per turn, by ${timeline.unit}, including tool time`}
      badge={<SourceBadge source="local-turn-log" />}
      action={
        durations.length > 0 ? (
          <dl
            className="flex gap-5"
            title={`Measured from the ${formatExactTokens(durations.length)} most recent timed turns`}
          >
            {stats.map((stat) => (
              <div key={stat.label} className="text-right">
                <dt className="text-[11px] text-content-muted">{stat.label}</dt>
                <dd className="text-[14px] font-semibold tabular-nums text-content">
                  {formatDurationMs(stat.value)}
                </dd>
              </div>
            ))}
          </dl>
        ) : null
      }
    >
      {peakSeconds <= 0 ? (
        loading ? (
          <BusyNote />
        ) : (
          <EmptyNote>No turn times recorded in this range.</EmptyNote>
        )
      ) : (
        <>
          <ChartFrame
            label={`Average turn time per ${timeline.unit}. Use arrow keys to inspect.`}
            height={HEIGHT}
            width={width}
            measure={measure}
            count={rows.length}
            xs={xs}
            inspection={inspection}
            tooltip={(index) => {
              const row = rows[index];
              return (
                <ChartTooltip
                  title={row.title}
                  rows={[
                    {
                      label: "Average turn",
                      value: formatDurationMs(row.averageMs),
                      color: COLOR,
                    },
                    {
                      label: "Output speed",
                      value:
                        row.outputPerSecond == null
                          ? "—"
                          : `${row.outputPerSecond.toFixed(1)} tok/s`,
                    },
                    { label: "Timed turns", value: formatExactTokens(row.turns) },
                  ]}
                />
              );
            }}
          >
            <defs>
              <linearGradient id="usage-latency-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={COLOR} stopOpacity={0.24} />
                <stop offset="100%" stopColor={COLOR} stopOpacity={0} />
              </linearGradient>
            </defs>
            <YAxis
              ticks={scale.ticks}
              y={y}
              width={width}
              format={(value) => `${Number(value.toFixed(2))}s`}
            />
            <g className="usage-reveal">
              {runs.map((run) => {
                const line = run.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" L");
                if (run.length === 1) {
                  return <circle key={run[0].x} cx={run[0].x} cy={run[0].y} r={4} fill={COLOR} />;
                }
                return (
                  <g key={run[0].x}>
                    <path
                      d={`M${line} L${run[run.length - 1].x},${baseline} L${run[0].x},${baseline} Z`}
                      fill="url(#usage-latency-fill)"
                    />
                    <path
                      d={`M${line}`}
                      fill="none"
                      stroke={COLOR}
                      strokeWidth={2}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  </g>
                );
              })}
            </g>
            <XAxis
              labels={rows.map((row) => row.label)}
              xs={xs}
              width={width}
              height={HEIGHT}
            />
            {active && inspection.index != null ? (
              <Crosshair
                x={xs[inspection.index]}
                height={HEIGHT}
                points={
                  active.averageMs == null
                    ? []
                    : [{ y: y(active.averageMs / 1000), color: COLOR }]
                }
              />
            ) : null}
          </ChartFrame>
          <span className="sr-only">
            <table>
              <caption>Average turn time per {timeline.unit}</caption>
              <thead>
                <tr>
                  <th scope="col">Bucket</th>
                  <th scope="col">Average turn</th>
                  <th scope="col">Output speed</th>
                  <th scope="col">Timed turns</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.key}>
                    <td>{row.key}</td>
                    <td>{formatDurationMs(row.averageMs)}</td>
                    <td>
                      {row.outputPerSecond == null
                        ? "—"
                        : `${row.outputPerSecond.toFixed(1)} tok/s`}
                    </td>
                    <td>{row.turns}</td>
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
