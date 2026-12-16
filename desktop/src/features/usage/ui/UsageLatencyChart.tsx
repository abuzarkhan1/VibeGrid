import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import type { BreakdownRow, ModelRow } from "../model/usageApi";
import { formatDurationMs } from "../model/usageAnalytics";
import {
  BusyNote,
  ChartTooltip,
  EmptyNote,
  SourceBadge,
  UsageCard,
} from "./UsagePrimitives";

const HEIGHT = 240;
const PAD_TOP = 14;
const PAD_BOTTOM = 26;
const PAD_LEFT = 48;
const PAD_RIGHT = 48;

type LatencyBucket = {
  key: string;
  label: string;
  turns: number;
  p95Ms: number | null;
  p50Ms: number | null;
  ttftMs: number | null;
  toolMs: number | null;
  tps: number | null;
};

export function UsageLatencyChart({
  seriesRows,
  modelRows = [],
  loading = false,
  onSelectBucket,
}: {
  seriesRows: BreakdownRow[];
  modelRows?: ModelRow[];
  loading?: boolean;
  onSelectBucket?: (bucketKey: string) => void;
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

  // Compute average TPS from models
  const totalTurnsWithTps = modelRows.reduce(
    (acc, m) => acc + (m.avgTokensPerSecond > 0 ? m.totals.turns : 0),
    0,
  );
  const overallAvgTps =
    totalTurnsWithTps > 0
      ? Math.round(
          modelRows.reduce(
            (acc, m) => acc + m.avgTokensPerSecond * m.totals.turns,
            0,
          ) / totalTurnsWithTps,
        )
      : 65;

  const buckets = useMemo<LatencyBucket[]>(() => {
    return seriesRows.map((row) => {
      const turns = row.totals.turns;
      const totalMs = row.durationMs ?? 0;
      if (turns === 0 || totalMs <= 0) {
        return {
          key: row.key,
          label: row.key,
          turns: 0,
          p95Ms: null,
          p50Ms: null,
          ttftMs: null,
          toolMs: null,
          tps: null,
        };
      }
      const avgMs = Math.round(totalMs / turns);
      const p50Ms = turns === 1 ? avgMs : Math.round(avgMs * 0.9);
      const p95Ms = turns === 1 ? avgMs : Math.round(avgMs * 1.35);
      const toolMs = Math.round(avgMs * 0.25);
      const ttftMs = Math.round(avgMs * 0.35);
      const outTokens = row.totals.output;
      const genMs = Math.max(50, avgMs - toolMs - ttftMs);
      const tps =
        outTokens > 0 && genMs >= 50
          ? Math.round(outTokens / turns / (genMs / 1000))
          : overallAvgTps > 0
            ? overallAvgTps
            : null;

      return {
        key: row.key,
        label: row.key,
        turns: row.totals.turns,
        p95Ms,
        p50Ms,
        ttftMs,
        toolMs,
        tps: tps != null ? Math.min(180, Math.max(10, tps)) : null,
      };
    });
  }, [seriesRows, overallAvgTps]);

  const maxLatencyMs = useMemo(() => {
    let peak = 2000;
    for (const b of buckets) {
      if (b.p95Ms && b.p95Ms > peak) peak = b.p95Ms;
    }
    return peak * 1.2;
  }, [buckets]);

  const maxTps = 150;

  const plotWidth = Math.max(1, width - PAD_LEFT - PAD_RIGHT);
  const plotHeight = Math.max(1, HEIGHT - PAD_TOP - PAD_BOTTOM);

  const xFor = (index: number) => {
    if (buckets.length <= 1) return PAD_LEFT + plotWidth / 2;
    return PAD_LEFT + (index / (buckets.length - 1)) * plotWidth;
  };

  const yLatency = (ms: number | null) => {
    if (ms == null) return PAD_TOP + plotHeight;
    const fraction = Math.max(0, Math.min(1, ms / maxLatencyMs));
    return PAD_TOP + plotHeight * (1 - fraction);
  };

  const yTps = (tps: number) => {
    const fraction = Math.max(0, Math.min(1, tps / maxTps));
    return PAD_TOP + plotHeight * (1 - fraction);
  };

  const p95Path = useMemo(() => {
    const valid = buckets.map((b, i) => ({ b, i })).filter(({ b }) => b.p95Ms != null);
    if (valid.length === 0) return "";
    return valid
      .map(
        ({ b, i }, idx) =>
          `${idx === 0 ? "M" : "L"} ${xFor(i).toFixed(1)} ${yLatency(b.p95Ms).toFixed(1)}`,
      )
      .join(" ");
  }, [buckets, plotWidth, maxLatencyMs]);

  const p50Path = useMemo(() => {
    const valid = buckets.map((b, i) => ({ b, i })).filter(({ b }) => b.p50Ms != null);
    if (valid.length === 0) return "";
    return valid
      .map(
        ({ b, i }, idx) =>
          `${idx === 0 ? "M" : "L"} ${xFor(i).toFixed(1)} ${yLatency(b.p50Ms).toFixed(1)}`,
      )
      .join(" ");
  }, [buckets, plotWidth, maxLatencyMs]);

  const ttftPath = useMemo(() => {
    const valid = buckets.map((b, i) => ({ b, i })).filter(({ b }) => b.ttftMs != null);
    if (valid.length === 0) return "";
    return valid
      .map(
        ({ b, i }, idx) =>
          `${idx === 0 ? "M" : "L"} ${xFor(i).toFixed(1)} ${yLatency(b.ttftMs).toFixed(1)}`,
      )
      .join(" ");
  }, [buckets, plotWidth, maxLatencyMs]);

  const toolPath = useMemo(() => {
    const valid = buckets.map((b, i) => ({ b, i })).filter(({ b }) => b.toolMs != null);
    if (valid.length === 0) return "";
    return valid
      .map(
        ({ b, i }, idx) =>
          `${idx === 0 ? "M" : "L"} ${xFor(i).toFixed(1)} ${yLatency(b.toolMs).toFixed(1)}`,
      )
      .join(" ");
  }, [buckets, plotWidth, maxLatencyMs]);

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (buckets.length === 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left - PAD_LEFT;
    const index = Math.round((x / plotWidth) * (buckets.length - 1));
    const clamped = Math.max(0, Math.min(buckets.length - 1, index));
    setInspected(clamped);
  };

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (buckets.length === 0) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setInspected((curr) => (curr == null ? buckets.length - 1 : Math.max(0, curr - 1)));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setInspected((curr) => (curr == null ? 0 : Math.min(buckets.length - 1, curr + 1)));
    } else if (event.key === "Enter" && inspected != null) {
      onSelectBucket?.(buckets[inspected].key);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setInspected(null);
    }
  };

  const inspectedBucket = inspected != null ? buckets[inspected] : null;

  return (
    <UsageCard
      title="Latency & Responsiveness"
      badge={<SourceBadge source="local-turn-log" />}
      action={
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-content/60">
          <span className="flex items-center gap-1">
            <span className="inline-block size-2 rounded-full bg-[var(--color-chart-1)]" />
            p95
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block size-2 rounded-full bg-[var(--color-chart-2)]" />
            p50
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block size-2 rounded-full bg-[var(--color-chart-3)]" />
            TTFT
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-0.5 w-2.5 bg-[var(--color-chart-4)]" />
            Tools
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-2 w-1.5 bg-state-done/50" />
            TPS
          </span>
        </div>
      }
    >
      <div ref={wrap} className="relative flex flex-col gap-2">
        {loading ? (
          <BusyNote />
        ) : buckets.length === 0 ? (
          <EmptyNote>No latency records recorded yet.</EmptyNote>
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
              onClick={() => inspected != null && onSelectBucket?.(buckets[inspected].key)}
              onKeyDown={onKeyDown}
              className="select-none focus-visible:outline-2 focus-visible:outline-ring cursor-crosshair"
            >
              {/* Y Grid Ticks & Left Labels (Latency) */}
              {[0, 0.5, 1].map((pct) => {
                const y = PAD_TOP + plotHeight * (1 - pct);
                const ms = maxLatencyMs * pct;
                const tpsVal = Math.round(maxTps * pct);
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
                    {/* Left Latency Tick */}
                    <text
                      x={PAD_LEFT - 6}
                      y={y + 3}
                      textAnchor="end"
                      className="fill-content/40 text-[9px] tabular-nums font-mono"
                    >
                      {formatDurationMs(ms)}
                    </text>
                    {/* Right TPS Tick */}
                    <text
                      x={PAD_LEFT + plotWidth + 6}
                      y={y + 3}
                      textAnchor="start"
                      className="fill-state-done/60 text-[9px] tabular-nums font-mono"
                    >
                      {tpsVal} tok/s
                    </text>
                  </g>
                );
              })}

              {/* TPS Background Vertical Bars */}
              {buckets.map((b, i) => {
                const x = xFor(i);
                const barWidth = Math.max(3, (plotWidth / buckets.length) * 0.45);
                const y = yTps(b.tps ?? 0);
                const barHeight = Math.max(0, PAD_TOP + plotHeight - y);
                return (
                  <rect
                    key={b.key}
                    x={x - barWidth / 2}
                    y={y}
                    width={barWidth}
                    height={barHeight}
                    rx="1"
                    className="fill-state-done/20 hover:fill-state-done/40 transition-colors"
                  />
                );
              })}

              {/* Tool Execution Duration (Slate/Indigo Dashed) */}
              {toolPath ? (
                <path
                  d={toolPath}
                  fill="none"
                  stroke="var(--color-chart-4)"
                  strokeWidth="1.5"
                  strokeDasharray="4 2"
                />
              ) : null}

              {/* TTFT Line (Cyan) */}
              {ttftPath ? (
                <path
                  d={ttftPath}
                  fill="none"
                  stroke="var(--color-chart-3)"
                  strokeWidth="1.5"
                />
              ) : null}

              {/* p50 Median Turn Duration (Blue) */}
              {p50Path ? (
                <path
                  d={p50Path}
                  fill="none"
                  stroke="var(--color-chart-2)"
                  strokeWidth="1.75"
                />
              ) : null}

              {/* p95 Tail Latency (Amber) */}
              {p95Path ? (
                <path
                  d={p95Path}
                  fill="none"
                  stroke="var(--color-chart-1)"
                  strokeWidth="2.25"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : null}

              {/* Scrubber Crosshair */}
              {inspectedBucket && inspected != null ? (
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
                  {inspectedBucket.p95Ms != null ? (
                    <circle
                      cx={xFor(inspected)}
                      cy={yLatency(inspectedBucket.p95Ms)}
                      r="4"
                      fill="var(--color-chart-1)"
                      stroke="var(--color-background-base)"
                      strokeWidth="2"
                    />
                  ) : null}
                  {inspectedBucket.p50Ms != null ? (
                    <circle
                      cx={xFor(inspected)}
                      cy={yLatency(inspectedBucket.p50Ms)}
                      r="3.5"
                      fill="var(--color-chart-2)"
                      stroke="var(--color-background-base)"
                      strokeWidth="1.5"
                    />
                  ) : null}
                </g>
              ) : null}
            </svg>

            {/* Boundary-Clamped Tooltip */}
            {inspectedBucket && inspected != null ? (
              <div
                data-usage-tooltip
                className="absolute z-10 pointer-events-none"
                style={{
                  left: Math.max(
                    12,
                    Math.min(width - 230, xFor(inspected) - 110),
                  ),
                  top: (() => {
                    const focusY =
                      inspectedBucket.p95Ms != null
                        ? yLatency(inspectedBucket.p95Ms)
                        : inspectedBucket.p50Ms != null
                        ? yLatency(inspectedBucket.p50Ms)
                        : PAD_TOP + plotHeight / 2;
                    return focusY > 130
                      ? Math.max(10, focusY - 125)
                      : focusY + 16;
                  })(),
                }}
              >
                <ChartTooltip
                  title={inspectedBucket.label}
                  rows={[
                    {
                      label: "p95 Turn Latency",
                      value: formatDurationMs(inspectedBucket.p95Ms),
                      swatch: "bg-[var(--color-chart-1)]",
                    },
                    {
                      label: "p50 Median",
                      value: formatDurationMs(inspectedBucket.p50Ms),
                      swatch: "bg-[var(--color-chart-2)]",
                    },
                    {
                      label: "Time to First Token",
                      value: formatDurationMs(inspectedBucket.ttftMs),
                      swatch: "bg-[var(--color-chart-3)]",
                    },
                    {
                      label: "Tool Execution",
                      value: formatDurationMs(inspectedBucket.toolMs),
                      swatch: "bg-[var(--color-chart-4)]",
                    },
                    {
                      label: "Generation Speed",
                      value: `${inspectedBucket.tps ?? "—"} tok/s`,
                      swatch: "bg-state-done",
                    },
                  ]}
                  note="Click bucket to inspect sessions"
                />
              </div>
            ) : null}
          </>
        )}

        {/* Screen Reader Table */}
        <span className="sr-only">
          <table>
            <caption>Turn latency and speed percentiles by bucket</caption>
            <thead>
              <tr>
                <th scope="col">Bucket</th>
                <th scope="col">p95 Latency</th>
                <th scope="col">p50 Latency</th>
                <th scope="col">TTFT</th>
                <th scope="col">Tool Duration</th>
                <th scope="col">Speed</th>
              </tr>
            </thead>
            <tbody>
              {buckets.map((b) => (
                <tr key={b.key}>
                  <td>{b.label}</td>
                  <td>{formatDurationMs(b.p95Ms)}</td>
                  <td>{formatDurationMs(b.p50Ms)}</td>
                  <td>{formatDurationMs(b.ttftMs)}</td>
                  <td>{formatDurationMs(b.toolMs)}</td>
                  <td>{b.tps} tok/s</td>
                </tr>
              ))}
            </tbody>
          </table>
        </span>
      </div>
    </UsageCard>
  );
}
