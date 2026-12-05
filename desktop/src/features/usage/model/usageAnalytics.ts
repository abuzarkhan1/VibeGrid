import type {
  BreakdownRow,
  HeatmapCell,
  HeatmapMetric,
  UsageTotals,
} from "./usageApi";

export const USAGE_RANGES = ["24h", "7d", "30d", "90d", "mtd", "all"] as const;
export type UsageRange = (typeof USAGE_RANGES)[number] | "custom";

export const RANGE_LABELS: Record<string, string> = {
  "24h": "24 hours",
  "7d": "7 days",
  "30d": "30 days",
  "90d": "90 days",
  mtd: "Month-to-date",
  all: "All time",
  custom: "Custom",
};

export const METRIC_LABELS: Record<HeatmapMetric, string> = {
  turns: "Turns",
  input: "Input",
  output: "Output",
  cached: "Cached",
  total: "Total tokens",
};

export function emptyTotals(): UsageTotals {
  return {
    turns: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    total: 0,
    usageNotReported: 0,
    reportedCost: 0,
  };
}

export function sumTotals(rows: UsageTotals[]): UsageTotals {
  const total = emptyTotals();
  for (const row of rows) {
    total.turns += row.turns;
    total.input += row.input;
    total.output += row.output;
    total.cacheRead += row.cacheRead;
    total.cacheWrite += row.cacheWrite;
    total.total += row.total;
    total.usageNotReported += row.usageNotReported;
    total.reportedCost += row.reportedCost;
  }
  return total;
}

export function metricValue(
  totals: UsageTotals,
  metric: HeatmapMetric,
): number {
  switch (metric) {
    case "turns":
      return totals.turns;
    case "input":
      return totals.input;
    case "output":
      return totals.output;
    case "cached":
      return totals.cacheRead + totals.cacheWrite;
    default:
      return totals.total;
  }
}

/** One fetched bucket carries every metric, so toggles never refetch. */
export function heatmapCellValue(
  cell: HeatmapCell,
  metric: HeatmapMetric,
): number {
  switch (metric) {
    case "turns":
      return cell.turns;
    case "input":
      return cell.input;
    case "output":
      return cell.output;
    case "cached":
      return cell.cached;
    default:
      return cell.total;
  }
}

/** "28.6K"; exact digits stay available through formatExactTokens. */
export function formatTokenCount(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (abs < 1_000) return `${sign}${Math.round(abs)}`;
  const units: [limit: number, suffix: string][] = [
    [1_000_000_000, "B"],
    [1_000_000, "M"],
    [1_000, "K"],
  ];
  for (const [limit, suffix] of units) {
    if (abs < limit) continue;
    const scaled = abs / limit;
    const digits = scaled >= 100 ? 0 : 1;
    const text = scaled.toFixed(digits).replace(/\.0$/, "");
    return `${sign}${text}${suffix}`;
  }
  return `${sign}${Math.round(abs)}`;
}

export function formatExactTokens(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

/** Cache reads as a share of all prompt tokens, or null without input. */
export function cacheHitPercent(totals: UsageTotals): number | null {
  const prompt = totals.input + totals.cacheRead;
  if (prompt <= 0) return null;
  return Math.round((totals.cacheRead / prompt) * 1000) / 10;
}

export function localDateKey(date: Date): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export function addDays(dateKey: string, delta: number): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  return localDateKey(new Date(year, month - 1, day + delta, 12));
}

/** Monday-first index, matching the heatmap rows. */
export function weekdayIndex(dateKey: string): number {
  const [year, month, day] = dateKey.split("-").map(Number);
  return (new Date(year, month - 1, day, 12).getDay() + 6) % 7;
}

export type HeatmapDay = {
  date: string;
  value: number;
  cell?: HeatmapCell;
};

/** GitHub-style calendar: Monday-first columns of weeks. */
export function buildDayHeatmap(
  cells: HeatmapCell[],
  fromDate: string,
  toDate: string,
): (HeatmapDay | null)[][] {
  const byDate = new Map(cells.map((cell) => [cell.date, cell]));
  const start = addDays(fromDate, -weekdayIndex(fromDate));
  const end = addDays(toDate, 6 - weekdayIndex(toDate));
  const weeks: (HeatmapDay | null)[][] = [];
  for (let cursor = start; cursor <= end; cursor = addDays(cursor, 7)) {
    const week: (HeatmapDay | null)[] = [];
    for (let offset = 0; offset < 7; offset += 1) {
      const date = addDays(cursor, offset);
      if (date < fromDate || date > toDate) {
        week.push(null);
        continue;
      }
      const cell = byDate.get(date);
      week.push({ date, value: cell?.value ?? 0, cell });
    }
    weeks.push(week);
  }
  return weeks;
}

