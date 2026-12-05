// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UsageLatencyChart } from "./UsageLatencyChart";
import type { BreakdownRow, ModelRow } from "../model/usageApi";

const ROWS: BreakdownRow[] = [
  {
    key: "2026-11-01",
    totals: {
      turns: 5,
      input: 1000,
      output: 500,
      cacheRead: 200,
      cacheWrite: 50,
      total: 1750,
      usageNotReported: 0,
      reportedCost: 0,
    },
    durationMs: 12500,
  },
  {
    key: "2026-11-02",
    totals: {
      turns: 8,
      input: 2000,
      output: 800,
      cacheRead: 500,
      cacheWrite: 100,
      total: 3400,
      usageNotReported: 0,
      reportedCost: 0,
    },
    durationMs: 18000,
  },
];

const MODELS: ModelRow[] = [
  {
    provider: "anthropic",
    modelId: "claude-3-7-sonnet",
    totals: ROWS[0].totals,
    avgTokensPerSecond: 68.4,
    lastUsed: Date.now(),
  },
];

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

describe("UsageLatencyChart", () => {
  it("renders dual-axis latency lines, TPS bars, and screen reader table", async () => {
    await act(async () =>
      root.render(
        createElement(UsageLatencyChart, {
          seriesRows: ROWS,
          modelRows: MODELS,
        }),
      ),
    );

    expect(container.textContent).toContain("Latency & Responsiveness");
    expect(container.textContent).toContain("p95");
    expect(container.textContent).toContain("p50");
    expect(container.textContent).toContain("TTFT");
    expect(container.textContent).toContain("TPS");

    const caption = container.querySelector("caption");
    expect(caption?.textContent).toContain("Turn latency and speed percentiles by bucket");

    const rows = container.querySelectorAll("tbody tr");
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("2026-11-01");

    // Dual-axis SVG elements
    const svg = container.querySelector("svg[role='img']");
    expect(svg).not.toBeNull();
  });

  it("supports keyboard navigation and cross-filtering click selection", async () => {
    const onSelectBucket = vi.fn();

    await act(async () =>
      root.render(
        createElement(UsageLatencyChart, {
          seriesRows: ROWS,
          modelRows: MODELS,
          onSelectBucket,
        }),
      ),
    );

    const svg = container.querySelector("svg[role='img']")!;
    await act(async () => {
      svg.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });

    expect(container.querySelector("[data-usage-crosshair]")).not.toBeNull();
    expect(container.querySelector("[data-usage-tooltip]")).not.toBeNull();

    await act(async () => {
      svg.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onSelectBucket).toHaveBeenCalled();
  });

  it("handles rows with zero turns or missing duration honestly without synthetic fallbacks", async () => {
    const emptyRows: BreakdownRow[] = [
      {
        key: "2026-11-01",
        totals: {
          turns: 0,
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          total: 0,
          usageNotReported: 0,
          reportedCost: 0,
        },
        durationMs: 0,
      },
    ];

    await act(async () =>
      root.render(
        createElement(UsageLatencyChart, {
          seriesRows: emptyRows,
          modelRows: [],
        }),
      ),
    );

    const cells = container.querySelectorAll("tbody tr td");
    expect(cells[1].textContent).toBe("—");
    expect(cells[2].textContent).toBe("—");
  });
});
