// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyTotals } from "../model/usageAnalytics";
import { summarizeCosts } from "../model/usageCost";
import { UsageKpiStrip } from "./UsageKpiStrip";

let container: HTMLDivElement;
let root: Root;
const totals = { ...emptyTotals(), turns: 8, input: 200, output: 100, cacheRead: 100, total: 400, usageNotReported: 2 };
const props = {
  totals,
  seriesRows: [
    { key: "2026-11-01", totals: { ...totals, total: 150 } },
    { key: "2026-11-02", totals: { ...totals, total: 250 } },
  ],
  range: "30d" as const,
  costSummary: summarizeCosts([]),
  costPoints: [],
  previous: { totals: null, cost: null, durationMs: null, loading: false },
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("UsageKpiStrip", () => {
  it("derives peak day and active days from measured daily buckets without synthetic metrics", async () => {
    await act(async () => root.render(createElement(UsageKpiStrip, props)));
    const summary = container.querySelector('[aria-label="Usage summary"]')!;
    expect(summary.textContent).toContain("Peak day");
    expect(summary.textContent).toContain("250");
    expect(summary.textContent).toContain("Active days");
    expect(summary.textContent).toContain("33.3%");
    expect(summary.textContent).not.toMatch(/success rate|Context growth|p95|ROI/);
  });

  it("shows unknown tokens when every recorded turn omitted counters", async () => {
    await act(async () => root.render(createElement(UsageKpiStrip, {
      ...props,
      totals: { ...emptyTotals(), turns: 3, usageNotReported: 3 },
      seriesRows: [{ key: "2026-11-01", totals: { ...emptyTotals(), turns: 3, usageNotReported: 3 } }],
    })));
    const tile = container.querySelector('[data-usage-stat="Total tokens"]')!;
    expect(tile).not.toBeNull();
    expect(tile.textContent).toContain("—");
    expect(container.querySelector('[data-usage-stat="Total turns"]')?.textContent).toContain("3");
  });

  it("keeps cold-load values as skeletons", async () => {
    await act(async () => root.render(createElement(UsageKpiStrip, { ...props, loading: true })));
    expect(container.querySelectorAll('[aria-busy="true"]').length).toBe(5);
    expect(container.textContent).not.toContain("400");
  });
});
