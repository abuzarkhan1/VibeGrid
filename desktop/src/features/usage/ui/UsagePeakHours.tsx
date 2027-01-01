import { useMemo } from "react";
import type { HeatmapCell } from "../model/usageApi";
import { formatExactTokens, formatTokenCount } from "../model/usageAnalytics";
import { useInspection } from "./UsageChart";
import { BusyNote, EmptyNote, UsageCard } from "./UsagePrimitives";

const CENTER = 120;
const INNER = 58;
const REACH = 38;

function spoke(hour: number, from: number, to: number) {
  const angle = ((hour / 24) * 360 - 90) * (Math.PI / 180);
  const at = (radius: number) =>
    [CENTER + Math.cos(angle) * radius, CENTER + Math.sin(angle) * radius].map(
      (value) => Number(value.toFixed(2)),
    );
  const [x1, y1] = at(from);
  const [x2, y2] = at(to);
  return { x1, y1, x2, y2 };
}

function hourLabel(hour: number): string {
  return new Date(2026, 0, 1, hour).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function UsagePeakHours({
  cells,
  loading = false,
}: {
  cells: HeatmapCell[];
  loading?: boolean;
}) {
  const hours = useMemo(() => {
    const totals = Array<number>(24).fill(0);
    for (const cell of cells) {
      if (cell.hour != null && cell.hour >= 0 && cell.hour < 24) {
        totals[cell.hour] += cell.total;
      }
    }
    return totals;
  }, [cells]);
  const sum = hours.reduce((best, value) => best + value, 0);
  const peak = Math.max(...hours);
  const busiest = hours.indexOf(peak);
  const { index, setIndex, onKeyDown } = useInspection(24);
  const shown = index ?? busiest;

  return (
    <UsageCard
      className="flex flex-col"
      bodyClassName="grid flex-1 items-center"
      title="Peak hours"
      description={
        sum > 0 ? "Tokens by hour, last 12 months" : "Last 12 months"
      }
    >
      {sum <= 0 ? (
        loading ? <BusyNote /> : <EmptyNote>No tokens recorded yet.</EmptyNote>
      ) : (
        <>
          <div className="relative mx-auto w-full max-w-52">
            <svg
              viewBox="0 0 240 240"
              role="img"
              tabIndex={0}
              aria-label={`Tokens by hour of day over the last 12 months. Busiest from ${hourLabel(busiest)} to ${hourLabel((busiest + 1) % 24)}. Use arrow keys to inspect.`}
              className="block w-full rounded-full focus-visible:outline-2 focus-visible:outline-ring"
              onKeyDown={onKeyDown}
              onBlur={() => setIndex(null)}
              onPointerLeave={() => setIndex(null)}
              onPointerMove={(event) => {
                const box = event.currentTarget.getBoundingClientRect();
                const x = event.clientX - box.left - box.width / 2;
                const y = event.clientY - box.top - box.height / 2;
                const turn = (Math.atan2(y, x) / (2 * Math.PI) + 1.25) % 1;
                setIndex(Math.round(turn * 24) % 24);
              }}
            >
              {hours.map((value, hour) => (
                <g key={hour} strokeLinecap="round" strokeWidth={9}>
                  <line {...spoke(hour, INNER, INNER + REACH)} className="stroke-content/7" />
                  {value > 0 ? (
                    <line
                      {...spoke(hour, INNER, INNER + (value / peak) * REACH)}
                      stroke="var(--color-usage-accent)"
                      opacity={hour === shown ? 1 : 0.45}
                      className="usage-segment"
                    />
                  ) : null}
                </g>
              ))}
              {[0, 6, 12, 18].map((hour) => {
                const { x1, y1 } = spoke(hour, 111, 111);
                return (
                  <text
                    key={hour}
                    x={x1}
                    y={y1 + 3.5}
                    textAnchor="middle"
                    className="fill-content-muted text-[10px] tabular-nums"
                  >
                    {hour}
                  </text>
                );
              })}
            </svg>
            <div
              data-peak-readout
              className="pointer-events-none absolute inset-0 grid place-content-center text-center"
            >
              <span className="text-[16px] font-semibold leading-5 tracking-[-0.02em] tabular-nums text-content">
                {hourLabel(shown)}
              </span>
              <span className="text-[11px] leading-4 tabular-nums text-content-muted">
                {index == null ? "Busiest hour" : `${formatTokenCount(hours[shown])} · ${Math.round((hours[shown] / sum) * 100)}%`}
              </span>
            </div>
          </div>
          <span className="sr-only">
            <table>
              <caption>Tokens by hour of day</caption>
              <tbody>
                {hours.map((value, hour) => (
                  <tr key={hour}>
                    <th scope="row">{hourLabel(hour)}</th>
                    <td>{formatExactTokens(value)}</td>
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
