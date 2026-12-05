import { describe, expect, it } from "vitest";
import type { HeatmapCell, UsageTotals } from "./usageApi";
import {
  addDays,
  buildDayHeatmap,
  buildHourHeatmap,
  cacheHitPercent,
  emptyTotals,
  formatExactTokens,
  formatTokenCount,
  heatmapCellValue,
  heatmapLevel,
  localDateKey,
  metricValue,
  rangeWindow,
  sumTotals,
} from "./usageAnalytics";

describe("day heatmap", () => {
  it("aligns columns to Monday and fills empty days", () => {
    // 2026-11-03 is a Tuesday.
    const grid = buildDayHeatmap(
      [dayCell("2026-11-03", 2), dayCell("2026-11-05", 1)],
      "2026-11-02",
      "2026-11-08",
    );

    expect(grid).toHaveLength(1);
    expect(grid[0].map((day) => day?.date)).toEqual([
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
      "2026-11-05",
      "2026-11-06",
      "2026-11-07",
      "2026-11-08",
    ]);
    expect(grid[0][1]?.value).toBe(2);
    expect(grid[0][2]).toMatchObject({ value: 0 });
    expect(grid[0][3]?.value).toBe(1);
  });

  it("leaves days outside the requested window null", () => {
    const grid = buildDayHeatmap([], "2026-11-03", "2026-11-05");
    // Monday 2026-11-02 and Sunday 2026-11-08 pad the columns but are outside.
    expect(grid[0][0]).toBeNull();
    expect(grid[0][1]).toMatchObject({ date: "2026-11-03", value: 0 });
    expect(grid[0][6]).toBeNull();
  });

  it("keeps the cell payload for tooltips", () => {
    const cell = dayCell("2026-11-03", 4);
    cell.turns = 4;
    cell.usageNotReported = 1;
    const grid = buildDayHeatmap([cell], "2026-11-03", "2026-11-03");
    expect(grid[0][1]).toMatchObject({
      date: "2026-11-03",
      value: 4,
      cell: { turns: 4, usageNotReported: 1 },
    });
  });
});

describe("hour heatmap", () => {
  it("aggregates hourly cells by weekday and hour", () => {
    const grid = buildHourHeatmap([
      hourCell("2026-11-03", 9, 3),
      hourCell("2026-11-10", 9, 4),
      hourCell("2026-11-04", 14, 1),
    ]);
    // Tuesday is row 1 (Monday 0), 9:00 column.
    expect(grid[1][9]).toBe(7);
    expect(grid[2][14]).toBe(1);
    expect(grid[0][9]).toBe(0);
    expect(grid.flat().reduce((sum, value) => sum + value, 0)).toBe(8);
  });

  it("ignores cells without an hour bucket", () => {
    const grid = buildHourHeatmap([{ ...dayCell("2026-11-03", 9), hour: null }]);
    expect(grid.flat().every((value) => value === 0)).toBe(true);
  });
});

