// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UsageSpendTrajectoryChart } from "./UsageSpendTrajectoryChart";
import type { CostSeriesPoint, CostSummary } from "../model/usageCost";

const COST_POINTS: CostSeriesPoint[] = [
  {
    bucket: "2026-11-01",
    estimatedUsd: 1.2,
    reportedUsd: 0,
    unpricedTokens: 0,
    baselineUsd: 2.5,
    netSavingsUsd: 1.3,
    cumulativeEstimatedUsd: 1.2,
    cumulativeBaselineUsd: 2.5,
    cumulativeNetSavingsUsd: 1.3,
  },
  {
    bucket: "2026-11-02",
    estimatedUsd: 2.0,
    reportedUsd: 0,
    unpricedTokens: 0,
    baselineUsd: 4.0,
    netSavingsUsd: 2.0,
    cumulativeEstimatedUsd: 3.2,
    cumulativeBaselineUsd: 6.5,
    cumulativeNetSavingsUsd: 3.3,
  },
];

const COST_SUMMARY: CostSummary = {
  estimatedTotalUsd: 3.2,
  reportedTotalUsd: 0,
  unpricedTokens: 0,
  baselineTotalUsd: 6.5,
  netSavingsUsd: 3.3,
  savingsMultiplier: 2.03,
} as CostSummary;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("UsageSpendTrajectoryChart", () => {
  it("renders trajectory lines, savings badge, and accessible table", async () => {
    await act(async () =>
      root.render(
        createElement(UsageSpendTrajectoryChart, {
          costPoints: COST_POINTS,
          costSummary: COST_SUMMARY,
          budget: { enabled: true, monthlyBudgetUsd: 10 },
        }),
      ),
    );

    expect(container.textContent).toContain("Spend & Savings Trajectory");
    expect(container.textContent).toContain("Saved $3.30");
    expect(container.textContent).toContain("2.0x ROI");

    const caption = container.querySelector("caption");
    expect(caption?.textContent).toContain("Cumulative spend trajectory vs counterfactual baseline");

    const rows = container.querySelectorAll("tbody tr");
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("2026-11-01");
    expect(rows[0].textContent).toContain("$1.20");
    expect(rows[0].textContent).toContain("$2.50");
    expect(rows[0].textContent).toContain("$1.30");

    // SVG elements: actual line, baseline line, budget line
    const paths = container.querySelectorAll("path");
    expect(paths.length).toBeGreaterThanOrEqual(2);
  });

  it("handles negative ROI when write surcharges exceed read discounts", async () => {
    const negativeSummary: CostSummary = {
      ...COST_SUMMARY,
      estimatedTotalUsd: 5.0,
      baselineTotalUsd: 4.0,
      netSavingsUsd: -1.0,
      savingsMultiplier: 0.8,
    };
    const negativePoints: CostSeriesPoint[] = [
      {
        bucket: "2026-11-01",
        estimatedUsd: 5.0,
        baselineUsd: 3.0,
        netSavingsUsd: -2.0,
        cumulativeEstimatedUsd: 5.0,
        cumulativeBaselineUsd: 3.0,
        cumulativeNetSavingsUsd: -2.0,
        unpricedTokens: 0,
      },
      {
        bucket: "2026-11-02",
        estimatedUsd: 8.0,
        baselineUsd: 5.0,
        netSavingsUsd: -3.0,
        cumulativeEstimatedUsd: 13.0,
        cumulativeBaselineUsd: 8.0,
        cumulativeNetSavingsUsd: -5.0,
        unpricedTokens: 0,
      },
    ];

    await act(async () =>
      root.render(
        createElement(UsageSpendTrajectoryChart, {
          costPoints: negativePoints,
          costSummary: negativeSummary,
        }),
      ),
    );

    expect(container.textContent).toContain("+$1.00 cache write overhead");
    expect(
      container.querySelector("path[fill='url(#surcharge-fill)']"),
    ).not.toBeNull();
  });

  it("inspects points with keyboard navigation", async () => {
    await act(async () =>
      root.render(
        createElement(UsageSpendTrajectoryChart, {
          costPoints: COST_POINTS,
          costSummary: COST_SUMMARY,
        }),
      ),
    );

    const svg = container.querySelector("svg[role='img']")!;
    await act(async () => {
      svg.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    });

    expect(container.querySelector("[data-usage-crosshair]")).not.toBeNull();
    expect(container.querySelector("[data-usage-tooltip]")).not.toBeNull();
  });
});