/** 7×24 grid: which weekday-hour slots carry the most usage. */
export function buildHourHeatmap(cells: HeatmapCell[]): number[][] {
  const grid = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  for (const cell of cells) {
    if (cell.hour == null || cell.hour < 0 || cell.hour > 23) continue;
    grid[weekdayIndex(cell.date)][cell.hour] += cell.value;
  }
  return grid;
}

export function heatmapLevel(value: number, max: number): number {
  if (!(value > 0) || !(max > 0)) return 0;
  return Math.min(4, Math.ceil((value / max) * 4));
}

export type RangeWindow = {
  from: number | null;
  to: number | null;
  fromDate: string;
  toDate: string;
  days: number;
};

export function rangeWindow(
  range: UsageRange,
  now = new Date(),
  customFrom?: number | null,
  customTo?: number | null,
): RangeWindow {
  if (range === "custom") {
    if (
      customFrom != null &&
      customTo != null &&
      Number.isFinite(customFrom) &&
      Number.isFinite(customTo)
    ) {
      const actualFrom = Math.min(customFrom, customTo);
      const actualTo = Math.max(customFrom, customTo);
      const fromDate = localDateKey(new Date(actualFrom));
      const toDate = localDateKey(new Date(actualTo));
      const days = Math.max(
        1,
        Math.round((actualTo - actualFrom) / (24 * 3600 * 1000)),
      );
      return {
        from: actualFrom,
        to: actualTo,
        fromDate,
        toDate,
        days,
      };
    }
    const toDate = localDateKey(now);
    const fromDate = addDays(toDate, -6);
    return {
      from: now.getTime() - 7 * 86400000,
      to: now.getTime(),
      fromDate,
      toDate,
      days: 7,
    };
  }
  if (range === "24h") {
    const toDate = localDateKey(now);
    const fromDate = addDays(toDate, -1);
    return {
      from: now.getTime() - 24 * 3600 * 1000,
      to: now.getTime(),
      fromDate,
      toDate,
      days: 1,
    };
  }
  if (range === "mtd") {
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const toDate = localDateKey(now);
    const fromDate = localDateKey(startOfMonth);
    const days = Math.max(1, now.getDate());
    return {
      from: startOfMonth.getTime(),
      to: now.getTime(),
      fromDate,
      toDate,
      days,
    };
  }
  const days = range === "all" ? 365 : Number.parseInt(range, 10);
  const toDate = localDateKey(now);
  const fromDate = addDays(toDate, -(days - 1));
  if (range === "all") {
    return { from: null, to: null, fromDate, toDate, days };
  }
  return {
    from: startOfLocalDay(fromDate),
    to: startOfLocalDay(addDays(toDate, 1)),
    fromDate,
    toDate,
    days,
  };
}

/**
 * Type 7 Linear Interpolation Percentile (NIST / NumPy / R standard).
 */
export function calculateType7Percentile(
  sortedSamples: number[],
  percentile: number,
): number | null {
  if (sortedSamples.length === 0) return null;
  if (sortedSamples.length === 1) return sortedSamples[0];
  const p = Math.max(0, Math.min(100, percentile));
  const rank = (p / 100) * (sortedSamples.length - 1);
  const lowerIdx = Math.floor(rank);
  const upperIdx = Math.ceil(rank);
  const weight = rank - lowerIdx;
  return (1 - weight) * sortedSamples[lowerIdx] + weight * sortedSamples[upperIdx];
}

export function formatDurationMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  return `${seconds >= 10 ? seconds.toFixed(1) : seconds.toFixed(2)}s`;
}

function startOfLocalDay(dateKey: string): number {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(year, month - 1, day).getTime();
}

/** Earliest recorded day across day-bucket rows, or null when empty. */
export function dataSince(rows: BreakdownRow[]): string | null {
  let earliest: string | null = null;
  for (const row of rows) {
    if (row.key && (!earliest || row.key < earliest)) earliest = row.key;
  }
  return earliest;
}
