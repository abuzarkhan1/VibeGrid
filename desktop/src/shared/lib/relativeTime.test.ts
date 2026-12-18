import { describe, expect, it } from "vitest";
import { formatRelativeAgo, formatRelativeCompact } from "./relativeTime";

const NOW = 1_700_000_000_000;
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("formatRelativeAgo", () => {
  it("returns nothing for a missing timestamp", () => {
    expect(formatRelativeAgo(0, NOW)).toBe("");
    expect(formatRelativeAgo(Number.NaN, NOW)).toBe("");
    expect(formatRelativeAgo(-5, NOW)).toBe("");
  });

  it("collapses the last minute into now", () => {
    expect(formatRelativeAgo(NOW - 30 * SECOND, NOW)).toBe("now");
  });

  it("counts minutes under an hour", () => {
    expect(formatRelativeAgo(NOW - 5 * MINUTE, NOW)).toBe("5m");
    expect(formatRelativeAgo(NOW - 59 * MINUTE, NOW)).toBe("59m");
  });

  it("counts hours and keeps the leftover minutes", () => {
    expect(formatRelativeAgo(NOW - 3 * HOUR, NOW)).toBe("3h");
    expect(formatRelativeAgo(NOW - 3 * HOUR - 15 * MINUTE, NOW)).toBe("3h 15m");
  });

  it("counts days up to a week", () => {
    expect(formatRelativeAgo(NOW - 2 * DAY, NOW)).toBe("2d");
    expect(formatRelativeAgo(NOW - 6 * DAY, NOW)).toBe("6d");
  });

  it("falls back to a calendar date past a week", () => {
    const value = NOW - 10 * DAY;
    const expected = new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
    }).format(new Date(value));
    expect(formatRelativeAgo(value, NOW)).toBe(expected);
  });
});

describe("formatRelativeCompact", () => {
  it("returns nothing for missing timestamps", () => {
    expect(formatRelativeCompact(0, NOW)).toBe("");
    expect(formatRelativeCompact(Number.NaN, NOW)).toBe("");
    expect(formatRelativeCompact(-5, NOW)).toBe("");
  });

  it("collapses the last minute into now", () => {
    expect(formatRelativeCompact(NOW - 30 * SECOND, NOW)).toBe("now");
  });

  it("uses single units for minutes, hours and days", () => {
    expect(formatRelativeCompact(NOW - 5 * MINUTE, NOW)).toBe("5m");
    expect(formatRelativeCompact(NOW - 3 * HOUR - 15 * MINUTE, NOW)).toBe("3h");
    expect(formatRelativeCompact(NOW - 2 * DAY, NOW)).toBe("2d");
  });

  it("counts weeks, months and years", () => {
    expect(formatRelativeCompact(NOW - 10 * DAY, NOW)).toBe("1w");
    expect(formatRelativeCompact(NOW - 20 * DAY, NOW)).toBe("2w");
    expect(formatRelativeCompact(NOW - 75 * DAY, NOW)).toBe("2mo");
    expect(formatRelativeCompact(NOW - 400 * DAY, NOW)).toBe("1y");
  });
});
