import {
  useCallback,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";

export const PLOT = { top: 16, right: 10, bottom: 26, left: 50 };
const TOOLTIP_WIDTH = 216;
const TOOLTIP_GAP = 14;

export function useChartWidth(initial = 960) {
  const [width, setWidth] = useState(initial);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((element: HTMLDivElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!element || typeof ResizeObserver === "undefined") return;
    observer.current = new ResizeObserver((entries) => {
      const next = Math.round(entries[0]?.contentRect.width ?? 0);
      if (next > 0) setWidth(next);
    });
    observer.current.observe(element);
  }, []);
  return [ref, width] as const;
}

export function useInspection(count: number) {
  const [raw, setIndex] = useState<number | null>(null);
  const index = raw != null && raw < count ? raw : null;
  const onKeyDown = (event: KeyboardEvent) => {
    if (count === 0) return;
    const current = index ?? count;
    const next =
      event.key === "ArrowLeft"
        ? Math.max(0, current - 1)
        : event.key === "ArrowRight"
          ? Math.min(count - 1, index == null ? 0 : index + 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? count - 1
              : event.key === "Escape"
                ? null
                : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setIndex(next);
  };
  return { index, setIndex, onKeyDown };
}

export function ChartFrame({
  label,
  height,
  width,
  measure,
  count,
  xs,
  inspection,
  tooltip,
  children,
}: {
  label: string;
  height: number;
  width: number;
  measure: (element: HTMLDivElement | null) => void;
  count: number;
  xs: number[];
  inspection: ReturnType<typeof useInspection>;
  tooltip: (index: number) => ReactNode;
  children: ReactNode;
}) {
  const hintId = useId();
  const { index, setIndex, onKeyDown } = inspection;
  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (count === 0 || rect.width <= 0) return;
    const x = ((event.clientX - rect.left) / rect.width) * width;
    let nearest = 0;
    xs.forEach((value, at) => {
      if (Math.abs(value - x) < Math.abs(xs[nearest] - x)) nearest = at;
    });
    setIndex(nearest);
  };
  const x = index == null ? 0 : (xs[index] ?? 0);
  const left =
    x + TOOLTIP_GAP + TOOLTIP_WIDTH <= width
      ? x + TOOLTIP_GAP
      : Math.max(0, x - TOOLTIP_GAP - TOOLTIP_WIDTH);

  return (
    <div ref={measure} className="relative">
      <span id={hintId} className="sr-only">
        Use the left and right arrow keys to inspect values. Home and End jump
        to the ends, and Escape clears the inspection.
      </span>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ height }}
        className="block w-full select-none rounded-lg focus-visible:outline-2 focus-visible:outline-ring"
        role="img"
        tabIndex={0}
        aria-label={label}
        aria-describedby={hintId}
        onKeyDown={onKeyDown}
        onPointerMove={onPointerMove}
        onPointerLeave={() => setIndex(null)}
        onBlur={() => setIndex(null)}
      >
        {children}
      </svg>
      {index != null ? (
        <div
          data-usage-tooltip
          className="pointer-events-none absolute top-1 z-10"
          style={{ left, width: TOOLTIP_WIDTH }}
        >
          {tooltip(index)}
        </div>
      ) : null}
    </div>
  );
}

export function YAxis({
  ticks,
  y,
  width,
  format,
}: {
  ticks: number[];
  y: (value: number) => number;
  width: number;
  format: (value: number) => string;
}) {
  return (
    <g>
      {ticks.map((tick) => (
        <g key={tick}>
          <line
            x1={PLOT.left}
            x2={width - PLOT.right}
            y1={y(tick)}
            y2={y(tick)}
            stroke="var(--usage-grid)"
          />
          <text
            x={PLOT.left - 10}
            y={y(tick) + 3.5}
            textAnchor="end"
            className="fill-content-muted text-[10px] tabular-nums"
          >
            {format(tick)}
          </text>
        </g>
      ))}
    </g>
  );
}

export function XAxis({
  labels,
  xs,
  width,
  height,
  every,
}: {
  labels: string[];
  xs: number[];
  width: number;
  height: number;
  every?: number;
}) {
  const slots = Math.max(2, Math.floor((width - PLOT.left) / 92));
  const step = every ?? Math.max(1, Math.ceil(labels.length / slots));
  return (
    <g>
      {labels.map((label, index) =>
        index % step === 0 ? (
          <text
            key={`${label}-${index}`}
            x={Math.min(Math.max(xs[index], PLOT.left + 14), width - 20)}
            y={height - 6}
            textAnchor="middle"
            className="fill-content-muted text-[10px]"
          >
            {label}
          </text>
        ) : null,
      )}
    </g>
  );
}

