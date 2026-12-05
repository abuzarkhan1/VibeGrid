import type { ReactNode } from "react";
import type { CapabilitySource } from "../model/providerCapabilities";

const SOURCE_LABEL: Record<CapabilitySource, string> = {
  "provider-api": "Provider API",
  "local-turn-log": "Local turn log",
  estimate: "Estimate",
  "best-effort": "Best effort",
  none: "Not available",
};

const SOURCE_HINT: Record<CapabilitySource, string> = {
  "provider-api": "Values reported by the provider.",
  "local-turn-log": "Measured from turns saved on this machine.",
  estimate: "Calculated from published rates, not an invoice.",
  "best-effort": "Parsed from an undocumented source; may be incomplete.",
  none: "This provider does not report this value.",
};

export function SourceBadge({
  source,
  reason,
}: {
  source: CapabilitySource;
  reason?: string | null;
}) {
  if (source === "none") return null;
  return (
    <span
      title={reason ?? SOURCE_HINT[source]}
      className="shrink-0 rounded-full border border-content/10 bg-content/[0.04] px-1.5 py-px text-[10px] leading-3 text-content-muted"
    >
      {SOURCE_LABEL[source]}
    </span>
  );
}

/**
 * House card, following the settings page idiom: rounded surface on
 * `bg-content/3` with a full-bleed divider header. `flush` drops the body
 * padding so children render as full-bleed rows (used by the unified quota
 * card). The header wraps into a second line at narrow widths instead of
 * clipping the title or the actions.
 */
export function UsageCard({
  title,
  badge,
  action,
  children,
  className = "",
  flush = false,
}: {
  title: string;
  badge?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  flush?: boolean;
}) {
  return (
    <section
      className={`min-w-0 overflow-hidden rounded-xl border border-content/10 bg-content/3 ${className}`}
    >
      <div className="flex min-h-11 flex-wrap items-center gap-2 border-b border-content/10 px-4 py-2.5">
        <h2 className="min-w-0 text-[13px] font-semibold text-content">
          {title}
        </h2>
        {badge}
        {action ? (
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {action}
          </div>
        ) : null}
      </div>
      <div className={flush ? "" : "p-4"}>{children}</div>
    </section>
  );
}

/**
 * The one stat tile for the page (cost strip and KPI strip share it).
 * While the first load is in flight the tile renders a pulse skeleton
 * instead of a fabricated zero.
 */
export function StatTile({
  label,
  value,
  delta,
  sparkline,
  detail,
  subdetail,
  badge,
  loading = false,
  onClick,
}: {
  label: string;
  value: string;
  delta?: ReactNode;
  sparkline?: ReactNode;
  detail?: ReactNode;
  subdetail?: ReactNode;
  badge?: ReactNode;
  loading?: boolean;
  onClick?: () => void;
}) {
  if (loading) {
    return (
      <div
        aria-busy="true"
        className="min-w-0 rounded-xl border border-content/10 bg-content/3 px-4 py-2.5"
      >
        <div className="h-3 w-16 animate-pulse rounded bg-content/10 motion-reduce:animate-none" />
        <div className="mt-2 h-5 w-24 animate-pulse rounded bg-content/10 motion-reduce:animate-none" />
      </div>
    );
  }
  return (
    <div
      data-usage-stat-tile
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      className={`min-w-0 rounded-xl border border-content/10 bg-content/3 px-4 py-2.5 transition-colors ${
        onClick
          ? "cursor-pointer hover:border-content/25 hover:bg-content/6 focus-visible:outline-2 focus-visible:outline-ring"
          : ""
      }`}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <div className="min-w-0 text-[10px] font-medium uppercase tracking-wide text-content/60 sm:flex-1 sm:truncate">
          {label}
        </div>
        {badge}
      </div>
      <div className="mt-1 flex items-end justify-between gap-2">
        <div className="min-w-0 truncate font-mono text-[22px] font-semibold leading-6 tabular-nums text-content/90">
          {value}
        </div>
        {sparkline ? (
          <div className="hidden shrink-0 sm:block">{sparkline}</div>
        ) : null}
      </div>
      {delta || detail ? (
        <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          {delta}
          {detail ? (
            <div className="min-w-0 truncate text-[10px] text-content-muted">
              {detail}
            </div>
          ) : null}
        </div>
      ) : null}
      {subdetail ? (
        <div className="mt-1 min-w-0 truncate text-[10px] text-content-muted">
          {subdetail}
        </div>
      ) : null}
    </div>
  );
}

