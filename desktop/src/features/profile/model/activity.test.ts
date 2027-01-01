import { describe, expect, it } from "vitest";
import type { BreakdownRow } from "../../usage/model/usageApi";
import { emptyTotals } from "../../usage/model/usageAnalytics";
import {
  activityLevel,
  activityThresholds,
  summarizeActivity,
} from "./activity";

const day = (key: string, turns = 1, total = 10): BreakdownRow => ({
  key,
  totals: { ...emptyTotals(), turns, total },
});

describe("summarizeActivity", () => {
  it("counts streaks across a month end and keeps the longest", () => {
    const summary = summarizeActivity(
      [
        day("2026-10-30"),
        day("2026-10-31"),
        day("2026-11-01"),
        day("2026-11-05"),
        day("2026-11-06"),
      ],
      "2026-11-06",
    );
    expect(summary).toMatchObject({
      currentStreak: 2,
      longestStreak: 3,
      activeDays: 5,
      turns: 5,
      since: "2026-10-30",
    });
  });

  it("keeps the streak until a whole day is missed", () => {
    const days = [day("2026-11-05"), day("2026-11-06")];
    expect(summarizeActivity(days, "2026-11-07").currentStreak).toBe(2);
    expect(summarizeActivity(days, "2026-11-08").currentStreak).toBe(0);
  });

  it("ignores days without turns", () => {
    expect(summarizeActivity([day("2026-11-05", 0, 0)], "2026-11-05")).toMatchObject({
      activeDays: 0,
      currentStreak: 0,
      since: null,
    });
  });
});

describe("activity levels", () => {
  it("lets one huge day stand out without flattening the rest", () => {
    const thresholds = activityThresholds([1, 2, 3, 4, 5, 6, 7, 1000]);
    expect(activityLevel(0, thresholds)).toBe(0);
    expect(activityLevel(1, thresholds)).toBe(1);
    expect(activityLevel(4, thresholds)).toBe(2);
    expect(activityLevel(1000, thresholds)).toBe(4);
  });
});