export function Crosshair({
  x,
  height,
  points,
}: {
  x: number;
  height: number;
  points: { y: number; color: string }[];
}) {
  return (
    <g data-usage-crosshair>
      <line
        x1={x}
        x2={x}
        y1={PLOT.top}
        y2={height - PLOT.bottom}
        stroke="currentColor"
        strokeOpacity={0.28}
      />
      {points.map((point, index) => (
        <circle
          key={index}
          cx={x}
          cy={point.y}
          r={4.5}
          fill={point.color}
          stroke="var(--color-background-base)"
          strokeWidth={2}
        />
      ))}
    </g>
  );
}

export function Legend({
  entries,
}: {
  entries: { label: string; color: string; line?: boolean }[];
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-content-muted">
      {entries.map((entry) => (
        <span key={entry.label} className="inline-flex min-w-0 items-center gap-1.5">
          <span
            className={entry.line ? "h-0.5 w-3 rounded-full" : "size-2 rounded-[3px]"}
            style={{ background: entry.color }}
            aria-hidden
          />
          <span className="max-w-48 truncate">{entry.label}</span>
        </span>
      ))}
    </div>
  );
}

export type ColumnSeries = { key: string; label: string; color: string };

function columnPath(
  x: number,
  top: number,
  bottom: number,
  width: number,
  rounded: boolean,
): string {
  const radius = rounded ? Math.min(4, width / 2, bottom - top) : 0;
  return `M${x},${bottom} V${top + radius} Q${x},${top} ${x + radius},${top} H${x + width - radius} Q${x + width},${top} ${x + width},${top + radius} V${bottom} Z`;
}

export function UsageColumns({
  label,
  labels,
  series,
  values,
  ticks,
  max,
  height = 260,
  format,
  average,
  highlight,
  labelEvery,
  inspection,
  tooltip,
}: {
  label: string;
  labels: string[];
  series: ColumnSeries[];
  values: number[][];
  ticks: number[];
  max: number;
  height?: number;
  format: (value: number) => string;
  average?: number | null;
  highlight?: number;
  labelEvery?: number;
  inspection: ReturnType<typeof useInspection>;
  tooltip: (index: number) => ReactNode;
}) {
  const [measure, width] = useChartWidth();
  const plotWidth = Math.max(1, width - PLOT.left - PLOT.right);
  const plotHeight = height - PLOT.top - PLOT.bottom;
  const baseline = PLOT.top + plotHeight;
  const band = plotWidth / Math.max(1, values.length);
  const barWidth = Math.min(18, Math.max(1.5, band * 0.6));
  const xs = values.map((_, index) => PLOT.left + band * (index + 0.5));
  const y = (value: number) => baseline - (value / max) * plotHeight;
  const active = inspection.index;

  return (
    <ChartFrame
      label={label}
      height={height}
      width={width}
      measure={measure}
      count={values.length}
      xs={xs}
      inspection={inspection}
      tooltip={tooltip}
    >
      <YAxis ticks={ticks} y={y} width={width} format={format} />
      {active != null ? (
        <rect
          data-usage-crosshair
          x={xs[active] - band / 2}
          y={PLOT.top}
          width={band}
          height={plotHeight}
          rx={Math.min(6, band / 2)}
          fill="var(--usage-hover)"
        />
      ) : null}
      {values.map((column, index) => {
        let cursor = baseline;
        const last = column.reduce((best, value, at) => (value > 0 ? at : best), -1);
        const dimmed =
          active != null
            ? active !== index
            : highlight != null && highlight !== index;
        return (
          <g
            key={index}
            className="usage-column"
            opacity={dimmed ? 0.42 : 1}
            style={{
              "--usage-baseline": `${baseline}px`,
              "--usage-order": index / Math.max(1, values.length),
            } as CSSProperties}
          >
            {column.map((value, at) => {
              if (!(value > 0)) return null;
              const bottom = cursor;
              const size = (value / max) * plotHeight;
              cursor -= size;
              const gap = at !== last && size > 4 ? 2 : 0;
              return (
                <path
                  key={series[at].key}
                  d={columnPath(
                    xs[index] - barWidth / 2,
                    cursor + gap,
                    bottom,
                    barWidth,
                    at === last,
                  )}
                  fill={series[at].color}
                />
              );
            })}
          </g>
        );
      })}
      {average != null && average > 0 ? (
        <g className="pointer-events-none">
          <line
            x1={PLOT.left}
            x2={width - PLOT.right}
            y1={y(average)}
            y2={y(average)}
            className="stroke-content-muted"
            strokeWidth={1}
            strokeDasharray="2 4"
          />
          <text
            x={width - PLOT.right}
            y={y(average) - 6}
            textAnchor="end"
            className="fill-content text-[10px] font-medium"
            stroke="var(--usage-halo)"
            strokeWidth={4}
            strokeLinejoin="round"
            paintOrder="stroke"
          >
            Average {format(average)}
          </text>
        </g>
      ) : null}
      <XAxis
        labels={labels}
        xs={xs}
        width={width}
        height={height}
        every={labelEvery}
      />
    </ChartFrame>
  );
}

