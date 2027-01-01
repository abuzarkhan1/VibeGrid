import { useId, useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { SearchableSelect } from "../../../shared/ui/SearchableSelect";
import {
  clampUsedPercent,
  formatUsagePercent,
} from "../../providers/model/rateLimits";
import {
  downsampleQuotaSeries,
  quotaSeriesOptions,
  useQuotaSeries,
  type QuotaSeriesOption,
} from "../model/quotaHistory";
import type { QuotaPoint, QuotaSnapshotInput } from "../model/usageApi";
import { EmptyNote, SourceBadge, UsageCard } from "./UsagePrimitives";

const WIDTH = 1040;
const HEIGHT = 220;
const PAD_TOP = 10;
const PAD_BOTTOM = 20;
const PAD_LEFT = 34;
const PAD_RIGHT = 8;

export function UsageQuotaTrend({
  inputs,
  version,
}: {
  inputs: QuotaSnapshotInput[];
  version: number;
}) {
  const options = useMemo(() => quotaSeriesOptions(inputs), [inputs]);
  const [selected, setSelected] = useState<string | null>(null);
  const option =
    options.find((entry) => selectorValue(entry) === selected) ??
    options[0] ??
    null;
  const series = useQuotaSeries(
    option
      ? {
          provider: option.provider,
          accountId: option.accountId,
          windowKey: option.windowKey,
          from: null,
          to: null,
        }
      : null,
    version,
  );
  const plot = useMemo(
    () => downsampleQuotaSeries(series.points),
    [series.points],
  );
  const [inspected, setInspected] = useState<QuotaPoint | null>(null);
  const hintId = useId();
  const inspectedIndex = inspected ? plot.indexOf(inspected) : -1;
  const inspectedPoint = inspectedIndex >= 0 ? inspected : null;

  const moveInspection = (step: number | "first" | "last") => {
    if (plot.length === 0) return;
    const current = inspectedIndex >= 0 ? inspectedIndex : plot.length - 1;
    const next =
      step === "first"
        ? 0
        : step === "last"
          ? plot.length - 1
          : Math.min(plot.length - 1, Math.max(0, current + step));
    setInspected(plot[next]);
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
    if (plot.length === 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const viewX = ((event.clientX - rect.left) / rect.width) * WIDTH;
    const first = plot[0].capturedAt;
    const span = Math.max(1, plot[plot.length - 1].capturedAt - first);
    const plotWidth = WIDTH - PAD_LEFT - PAD_RIGHT;
    const ratio = Math.min(1, Math.max(0, (viewX - PAD_LEFT) / plotWidth));
    const target = first + ratio * span;
    let nearest = 0;
    let distance = Number.POSITIVE_INFINITY;
    plot.forEach((point, index) => {
      const next = Math.abs(point.capturedAt - target);
      if (next < distance) {
        distance = next;
        nearest = index;
      }
    });
    setInspected(plot[nearest]);
  };

  return (
    <UsageCard
      title="Quota trend"
      badge={<SourceBadge source="provider-api" />}
      action={
        options.length > 0 ? (
          <SearchableSelect
            label="Quota series"
            value={option ? selectorValue(option) : ""}
            options={options.map((entry) => ({
              value: selectorValue(entry),
              label: entry.label,
            }))}
            onChange={(value) => {
              setSelected(value);
              setInspected(null);
            }}
            variant="pill"
            searchable={false}
          />
        ) : null
      }
    >
      {!option ? (
        <EmptyNote>No quota windows are available to chart yet.</EmptyNote>
      ) : series.error ? (
        <EmptyNote>Could not load quota history: {series.error}</EmptyNote>
      ) : plot.length === 0 ? (
        <EmptyNote>
          {series.loading
            ? "Loading quota history…"
            : "No samples recorded yet. The trend fills in while the app stays open."}
        </EmptyNote>
      ) : (
        <>
          <span id={hintId} className="sr-only">
            Use the left and right arrow keys to inspect recorded quota
            samples. Home and End jump to the first and last sample, and Escape
            clears the inspection.
          </span>
          <svg
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            className="block h-auto w-full rounded-lg focus-visible:outline-2 focus-visible:outline-ring"
            role="img"
            tabIndex={0}
            aria-label={`Quota used percent for ${option.label}. Use arrow keys to inspect samples.`}
            aria-describedby={hintId}
            onKeyDown={handleKeyDown}
            onPointerMove={handlePointerMove}
            onPointerLeave={() => setInspected(null)}
          >
            <title>Quota used percent for {option.label}</title>
            <Plot points={plot} inspected={inspectedPoint} />
          </svg>
          <span className="sr-only"><table>
            <caption>Quota used percent samples for {option.label}</caption>
            <thead>
              <tr>
                <th scope="col">Captured</th>
                <th scope="col">Used percent</th>
              </tr>
            </thead>
            <tbody>
              {plot.map((point, index) => (
                <tr key={`${point.capturedAt}-${index}`}>
                  <td>{new Date(point.capturedAt).toLocaleString()}</td>
                  <td>{formatUsagePercent(point.usedPercent)}</td>
                </tr>
              ))}
            </tbody>
          </table></span>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-content-muted">
            <span aria-live="polite">
              {inspectedPoint ? (
                <>
                  <span className="tabular-nums text-content/60">
                    {formatUsagePercent(inspectedPoint.usedPercent)}
                  </span>{" "}
                  used on {formatSampleTime(inspectedPoint.capturedAt)}
                </>
              ) : (
                <>
                  Latest{" "}
                  <span className="tabular-nums text-content/60">
                    {formatUsagePercent(
                      series.points[series.points.length - 1]?.usedPercent ?? 0,
                    )}
                  </span>{" "}
                  used
                </>
              )}
            </span>
            <span className="tabular-nums">
              {series.points.length} samples · 90-day retention
            </span>
          </div>
        </>
      )}
    </UsageCard>
  );
}

function selectorValue(option: QuotaSeriesOption): string {
  return `${option.provider}/${option.accountId}/${option.windowKey}`;
}

function Plot({
  points,
  inspected,
}: {
  points: QuotaPoint[];
  inspected: QuotaPoint | null;
}) {
  const plotWidth = WIDTH - PAD_LEFT - PAD_RIGHT;
  const plotHeight = HEIGHT - PAD_TOP - PAD_BOTTOM;
  const first = points[0].capturedAt;
  const last = points[points.length - 1].capturedAt;
  const span = Math.max(1, last - first);
  const x = (capturedAt: number) =>
    PAD_LEFT + ((capturedAt - first) / span) * plotWidth;
  const y = (usedPercent: number) =>
    PAD_TOP + plotHeight * (1 - clampUsedPercent(usedPercent) / 100);
  const line = points
    .map((point, index) => {
      const command = index === 0 ? "M" : "L";
      return `${command}${x(point.capturedAt).toFixed(1)},${y(point.usedPercent).toFixed(1)}`;
    })
    .join(" ");
  const baseline = PAD_TOP + plotHeight;
  const area = `${line} L${x(last).toFixed(1)},${baseline} L${x(first).toFixed(1)},${baseline} Z`;
  const latest = points[points.length - 1];

  return (
    <g>
      {[0, 50, 100].map((percent) => {
        const gridY = y(percent);
        return (
          <g key={percent}>
            <line
              x1={PAD_LEFT}
              x2={WIDTH - PAD_RIGHT}
              y1={gridY}
              y2={gridY}
              stroke="currentColor"
              strokeOpacity={percent === 0 ? 0.18 : 0.08}
              strokeWidth={1}
            />
            <text
              x={PAD_LEFT - 4}
              y={gridY + 3}
              textAnchor="end"
              fontSize={10}
              fill="currentColor"
              fillOpacity={0.55}
            >
              {percent}%
            </text>
          </g>
        );
      })}
      <path d={area} className="fill-usage-accent/12" />
      <path
        d={line}
        className="fill-none stroke-usage-accent"
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {inspected ? (
        <g data-quota-crosshair>
          <line
            x1={x(inspected.capturedAt)}
            x2={x(inspected.capturedAt)}
            y1={PAD_TOP}
            y2={baseline}
            stroke="currentColor"
            strokeOpacity={0.25}
                      />
          <circle
            cx={x(inspected.capturedAt)}
            cy={y(inspected.usedPercent)}
            r={4.5}
            className="fill-usage-accent"
            stroke="var(--color-background-base)"
            strokeWidth={2}
          />
        </g>
      ) : null}
      <circle
        cx={x(latest.capturedAt)}
        cy={y(latest.usedPercent)}
        r={4.5}
        className="fill-usage-accent"
        stroke="var(--color-background-base)"
        strokeWidth={2}
      />
      <text
        x={PAD_LEFT}
        y={HEIGHT - 4}
        fontSize={10}
        fill="currentColor"
        fillOpacity={0.55}
      >
        {formatDate(first)}
      </text>
      {points.length > 1 ? (
        <text
          x={WIDTH - PAD_RIGHT}
          y={HEIGHT - 4}
          textAnchor="end"
          fontSize={10}
          fill="currentColor"
          fillOpacity={0.55}
        >
          {formatDate(last)}
        </text>
      ) : null}
    </g>
  );
}

function formatDate(timestamp: number): string {
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function formatSampleTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
