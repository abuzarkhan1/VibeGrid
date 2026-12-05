// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UsageAreaChart } from "./UsageAreaChart";
import type { BreakdownRow, UsageTotals } from "../model/usageApi";
import type { CostSeriesPoint } from "../model/usageCost";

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

const ROWS: BreakdownRow[] = [
  {
    key: "2026-11-01",
    totals: totals({
      turns: 2,
      input: 1_000,
      output: 500,
      cacheRead: 2_000,
      cacheWrite: 100,
      total: 3_600,
    }),
  },
  {
    key: "2026-11-02",
    totals: totals({
      turns: 3,
      input: 2_000,
      output: 800,
      cacheRead: 4_000,
      cacheWrite: 200,
      total: 7_000,
    }),
  },
];

const COST_POINTS: CostSeriesPoint[] = [
  { bucket: "2026-11-01", estimatedUsd: 0.12, reportedUsd: 0.02, unpricedTokens: 0 },
  { bucket: "2026-11-02", estimatedUsd: 0.24, reportedUsd: 0, unpricedTokens: 500 },
];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
    true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function renderChart(
  unit: "tokens" | "cost" = "tokens",
  onUnitChange: (unit: "tokens" | "cost") => void = () => {},
) {
  await act(async () =>
    root.render(
      createElement(UsageAreaChart, {
        seriesRows: ROWS,
        costPoints: COST_POINTS,
        granularity: "day",
        unit,
        onUnitChange,
      }),
    ),
  );
}

describe("usage area chart", () => {
  it("stacks the four token series and lists every bucket for AT", async () => {
    await renderChart();
    expect(container.querySelector("caption")?.textContent).toBe(
      "Token usage per day",
    );
    const cells = Array.from(
      container.querySelectorAll("tbody tr:first-child td"),
    ).map((cell) => cell.textContent);
    expect(cells).toEqual([
      "2026-11-01",
      "1,000",
      "500",
      "2,000",
      "100",
      "3,600",
      "2",
    ]);
    // Four stacked bands plus the top edge line.
    expect(container.querySelectorAll("path").length).toBeGreaterThanOrEqual(5);
  });

  it("switches to cost mode without a refetch and stays honest about unpriced tokens", async () => {
    await renderChart("cost");
    expect(container.querySelector("caption")?.textContent).toBe(
      "Estimated cost per day",
    );
    const rows = Array.from(
      container.querySelectorAll("tbody tr:first-child td"),
    ).map((cell) => cell.textContent);
    expect(rows).toEqual(["2026-11-01", "$0.12", "$0.02", "0"]);
    expect(container.textContent).toContain("unpriced tokens");
  });

  it("inspects buckets with the keyboard and announces the bucket", async () => {
    await renderChart();
    const svg = container.querySelector("svg[role='img']")!;
    await act(async () => {
      svg.dispatchEvent(
        new KeyboardEvent("keydown", { key: "End", bubbles: true }),
      );
    });
    expect(container.querySelector("[data-usage-crosshair]")).not.toBeNull();
    expect(container.querySelector("[data-usage-tooltip]")).not.toBeNull();
    const live = container.querySelector("[aria-live='polite']");
    expect(live?.textContent).toContain("2026-11-02");
    expect(live?.textContent).toContain("7,000");
  });

  it("clears inspection on Escape", async () => {
    await renderChart();
    const svg = container.querySelector("svg[role='img']")!;
    await act(async () => {
      svg.dispatchEvent(
        new KeyboardEvent("keydown", { key: "End", bubbles: true }),
      );
    });
    await act(async () => {
      svg.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(container.querySelector("[data-usage-crosshair]")).toBeNull();
  });
});
