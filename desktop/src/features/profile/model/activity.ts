import type { BreakdownRow } from "../../usage/model/usageApi";
import { addDays, sumTotals } from "../../usage/model/usageAnalytics";

export type ActivitySummary = {
  totalTokens: number;
  tokensKnown: boolean;
  turns: number;
  activeDays: number;
  since: string | null;
  currentStreak: number;
  longestStreak: number;
};

export function summarizeActivity(
  days: BreakdownRow[],
  today: string,
): ActivitySummary {
  const active = days
    .filter((row) => row.totals.turns > 0)
    .map((row) => row.key)
    .sort();
  const totals = sumTotals(days.map((row) => row.totals));

  let longestStreak = 0;
  let run = 0;
  active.forEach((day, index) => {
    run = index > 0 && addDays(active[index - 1], 1) === day ? run + 1 : 1;
    longestStreak = Math.max(longestStreak, run);
  });
  const last = active[active.length - 1];
  const alive = last === today || last === addDays(today, -1);

  return {
    totalTokens: totals.total,
    tokensKnown: totals.turns === 0 || totals.usageNotReported < totals.turns,
    turns: totals.turns,
    activeDays: active.length,
    since: active[0] ?? null,
    currentStreak: alive ? run : 0,
    longestStreak,
  };
}

export function activityThresholds(values: number[]): number[] {
  const sorted = values.filter((value) => value > 0).sort((a, b) => a - b);
  if (sorted.length === 0) return [];
  return [0.25, 0.5, 0.75].map(
    (share) => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))],
  );
}

export function activityLevel(value: number, thresholds: number[]): number {
  if (!(value > 0)) return 0;
  return 1 + thresholds.filter((threshold) => value > threshold).length;
}
