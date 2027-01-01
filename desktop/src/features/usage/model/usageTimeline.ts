import { addDays, weekdayIndex } from "./usageAnalytics";

export type TimelineBucket = { key: string; label: string; title: string };
export type Timeline = {
  unit: "day" | "week";
  buckets: TimelineBucket[];
  indexOf: (day: string) => number;
};

const MAX_DAILY_BUCKETS = 120;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

export function formatDay(key: string, includeYear = false): string {
  const date = new Date(`${key}T12:00:00`);
  if (Number.isNaN(date.getTime())) return key;
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(includeYear ? { year: "numeric" as const } : {}),
  });
}

export function buildTimeline(
  days: string[],
  fromDate: string | null = null,
  toDate: string | null = null,
): Timeline {
  const sorted = [...new Set(days)].filter((day) => DAY_KEY.test(day)).sort();
  const first = [fromDate, sorted[0]].filter(Boolean).sort()[0];
  const last = [toDate, sorted[sorted.length - 1]].filter(Boolean).sort().pop();
  if (!first || !last) return { unit: "day", buckets: [], indexOf: () => -1 };

  const all: string[] = [];
  for (let day = first; day <= last; day = addDays(day, 1)) all.push(day);
  const includeYear = first.slice(0, 4) !== last.slice(0, 4);
  const unit = all.length > MAX_DAILY_BUCKETS ? "week" : "day";
  const keyOf = (day: string) =>
    unit === "week" ? addDays(day, -weekdayIndex(day)) : day;
  const keys = [...new Set(all.map(keyOf))];
  const positions = new Map(keys.map((key, index) => [key, index]));
  return {
    unit,
    buckets: keys.map((key) => ({
      key,
      label: formatDay(key),
      title:
        unit === "week"
          ? `${formatDay(key)} – ${formatDay(addDays(key, 6), includeYear)}`
          : formatDay(key, includeYear),
    })),
    indexOf: (day) => positions.get(keyOf(day)) ?? -1,
  };
}

export function niceScale(
  peak: number,
  count = 4,
): { max: number; ticks: number[] } {
  if (!(peak > 0) || !Number.isFinite(peak)) return { max: 1, ticks: [0, 1] };
  const rough = peak / count;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step =
    [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((value) => value >= rough) ??
    10 * magnitude;
  const steps = Math.ceil(peak / step - 1e-9);
  return {
    max: steps * step,
    ticks: Array.from({ length: steps + 1 }, (_, index) => index * step),
  };
}
