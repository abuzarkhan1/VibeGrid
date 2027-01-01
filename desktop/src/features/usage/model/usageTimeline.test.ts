import { describe, expect, it } from "vitest";
import { buildTimeline, niceScale } from "./usageTimeline";

describe("buildTimeline", () => {
  it("fills the days nobody worked", () => {
    const timeline = buildTimeline(["2026-11-04", "2026-11-01"]);
    expect(timeline.unit).toBe("day");
    expect(timeline.buckets.map((bucket) => bucket.key)).toEqual([
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
    ]);
    expect(timeline.indexOf("2026-11-04")).toBe(3);
  });

  it("covers the whole selected range", () => {
    const timeline = buildTimeline(["2026-11-02"], "2026-11-01", "2026-11-03");
    expect(timeline.buckets).toHaveLength(3);
  });

  it("groups long ranges into weeks without losing a day", () => {
    const timeline = buildTimeline(["2025-11-01", "2026-11-01"]);
    expect(timeline.unit).toBe("week");
    expect(timeline.buckets.length).toBeLessThan(60);
    expect(timeline.indexOf("2025-11-01")).toBe(0);
    expect(timeline.indexOf("2026-11-01")).toBe(timeline.buckets.length - 1);
  });

  it("ignores keys that are not days", () => {
    expect(buildTimeline(["unknown"]).buckets).toEqual([]);
    expect(buildTimeline(["2026-11-01", "unknown"]).buckets).toHaveLength(1);
  });
});

describe("niceScale", () => {
  it("rounds up to even steps that contain the peak", () => {
    expect(niceScale(114_000)).toEqual({
      max: 150_000,
      ticks: [0, 50_000, 100_000, 150_000],
    });
    expect(niceScale(0)).toEqual({ max: 1, ticks: [0, 1] });
  });
});
