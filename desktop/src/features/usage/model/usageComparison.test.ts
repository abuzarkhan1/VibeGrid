import { describe, expect, it } from "vitest";
import {
  deltaPercent,
  previousRangeWindow,
  providerShare,
  sparklineSeries,
} from "./usageComparison";
import type { BreakdownRow, UsageTotals } from "./usageApi";

function totals(partial: Partial<UsageTotals>): UsageTotals {
  return {
    turns: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    total: 0,
    usageNotReported: 0,
    reportedCost: 0,
    ...partial,
  };
}

function row(provider: string, total: number): BreakdownRow {
  return { key: provider, provider, totals: totals({ total }) };
}

function dayRow(key: string, total: number, turns = 1): BreakdownRow {
  return { key, totals: totals({ total, turns }) };
}

describe("previousRangeWindow", () => {
  it("mirrors the current window immediately before it", () => {
    const anchor = new Date(2026, 10, 4, 15);
    const previous = previousRangeWindow("30d", anchor)!;
    expect(previous).not.toBeNull();
    expect(previous.fromDate).toBe("2026-09-06");
    expect(previous.toDate).toBe("2026-10-05");
    expect(previous.days).toBe(30);
    expect(previous.from).toBe(new Date(2026, 8, 6).getTime());
    expect(previous.to).toBe(new Date(2026, 9, 6).getTime());
  });

  it("keeps the same length for 7 and 90 day ranges", () => {
    const anchor = new Date(2026, 10, 4, 15);
    expect(previousRangeWindow("7d", anchor)?.days).toBe(7);
    expect(previousRangeWindow("90d", anchor)?.days).toBe(90);
  });

  it("returns null for all time, so deltas render an em dash", () => {
    expect(previousRangeWindow("all", new Date(2026, 10, 4))).toBeNull();
  });

  it("handles 24h range properly", () => {
    const anchor = new Date(2026, 10, 4, 15);
    const prev = previousRangeWindow("24h", anchor)!;
    expect(prev).not.toBeNull();
    expect(prev.days).toBe(1);
    expect(prev.to).toBe(anchor.getTime() - 24 * 3600 * 1000);
    expect(prev.from).toBe(anchor.getTime() - 48 * 3600 * 1000);
  });

  it("handles custom date range and normalizes inverted bounds", () => {
    const from = new Date(2026, 10, 1).getTime();
    const to = new Date(2026, 10, 4).getTime();
    const anchor = new Date(2026, 10, 4);
    const prev = previousRangeWindow("custom", anchor, from, to)!;
    expect(prev).not.toBeNull();
    expect(prev.to).toBe(from);
    expect(prev.from).toBe(from - (to - from));

    // Inverted bounds (from > to)
    const prevInverted = previousRangeWindow("custom", anchor, to, from)!;
    expect(prevInverted.to).toBe(from);
    expect(prevInverted.from).toBe(from - (to - from));

    // Missing custom bounds
    expect(previousRangeWindow("custom", anchor, null, null)).toBeNull();
  });
});

describe("deltaPercent", () => {
  it("returns a signed percent change", () => {
    expect(deltaPercent(120, 100)).toBe(20);
    expect(deltaPercent(80, 100)).toBe(-20);
    expect(deltaPercent(1_204, 1_000)).toBe(20.4);
  });

  it("returns null when there is no honest baseline", () => {
    expect(deltaPercent(10, 0)).toBeNull();
    expect(deltaPercent(10, null)).toBeNull();
    expect(deltaPercent(10, undefined)).toBeNull();
    expect(deltaPercent(10, Number.NaN)).toBeNull();
  });
});

describe("providerShare", () => {
  it("keeps the top four providers and buckets the rest into Other", () => {
    const share = providerShare([
      row("claude", 500),
      row("codex", 300),
      row("opencode", 100),
      row("pi", 60),
      row("hermes", 30),
      row("fx", 10),
    ]);
    expect(share.map((entry) => entry.provider)).toEqual([
      "claude",
      "codex",
      "opencode",
      "pi",
      "other",
    ]);
    expect(share.map((entry) => entry.tokens)).toEqual([500, 300, 100, 60, 40]);
    expect(share.reduce((sum, entry) => sum + entry.fraction, 0)).toBeCloseTo(1);
    expect(share.at(-1)?.label).toBe("Other");
  });

  it("drops zero-token rows and sorts by tokens", () => {
    const share = providerShare([row("codex", 0), row("claude", 10)]);
    expect(share).toHaveLength(1);
    expect(share[0]).toMatchObject({ provider: "claude", tokens: 10, fraction: 1 });
  });

  it("returns an empty list when there are no tokens", () => {
    expect(providerShare([])).toEqual([]);
    expect(providerShare([row("claude", 0)])).toEqual([]);
  });
});

describe("sparklineSeries", () => {
  it("downsamples long series to at most 30 points without losing totals", () => {
    const rows = Array.from({ length: 95 }, (_, index) =>
      dayRow(`2026-09-${String((index % 28) + 1).padStart(2, "0")}-${index}`, 10 + index),
    );
    const points = sparklineSeries(rows, "total");
    expect(points.length).toBeLessThanOrEqual(30);
    expect(points.reduce<number>((sum, value) => sum + (value ?? 0), 0)).toBe(
      rows.reduce((sum, entry) => sum + entry.totals.total, 0),
    );
  });

  it("keeps order by day key", () => {
    const points = sparklineSeries(
      [dayRow("2026-11-02", 3), dayRow("2026-11-01", 1)],
      "total",
    );
    expect(points).toEqual([1, 3]);
  });

  it("computes turns and cache hit metrics per bucket", () => {
    const rows = [
      dayRow("2026-11-01", 100, 2),
      {
        key: "2026-11-02",
        totals: totals({ total: 50, turns: 3, input: 25, cacheRead: 25 }),
      },
    ];
    expect(sparklineSeries(rows, "turns")).toEqual([2, 3]);
    expect(sparklineSeries(rows, "cacheHit")).toEqual([null, 50]);
  });
});
