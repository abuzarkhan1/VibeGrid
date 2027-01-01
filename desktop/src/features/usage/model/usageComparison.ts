import { providerLabel } from "./providerCapabilities";
import {
  addDays,
  cacheHitPercent,
  localDateKey,
  rangeWindow,
  sumTotals,
  type RangeWindow,
  type UsageRange,
} from "./usageAnalytics";
import type { BreakdownRow } from "./usageApi";

export function previousRangeWindow(
  range: UsageRange,
  anchor: Date,
  customFrom?: number | null,
  customTo?: number | null,
): RangeWindow | null {
  if (range === "all") return null;

  if (range === "custom") {
    if (
      customFrom == null ||
      customTo == null ||
      !Number.isFinite(customFrom) ||
      !Number.isFinite(customTo)
    ) {
      return null;
    }
    const actualFrom = Math.min(customFrom, customTo);
    const actualTo = Math.max(customFrom, customTo);
    const duration = actualTo - actualFrom;
    const prevFrom = actualFrom - duration;
    const prevTo = actualFrom;
    const fromDate = localDateKey(new Date(prevFrom));
    const toDate = localDateKey(new Date(prevTo));
    const days = Math.max(1, Math.round(duration / 86400000));
    return {
      from: prevFrom,
      to: prevTo,
      fromDate,
      toDate,
      days,
    };
  }

  if (range === "24h") {
    const prevFrom = anchor.getTime() - 48 * 3600 * 1000;
    const prevTo = anchor.getTime() - 24 * 3600 * 1000;
    return {
      from: prevFrom,
      to: prevTo,
      fromDate: localDateKey(new Date(prevFrom)),
      toDate: localDateKey(new Date(prevTo)),
      days: 1,
    };
  }

  const current = rangeWindow(range, anchor);
  const fromDate = addDays(current.fromDate, -current.days);
  const toDate = addDays(current.fromDate, -1);
  return {
    from: startOfLocalDay(fromDate),
    to: startOfLocalDay(current.fromDate),
    fromDate,
    toDate,
    days: current.days,
  };
}

function startOfLocalDay(dateKey: string): number {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(year, month - 1, day).getTime();
}

export function deltaPercent(
  current: number,
  previous: number | null | undefined,
): number | null {
  if (previous == null || !Number.isFinite(previous) || previous <= 0) {
    return null;
  }
  if (!Number.isFinite(current)) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

export type ProviderShare = {
  provider: string;
  label: string;
  tokens: number;
  fraction: number;
};

export function providerShare(
  rows: BreakdownRow[],
  limit = 4,
): ProviderShare[] {
  const entries = rows
    .map((row) => ({
      provider: row.provider ?? row.key,
      tokens: row.totals.total,
    }))
    .filter((entry) => entry.tokens > 0)
    .sort(
      (left, right) =>
        right.tokens - left.tokens ||
        left.provider.localeCompare(right.provider),
    );
  const sum = entries.reduce((best, entry) => best + entry.tokens, 0);
  if (sum <= 0) return [];
  const share: ProviderShare[] = entries.slice(0, limit).map((entry) => ({
    provider: entry.provider,
    label: providerLabel(entry.provider),
    tokens: entry.tokens,
    fraction: entry.tokens / sum,
  }));
  const otherTokens = entries
    .slice(limit)
    .reduce((best, entry) => best + entry.tokens, 0);
  if (otherTokens > 0) {
    share.push({
      provider: "other",
      label: "Other",
      tokens: otherTokens,
      fraction: otherTokens / sum,
    });
  }
  return share;
}

const PROVIDER_COLORS = 5;

export function providerColors(
  rows: { provider: string; tokens: number }[],
): (provider: string) => string {
  const ranked = [...rows]
    .filter((row) => row.tokens > 0)
    .sort(
      (left, right) =>
        right.tokens - left.tokens || left.provider.localeCompare(right.provider),
    )
    .slice(0, PROVIDER_COLORS)
    .map((row) => row.provider);
  return (provider) => {
    const index = ranked.indexOf(provider);
    return index < 0 ? "var(--usage-other)" : `var(--usage-${index + 1})`;
  };
}

export type SparkMetric = "total" | "turns" | "cacheHit";

export function sparklineSeries(
  rows: BreakdownRow[],
  metric: SparkMetric,
  limit = 30,
): (number | null)[] {
  const ordered = [...rows].sort((left, right) =>
    left.key.localeCompare(right.key),
  );
  if (ordered.length === 0) return [];
  const bucketSize = Math.max(1, Math.ceil(ordered.length / Math.max(1, limit)));
  const values: (number | null)[] = [];
  for (let index = 0; index < ordered.length; index += bucketSize) {
    const totals = sumTotals(
      ordered.slice(index, index + bucketSize).map((row) => row.totals),
    );
    if (metric === "turns") values.push(totals.turns);
    else if (metric === "cacheHit") values.push(cacheHitPercent(totals));
    else values.push(totals.total);
  }
  return values;
}
