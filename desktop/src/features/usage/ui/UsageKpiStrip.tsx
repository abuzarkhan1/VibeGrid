import type { ReactNode } from "react";
import type { BreakdownRow, UsageTotals } from "../model/usageApi";
import {
  cacheHitPercent,
  formatExactTokens,
  formatTokenCount,
} from "../model/usageAnalytics";
import { deltaPercent } from "../model/usageComparison";
import { buildTimeline, formatDay } from "../model/usageTimeline";
import { DeltaChip } from "./UsagePrimitives";

export function UsageKpiStrip({
  totals,
  seriesRows,
  previousTotals = null,
  fromDate = null,
  toDate = null,
  loading = false,
}: {
  totals: UsageTotals;
  seriesRows: BreakdownRow[];
  previousTotals?: UsageTotals | null;
  fromDate?: string | null;
  toDate?: string | null;
  loading?: boolean;
}) {
  const known = (value: UsageTotals) =>
    value.turns === 0 || value.usageNotReported < value.turns;
  const tokensKnown = known(totals);
  const hitRate = tokensKnown ? cacheHitPercent(totals) : null;
  const previous =
    previousTotals && previousTotals.turns > 0 ? previousTotals : null;
  const previousHit = previous ? cacheHitPercent(previous) : null;
  const peak = seriesRows.reduce<BreakdownRow | null>(
    (best, row) => (row.totals.total > (best?.totals.total ?? 0) ? row : best),
    null,
  );
  const activeDays = seriesRows.filter((row) => row.totals.turns > 0).length;

  const timeline = buildTimeline(
    seriesRows.map((row) => row.key),
    fromDate,
    toDate,
  );
  const perDay = activeDays > 0 ? totals.total / activeDays : 0;

  return (
    <section
      aria-label="Usage summary"
      className="flex flex-wrap items-end gap-x-4 gap-y-5 px-5 pb-1 pt-4"
    >
      <Fact
        label="Total tokens"
        hint="Reported tokens in this range"
        value={tokensKnown ? formatTokenCount(totals.total) : "—"}
        loading={loading}
        hero
        note={
          tokensKnown && perDay > 0
            ? `${formatTokenCount(perDay)} on an average active day`
            : undefined
        }
        delta={
          previous && known(previous) && tokensKnown ? (
            <Delta value={deltaPercent(totals.total, previous.total)} />
          ) : null
        }
      />
      <Fact
        label="Total turns"
        hint="Recorded turns in this range"
        value={formatExactTokens(totals.turns)}
        note={
          activeDays > 0
            ? `${formatExactTokens(Math.round(totals.turns / activeDays))} per active day`
            : undefined
        }
        loading={loading}
        delta={
          previous ? <Delta value={deltaPercent(totals.turns, previous.turns)} /> : null
        }
      />
      <Fact
        label="Cache hit"
        hint="Cached reads as a share of input plus cached reads"
        value={hitRate == null ? "—" : `${hitRate}%`}
        loading={loading}
        note="of prompt tokens"
        delta={
          hitRate != null && previousHit != null ? (
            <Delta
              value={Math.round((hitRate - previousHit) * 10) / 10}
              suffix=" pts"
              judged
            />
          ) : null
        }
      />
      <Fact
        label="Peak day"
        hint="Most reported tokens in one day"
        value={tokensKnown ? formatTokenCount(peak?.totals.total ?? 0) : "—"}
        loading={loading}
        note={tokensKnown && peak ? formatDay(peak.key) : undefined}
      />
      <Fact
        label="Active days"
        hint="Days with recorded turns"
        value={formatExactTokens(activeDays)}
        loading={loading}
        note={
          timeline.unit === "day" && timeline.buckets.length > 0
            ? `of ${timeline.buckets.length} days`
            : undefined
        }
      />
    </section>
  );
}

function Delta({
  value,
  suffix,
  judged = false,
}: {
  value: number | null;
  suffix?: string;
  judged?: boolean;
}) {
  if (value == null) return null;
  return (
    <span className="inline-flex items-center gap-1" title="Compared with the period just before this one">
      <DeltaChip value={value} suffix={suffix} polarity={judged ? "auto" : "neutral"} />
    </span>
  );
}

function Fact({
  label,
  hint,
  value,
  note,
  delta,
  hero = false,
  loading,
}: {
  label: string;
  hint: string;
  value: string;
  note?: string;
  delta?: ReactNode;
  hero?: boolean;
  loading: boolean;
}) {
  return (
    <div
      data-usage-stat={label}
      title={hint}
      className={
        hero
          ? "min-w-0 flex-[1_1_100%] lg:flex-[1_1_220px]"
          : "min-w-24 flex-[1_1_96px] border-content/10 lg:border-l lg:pl-4"
      }
    >
      <div className={`font-medium text-content-muted ${hero ? "text-[12px]" : "text-[11px]"}`}>
        {label}
      </div>
      {loading ? (
        <span
          aria-busy="true"
          className={`mt-2 block animate-pulse rounded-md bg-content/10 motion-reduce:animate-none ${hero ? "h-8 w-24" : "h-6 w-14"}`}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span
            className={`font-semibold text-content ${hero ? "mt-0.5 text-[28px] leading-8 tracking-[-0.025em]" : "mt-0.5 text-[17px] leading-6 tracking-[-0.01em]"}`}
          >
            {value}
          </span>
          {delta}
        </div>
      )}
      {!loading && note ? (
        <div className="truncate text-[11px] text-content-muted">{note}</div>
      ) : null}
    </div>
  );
}