/** Signed change vs the previous equal-length period; em dash when unknown. */
export function DeltaChip({
  value,
  suffix = "%",
  polarity = "neutral",
  invert = false,
}: {
  value: number | null;
  suffix?: string;
  polarity?: "positive" | "negative" | "neutral" | "auto";
  invert?: boolean;
}) {
  if (value == null) {
    return (
      <span
        className="shrink-0 text-[10px] tabular-nums text-content-muted"
        title="No comparable previous period"
      >
        —
      </span>
    );
  }
  const formatted = Math.abs(value)
    .toFixed(1)
    .replace(/\.0$/, "");
  const arrow = value > 0 ? "▲" : value < 0 ? "▼" : "";
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";

  let colorClass = "text-content/60";
  if (polarity === "auto" || polarity === "positive" || polarity === "negative") {
    const isGood = invert ? value < 0 : value > 0;
    const isBad = invert ? value > 0 : value < 0;
    if (value !== 0) {
      if (isGood) {
        colorClass =
          "text-[var(--color-diff-add-fg,#34d399)] bg-[var(--color-diff-add-bg,rgba(52,211,153,0.1))] px-1 py-0.5 rounded";
      } else if (isBad) {
        colorClass =
          "text-[var(--color-danger-fg,#f87171)] bg-[var(--color-diff-del-bg,rgba(248,113,113,0.1))] px-1 py-0.5 rounded";
      }
    }
  }

  return (
    <span className={`shrink-0 text-[10px] tabular-nums ${colorClass}`}>
      {`${arrow ? `${arrow} ` : ""}${sign}${formatted}${suffix}`}
    </span>
  );
}

/** 64×18 trend line for a KPI tile; decorative, the tile states the value. */
export function Sparkline({
  values,
  label,
  width = 64,
  height = 18,
}: {
  values: (number | null)[];
  label: string;
  width?: number;
  height?: number;
}) {
  const compact = values.filter(
    (value): value is number => value != null && Number.isFinite(value),
  );
  if (compact.length < 2) {
    return (
      <span
        className="inline-block shrink-0"
        style={{ width, height }}
        aria-hidden
      />
    );
  }
  const max = Math.max(...compact);
  const min = Math.min(...compact);
  const span = max - min;
  const x = (index: number) => 1 + (index * (width - 2)) / (compact.length - 1);
  const y = (value: number) =>
    span === 0 ? height / 2 : height - 1 - ((value - min) / span) * (height - 2);
  const line = compact
    .map((value, index) => {
      const command = index === 0 ? "M" : "L";
      return `${command}${x(index).toFixed(1)},${y(value).toFixed(1)}`;
    })
    .join(" ");
  const baseline = height;
  const area = `${line} L${x(compact.length - 1).toFixed(1)},${baseline} L${x(0).toFixed(1)},${baseline} Z`;
  const lastX = x(compact.length - 1);
  const lastY = y(compact[compact.length - 1]);
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className="shrink-0"
      aria-hidden="true"
      focusable="false"
      data-sparkline={label}
    >
      <path d={area} className="fill-accent/10" />
      <path
        d={line}
        className="fill-none stroke-accent"
        strokeWidth={1}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx={lastX} cy={lastY} r={2} className="fill-accent" />
    </svg>
  );
}

/** Floating readout for chart inspection; never intercepts the pointer. */
export function ChartTooltip({
  title,
  delta,
  rows,
  note,
}: {
  title?: ReactNode;
  delta?: ReactNode;
  rows: { label: string; value: string; swatch?: string }[];
  note?: ReactNode;
}) {
  return (
    <div className="pointer-events-none rounded-lg border border-stroke bg-background-base px-2.5 py-2 text-[12px] shadow-md">
      {title || delta ? (
        <div className="mb-1 flex items-baseline justify-between gap-3">
          <span className="text-content/60">{title}</span>
          {delta}
        </div>
      ) : null}
      <div className="flex flex-col gap-0.5">
        {rows.map((row) => (
          <div
            key={row.label}
            className="flex items-baseline justify-between gap-4"
          >
            <span className="flex items-center gap-1.5 text-content-muted">
              {row.swatch ? (
                <span
                  className={`size-2 shrink-0 rounded-[2px] ${row.swatch}`}
                  aria-hidden
                />
              ) : null}
              {row.label}
            </span>
            <span className="tabular-nums text-content/85">{row.value}</span>
          </div>
        ))}
      </div>
      {note ? (
        <div className="mt-1 max-w-52 text-[10px] leading-snug text-content-muted">
          {note}
        </div>
      ) : null}
    </div>
  );
}

/** Placeholder for a chart body whose data has not resolved yet. */
export function BusyNote() {
  return (
    <div
      role="status"
      aria-busy="true"
      className="rounded-lg border border-dashed border-content/10 px-4 py-8 text-center text-[12px] text-content-muted"
    >
      <span className="motion-safe:animate-pulse">Loading…</span>
    </div>
  );
}

export function EmptyNote({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-content/10 px-4 py-6 text-center text-[12px] text-content-muted">
      {children}
    </div>
  );
}
