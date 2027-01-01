import { useMemo, useState, type PointerEvent } from "react";
import type { BreakdownRow } from "../../usage/model/usageApi";
import {
  buildDayHeatmap,
  formatExactTokens,
  formatTokenCount,
  type HeatmapDay,
} from "../../usage/model/usageAnalytics";
import { formatDay } from "../../usage/model/usageTimeline";
import { HEATMAP_LEVELS, monthLabels } from "../../usage/ui/UsageHeatmap";
import { BusyNote, EmptyNote } from "../../usage/ui/UsagePrimitives";
import { activityLevel, activityThresholds } from "../model/activity";

const turnsLabel = (turns: number) =>
  `${formatExactTokens(turns)} ${turns === 1 ? "turn" : "turns"}`;

export function ActivityYear({
  days,
  fromDate,
  toDate,
  loading,
}: {
  days: BreakdownRow[];
  fromDate: string;
  toDate: string;
  loading: boolean;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const byDay = useMemo(
    () => new Map(days.map((row) => [row.key, row.totals])),
    [days],
  );
  const weeks = useMemo(
    () => buildDayHeatmap([], fromDate, toDate),
    [fromDate, toDate],
  );
  const shown = weeks.flat().filter((day): day is HeatmapDay => day != null);
  const turnsOn = (date: string) => byDay.get(date)?.turns ?? 0;
  const thresholds = activityThresholds(shown.map((day) => turnsOn(day.date)));
  const total = shown.reduce((sum, day) => sum + turnsOn(day.date), 0);
  const active = shown.filter((day) => turnsOn(day.date) > 0).length;
  const columns = { gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))` };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const cell = (event.target as HTMLElement).closest<HTMLElement>("[data-day]");
    setHovered(cell?.dataset.day ?? null);
  };
  const focus = hovered ? byDay.get(hovered) : undefined;

  return (
    <section aria-label="Activity" className="min-w-0">
      {total === 0 ? (
        loading ? (
          <BusyNote />
        ) : (
          <EmptyNote>Your days with VibeGrid will fill in here.</EmptyNote>
        )
      ) : (
        <>
          <div data-activity-scroll className="usage-reveal flex flex-row-reverse overflow-x-auto pb-1">
            <div className="w-full shrink-0" style={{ minWidth: weeks.length * 13 }}>
              <div
                role="img"
                aria-label={`Turns per day from ${fromDate} to ${toDate}`}
                className="grid gap-[3px]"
                style={columns}
                onPointerMove={onPointerMove}
                onPointerLeave={() => setHovered(null)}
              >
                {weeks.map((week, index) => (
                  <div key={index} className="grid grid-rows-7 gap-[3px]">
                    {week.map((day, at) =>
                      day ? (
                        <span
                          key={day.date}
                          data-day={day.date}
                          className={`aspect-square rounded-[3px] ${HEATMAP_LEVELS[activityLevel(turnsOn(day.date), thresholds)]} ${hovered === day.date ? "ring-2 ring-content/60" : ""}`}
                        />
                      ) : (
                        <span key={at} className="aspect-square" />
                      ),
                    )}
                  </div>
                ))}
              </div>
              <div
                aria-hidden
                className="mt-2 grid gap-1 text-[10px] leading-4 text-content-muted"
                style={columns}
              >
                {monthLabels(weeks).map((month, index) => (
                  <span
                    key={index}
                    className={`min-w-0 whitespace-nowrap ${index >= weeks.length - 2 ? "-translate-x-full" : ""}`}
                  >
                    {month}
                  </span>
                ))}
              </div>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-content-muted">
            <span data-activity-readout className="tabular-nums">
              {hovered ? (
                <>
                  <span className="font-medium text-content">
                    {formatDay(hovered, true)}
                  </span>
                  {" · "}
                  {focus && focus.turns > 0 ? turnsLabel(focus.turns) : "No activity"}
                  {focus && focus.total > 0
                    ? ` · ${formatTokenCount(focus.total)} tokens`
                    : ""}
                </>
              ) : (
                `${turnsLabel(total)} on ${formatExactTokens(active)} ${active === 1 ? "day" : "days"} in the last year`
              )}
            </span>
            <span className="inline-flex items-center gap-[3px]" aria-hidden>
              Less
              {HEATMAP_LEVELS.map((level) => (
                <span key={level} className={`size-2.5 rounded-[3px] ${level}`} />
              ))}
              More
            </span>
          </div>
          <span className="sr-only">
            <table>
              <caption>Active days in the last 12 months</caption>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Turns</th>
                </tr>
              </thead>
              <tbody>
                {shown
                  .filter((day) => turnsOn(day.date) > 0)
                  .map((day) => (
                    <tr key={day.date}>
                      <td>{day.date}</td>
                      <td>{formatExactTokens(turnsOn(day.date))}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </span>
        </>
      )}
    </section>
  );
}