export function UsageDonut({
  segments,
  caption,
  total,
  format,
  label,
  renderIcon,
}: {
  segments: { key: string; label: string; value: number; color: string }[];
  caption: string;
  total: string;
  format: (value: number) => string;
  label: string;
  renderIcon?: (key: string) => ReactNode;
}) {
  const [active, setActive] = useState<string | null>(null);
  const sum = segments.reduce((best, entry) => best + entry.value, 0);
  const focused = segments.find((entry) => entry.key === active) ?? null;
  const share = (value: number) => {
    const percent = (value / sum) * 100;
    return percent > 0 && percent < 1 ? "<1%" : `${Math.round(percent)}%`;
  };
  let offset = 0;
  return (
    <div
      className="flex flex-wrap items-center justify-center gap-x-7 gap-y-5"
      onPointerLeave={() => setActive(null)}
    >
      <div className="relative size-40 shrink-0">
        <svg viewBox="0 0 120 120" role="img" aria-label={label} className="size-full -rotate-90">
          {segments.map((entry) => {
            const length = (entry.value / sum) * 100;
            const start = offset;
            offset += length;
            const gap = segments.length > 1 ? Math.min(0.9, length * 0.4) : 0;
            return (
              <circle
                key={entry.key}
                cx={60}
                cy={60}
                r={50}
                pathLength={100}
                fill="none"
                stroke={entry.color}
                strokeWidth={focused?.key === entry.key ? 16 : 13}
                strokeDasharray={`${length - gap} ${100 - length + gap}`}
                strokeDashoffset={-start}
                opacity={focused && focused.key !== entry.key ? 0.35 : 1}
                className="usage-sweep usage-segment"
                onPointerEnter={() => setActive(entry.key)}
              />
            );
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
          <span className="text-[24px] font-semibold leading-7 tracking-tight text-content">
            {focused ? share(focused.value) : total}
          </span>
          <span className="max-w-full truncate text-[11px] text-content-muted">
            {focused ? focused.label : caption}
          </span>
        </div>
      </div>
      <ul className="flex min-w-44 flex-1 flex-col gap-0.5">
        {segments.map((entry) => (
          <li
            key={entry.key}
            onPointerEnter={() => setActive(entry.key)}
            className={`flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12px] transition-colors ${active === entry.key ? "bg-content/6" : ""}`}
          >
            <span
              className="size-2 shrink-0 rounded-[3px]"
              style={{ background: entry.color }}
              aria-hidden
            />
            {renderIcon?.(entry.key)}
            <span title={entry.label} className="min-w-0 flex-1 truncate text-content/85">{entry.label}</span>
            <span className="tabular-nums text-content-muted">{format(entry.value)}</span>
            <span className="w-9 text-right font-medium tabular-nums text-content">
              {share(entry.value)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function UsageRing({
  fraction,
  color,
  size,
  thickness = 10,
  children,
}: {
  fraction: number;
  color: string;
  size: number;
  thickness?: number;
  children?: ReactNode;
}) {
  const filled = Math.min(100, Math.max(0, fraction * 100));
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden>
        <circle
          cx={50}
          cy={50}
          r={50 - thickness / 2}
          fill="none"
          stroke={color}
          strokeOpacity={0.18}
          strokeWidth={thickness}
        />
        {filled > 0 ? (
          <circle
            cx={50}
            cy={50}
            r={50 - thickness / 2}
            pathLength={100}
            fill="none"
            stroke={color}
            strokeWidth={thickness}
            strokeLinecap="round"
            strokeDasharray={`${filled} 100`}
            className="usage-sweep"
          />
        ) : null}
      </svg>
      {children ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          {children}
        </div>
      ) : null}
    </div>
  );
}
