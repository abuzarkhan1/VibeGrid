// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UsageLatencyChart } from "./UsageLatencyChart";
import type { BreakdownRow, TurnUsageRow } from "../model/usageApi";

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

async function render(seriesRows: BreakdownRow[], turnRows: TurnUsageRow[] = []) {
  await act(async () =>
    root.render(createElement(UsageLatencyChart, { seriesRows, turnRows })),
  );
}

const cells = (row: number) =>
  Array.from(container.querySelectorAll(`tbody tr:nth-child(${row}) td`)).map(
    (cell) => cell.textContent,
  );

describe("UsageLatencyChart", () => {
  it("shows measured averages and output speed, never estimated percentiles", async () => {
    await render(ROWS);
    expect(container.textContent).toContain("Turn speed");
    expect(cells(1)).toEqual(["2026-11-01", "2.50s", "40.0 tok/s", "5"]);
    expect(cells(2)).toEqual(["2026-11-02", "2.25s", "44.4 tok/s", "8"]);
    expect(container.textContent).not.toMatch(/TTFT|p95|Median turn/);
  });

  it("averages only the turns that recorded a time", async () => {
    await render([{ ...ROWS[0], timedTurns: 2, timedOutput: 250 }]);
    expect(cells(1)).toEqual(["2026-11-01", "6.25s", "20.0 tok/s", "2"]);
  });

  it("takes the median and slow tail from real turns", async () => {
    const turns = [1_000, 2_000, 9_000, null].map(
      (durationMs) => ({ durationMs }) as TurnUsageRow,
    );
    await render(ROWS, turns);
    const stats = Array.from(container.querySelectorAll("dd")).map(
      (cell) => cell.textContent,
    );
    expect(stats).toEqual(["2.00s", "8.30s"]);
  });

  it("inspects days with the keyboard", async () => {
    await render(ROWS);
    await act(async () => {
      container
        .querySelector("svg[role='img']")!
        .dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    });
    expect(container.querySelector("[data-usage-crosshair]")).not.toBeNull();
    expect(container.querySelector("[data-usage-tooltip]")?.textContent).toContain(
      "44.4 tok/s",
    );
  });

  it("says so when no turn times were recorded", async () => {
    await render([{ ...ROWS[0], durationMs: 0 }]);
    expect(container.textContent).toContain("No turn times recorded in this range.");
    expect(container.querySelector("svg[role='img']")).toBeNull();
  });
});
