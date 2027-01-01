import { useMemo } from "react";
import type { HeatmapBucket, HeatmapCell, HeatmapMetric } from "../model/usageApi";
import {
  buildDayHeatmap,
  buildHourHeatmap,
  formatExactTokens,
  heatmapCellValue,
  heatmapLevel,
  METRIC_LABELS,
  type HeatmapDay,
} from "../model/usageAnalytics";
import { Segmented } from "../../../shared/ui/Segmented";
import { BusyNote, SourceBadge, UsageCard } from "./UsagePrimitives";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const HEATMAP_LEVELS = [
  "bg-content/[0.06]",
  "bg-usage-accent/25",
  "bg-usage-accent/50",
  "bg-usage-accent/75",
  "bg-usage-accent",
];
const MODES = [
  { value: "day" as const, label: "Day" },
  { value: "hour" as const, label: "Hour" },
];
const METRIC: HeatmapMetric = "total";
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function UsageHeatmap({
  dayCells,
  hourCells,
  fromDate,
  toDate,
  mode,
  onModeChange,
  onSelectDate,
  loading = false,
}: {
  dayCells: HeatmapCell[];
  hourCells: HeatmapCell[];
  fromDate: string;
  toDate: string;
  mode: HeatmapBucket;
  onModeChange: (mode: HeatmapBucket) => void;
  onSelectDate?: (date: string) => void;
  loading?: boolean;
}) {
  const values = useMemo(
    () =>
      (mode === "day" ? dayCells : hourCells).map((cell) => ({
        ...cell,
        value: heatmapCellValue(cell, METRIC),
      })),
    [dayCells, hourCells, mode],
  );
  const max = useMemo(
    () => values.reduce((best, cell) => Math.max(best, cell.value), 0),
    [values],
  );
  const weeks = useMemo(
    () =>
      mode === "day" ? buildDayHeatmap(values, fromDate, toDate) : [],
    [values, mode, fromDate, toDate],
  );
  const hourGrid = useMemo(
    () => (mode === "hour" ? buildHourHeatmap(values) : null),
    [values, mode],
  );

  return (
    <UsageCard
      title="Activity"
      description={mode === "day" ? "Tokens per day, last 12 months" : "Tokens by weekday and hour, last 12 months"}
      badge={<SourceBadge source="local-turn-log" />}
      action={
        <Segmented
          label="Heatmap bucket"
          value={mode}
          options={MODES}
          onChange={onModeChange}
          fitContent
        />
      }
    >
      {values.length === 0 ? (
        loading ? (
          <BusyNote />
        ) : (
          <div className="rounded-lg border border-dashed border-content/10 px-4 py-8 text-center text-[12px] text-content-muted">
            No usage in this range.
          </div>
        )
      ) : (
        <>
          {mode === "day" ? (
            <>
              <DayGrid
                weeks={weeks}
                fromDate={fromDate}
                toDate={toDate}
                max={max}
                metric={METRIC}
                onSelectDate={onSelectDate}
              />
              <span className="sr-only"><table>
                <caption>
                  {METRIC_LABELS[METRIC]} by day from {fromDate} to {toDate}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">{METRIC_LABELS[METRIC]}</th>
                  </tr>
                </thead>
                <tbody>
                  {weeks
                    .flat()
                    .filter((day): day is HeatmapDay => day != null)
                    .map((day) => (
                      <tr key={day.date}>
                        <td>{day.date}</td>
                        <td>{formatExactTokens(day.value)}</td>
                      </tr>
                    ))}
                </tbody>
              </table></span>
            </>
          ) : (
            <>
              <HourGrid grid={hourGrid} max={max} metric={METRIC} />
              <span className="sr-only"><table>
                <caption>
                  {METRIC_LABELS[METRIC]} by weekday and hour
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Weekday</th>
                    {Array.from({ length: 24 }, (_, hour) => (
                      <th key={hour} scope="col">
                        {String(hour).padStart(2, "0")}:00
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {WEEKDAYS.map((day, weekday) => (
                    <tr key={day}>
                      <th scope="row">{day}</th>
                      {(hourGrid?.[weekday] ?? []).map((value, hour) => (
                        <td key={hour}>{formatExactTokens(value)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table></span>
            </>
          )}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-content-muted">
            <span>{unreportedLabel(values)}</span>
            <span className="inline-flex items-center gap-1">
              Less
              {HEATMAP_LEVELS.map((className) => (
                <span
                  key={className}
                  className={`size-2.5 rounded-[3px] ${className}`}
                  aria-hidden
                />
              ))}
              More
            </span>
          </div>
        </>
      )}
    </UsageCard>
  );
}

function unreportedLabel(values: HeatmapCell[]): string {
  const turns = values.reduce(
    (sum, cell) => sum + Math.max(0, cell.usageNotReported),
    0,
  );
  if (turns === 0) return "Every turn reported tokens.";
  return `${formatExactTokens(turns)} ${turns === 1 ? "turn" : "turns"} without tokens`;
}

function DayGrid({
  weeks,
  fromDate,
  toDate,
  max,
  metric,
  onSelectDate,
}: {
  weeks: (HeatmapDay | null)[][];
  fromDate: string;
  toDate: string;
  max: number;
  metric: HeatmapMetric;
  onSelectDate?: (date: string) => void;
}) {
  const months = monthLabels(weeks);
  const columns = { gridTemplateColumns: `repeat(${weeks.length}, minmax(12px, 1fr))` };
  return (
    <div role="group" aria-label={`${METRIC_LABELS[metric]} by day from ${fromDate} to ${toDate}`} className="min-w-0 overflow-x-auto pb-1">
      <div className="w-full min-w-0">
        <div data-heatmap-grid className="grid gap-[3px]" style={columns}>
          {weeks.map((week, index) => (
            <div key={index} className="grid grid-rows-7 gap-[3px]">
              {week.map((day, dayIndex) => day ? (
                <DayCell key={day.date} day={day} max={max} metric={metric} onSelectDate={onSelectDate} />
              ) : <span key={dayIndex} className="aspect-square" aria-hidden />)}
            </div>
          ))}
        </div>
        <div data-heatmap-months className="mt-2 grid gap-[3px] text-[10px] leading-4 text-content-muted" style={columns}>
          {months.map((month, index) => (
            <span key={index} className={`min-w-0 ${index >= weeks.length - 2 ? "-translate-x-full" : ""}`}>
              {month ? <span data-heatmap-month={month} className="whitespace-nowrap">{month}</span> : null}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function monthLabels(weeks: (HeatmapDay | null)[][]): (string | null)[] {
  let previous = "";
  return weeks.map((week) => {
    const first = week.find((day): day is HeatmapDay => day != null);
    if (!first) return null;
    const month = first.date.slice(0, 7);
    if (month === previous) return null;
    previous = month;
    return MONTHS[Number(month.slice(5)) - 1] ?? null;
  });
}

function DayCell({
  day,
  max,
  metric,
  onSelectDate,
}: {
  day: HeatmapDay;
  max: number;
  metric: HeatmapMetric;
  onSelectDate?: (date: string) => void;
}) {
  const level = heatmapLevel(day.value, max);
  const unreported = day.cell?.usageNotReported ?? 0;
  const unknown = day.cell != null && day.cell.turns > 0 && unreported >= day.cell.turns;
  const label = `${day.date} · ${unknown ? "Tokens not reported" : `${formatExactTokens(day.value)} ${METRIC_LABELS[metric].toLowerCase()}`}${unreported > 0 ? ` · ${unreported} turns without tokens` : ""}`;
  return (
    <span
      role={onSelectDate ? "button" : "img"}
      aria-label={label}
      tabIndex={onSelectDate ? 0 : undefined}
      onClick={onSelectDate ? () => onSelectDate(day.date) : undefined}
      onKeyDown={
        onSelectDate
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelectDate(day.date);
              }
            }
          : undefined
      }
      className={`aspect-square min-w-3 rounded-[4px] ${HEATMAP_LEVELS[level]} ${unknown ? "ring-1 ring-inset ring-content/25" : ""} hover:ring-2 hover:ring-usage-accent/60 focus-visible:outline-2 focus-visible:outline-ring ${onSelectDate ? "cursor-pointer" : ""}`}
      title={label}
    />
  );
}

function HourGrid({
  grid,
  max,
  metric,
}: {
  grid: number[][] | null;
  max: number;
  metric: HeatmapMetric;
}) {
  const hours = Array.from({ length: 24 }, (_, hour) => hour);
  if (!grid) return null;
  return (
    <div
      role="img"
      aria-label={`${METRIC_LABELS[metric]} by weekday and hour`}
      className="overflow-x-auto pb-1"
    >
      <div
        className="grid min-w-[34rem] items-center gap-[3px] text-[10px] leading-4 text-content-muted"
        style={{
          gridTemplateColumns: "2.2rem repeat(24, minmax(0, 1fr))",
        }}
      >
        <span />
        {hours.map((hour) => (
          <span key={hour} className="text-center">
            {hour % 6 === 0 ? hour : ""}
          </span>
        ))}
        {WEEKDAYS.map((day, weekday) => (
          <div key={day} className="contents">
            <span className="pr-1 text-right">{day}</span>
            {hours.map((hour) => (
              <span
                key={hour}
                className={`h-5 rounded-[4px] ${HEATMAP_LEVELS[heatmapLevel(grid[weekday][hour], max)]} hover:ring-1 hover:ring-content/30`}
                title={`${day} ${String(hour).padStart(2, "0")}:00 · ${formatExactTokens(grid[weekday][hour])} ${METRIC_LABELS[metric].toLowerCase()}`}
                aria-hidden
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