describe("date helpers", () => {
  it("adds days across a month boundary", () => {
    expect(addDays("2026-10-31", 1)).toBe("2026-11-01");
    expect(addDays("2026-11-01", -1)).toBe("2026-10-31");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("formats local dates without UTC drift", () => {
    expect(localDateKey(new Date(2026, 10, 3, 23, 30))).toBe("2026-11-03");
    expect(localDateKey(new Date(2026, 10, 3, 0, 15))).toBe("2026-11-03");
  });

  it("maps a range preset to inclusive local days", () => {
    const now = new Date(2026, 10, 3, 15, 0);
    const window = rangeWindow("7d", now);
    expect(window.days).toBe(7);
    expect(window.toDate).toBe("2026-11-03");
    expect(window.fromDate).toBe("2026-10-28");
    expect(now.getTime()).toBeGreaterThan(window.from);
    expect(window.to).toBeGreaterThan(now.getTime());
    expect(rangeWindow("all", now)).toMatchObject({
      from: null,
      to: null,
      days: 365,
    });
  });

  it("handles 24h, mtd, and custom range with inverted bounds", () => {
    const now = new Date(2026, 10, 3, 15, 0);
    const w24 = rangeWindow("24h", now);
    expect(w24.days).toBe(1);
    expect(w24.to).toBe(now.getTime());
    expect(w24.from).toBe(now.getTime() - 24 * 3600 * 1000);

    const wMtd = rangeWindow("mtd", now);
    expect(wMtd.fromDate).toBe("2026-11-01");
    expect(wMtd.days).toBe(3);

    // Custom with inverted bounds
    const from = new Date(2026, 10, 1).getTime();
    const to = new Date(2026, 10, 5).getTime();
    const wCustomInverted = rangeWindow("custom", now, to, from);
    expect(wCustomInverted.from).toBe(from);
    expect(wCustomInverted.to).toBe(to);
    expect(wCustomInverted.fromDate).toBe("2026-11-01");
    expect(wCustomInverted.toDate).toBe("2026-11-05");
    expect(wCustomInverted.days).toBe(4);

    // Custom fallback when bounds omitted
    const wCustomFallback = rangeWindow("custom", now, null, null);
    expect(wCustomFallback.days).toBe(7);
    expect(Number.isNaN(wCustomFallback.from)).toBe(false);
  });
});

describe("heatmap metric", () => {
  it("reads every metric from one fetched cell", () => {
    const cell: HeatmapCell = {
      ...hourCell("2026-11-03", null, 0),
      turns: 4,
      input: 10,
      output: 20,
      cached: 5,
      total: 35,
    };
    expect(heatmapCellValue(cell, "turns")).toBe(4);
    expect(heatmapCellValue(cell, "input")).toBe(10);
    expect(heatmapCellValue(cell, "output")).toBe(20);
    expect(heatmapCellValue(cell, "cached")).toBe(5);
    expect(heatmapCellValue(cell, "total")).toBe(35);
  });
});

describe("totals and formatting", () => {
  it("formats token counts compactly", () => {
    expect(formatTokenCount(0)).toBe("0");
    expect(formatTokenCount(999)).toBe("999");
    expect(formatTokenCount(1_000)).toBe("1K");
    expect(formatTokenCount(1_250)).toBe("1.3K");
    expect(formatTokenCount(28_578)).toBe("28.6K");
    expect(formatTokenCount(2_400_000)).toBe("2.4M");
    expect(formatTokenCount(1_200_000_000)).toBe("1.2B");
    expect(formatExactTokens(28_578)).toBe(
      (28_578).toLocaleString("en-US"),
    );
  });

  it("computes cache hit rate from cache reads and uncached input", () => {
    const totals = { ...emptyTotals(), input: 75, cacheRead: 25 };
    expect(cacheHitPercent(totals)).toBe(25);
    expect(cacheHitPercent(emptyTotals())).toBeNull();
  });

  it("sums totals without losing unreported turns", () => {
    const left: UsageTotals = {
      ...emptyTotals(),
      turns: 2,
      input: 10,
      output: 5,
      total: 15,
      usageNotReported: 1,
    };
    const right: UsageTotals = {
      ...emptyTotals(),
      turns: 3,
      input: 1,
      output: 2,
      total: 3,
    };
    expect(sumTotals([left, right])).toMatchObject({
      turns: 5,
      input: 11,
      output: 7,
      total: 18,
      usageNotReported: 1,
    });
  });

  it("reads the selected heatmap metric", () => {
    const totals: UsageTotals = {
      ...emptyTotals(),
      turns: 4,
      input: 10,
      output: 20,
      cacheRead: 3,
      cacheWrite: 2,
      total: 35,
      usageNotReported: 1,
    };
    expect(metricValue(totals, "turns")).toBe(4);
    expect(metricValue(totals, "input")).toBe(10);
    expect(metricValue(totals, "output")).toBe(20);
    expect(metricValue(totals, "cached")).toBe(5);
    expect(metricValue(totals, "total")).toBe(35);
  });

  it("buckets values into four visible levels", () => {
    expect(heatmapLevel(0, 100)).toBe(0);
    expect(heatmapLevel(1, 100)).toBe(1);
    expect(heatmapLevel(25, 100)).toBe(1);
    expect(heatmapLevel(26, 100)).toBe(2);
    expect(heatmapLevel(51, 100)).toBe(3);
    expect(heatmapLevel(100, 100)).toBe(4);
    expect(heatmapLevel(1, 0)).toBe(0);
  });
});

function dayCell(date: string, value: number): HeatmapCell {
  return hourCell(date, null, value);
}

function hourCell(
  date: string,
  hour: number | null,
  value: number,
): HeatmapCell {
  return {
    date,
    hour,
    turns: value,
    input: 0,
    output: 0,
    cached: 0,
    total: 0,
    usageNotReported: 0,
    value,
  };
}
