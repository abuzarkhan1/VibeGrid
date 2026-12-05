// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HeatmapCell } from "../model/usageApi";
import { UsageHeatmap } from "./UsageHeatmap";

let container: HTMLDivElement;
let root: Root;

async function render(node: ReturnType<typeof createElement>) {
  await act(async () => root.render(node));
}

function cell(
  date: string,
  total: number,
  usageNotReported = 0,
  hour: number | null = null,
): HeatmapCell {
  return {
    date,
    hour,
    turns: 2,
    input: total / 2,
    output: total / 2,
    cached: 0,
    total,
    usageNotReported,
    value: total,
  };
}

const DAY_CELLS = [
  cell("2026-10-31", 500, 0),
  cell("2026-11-01", 900, 1),
  cell("2026-11-02", 2_400, 2),
];
const HOUR_CELLS = [cell("2026-11-02", 2_400, 2, 14)];

function stack(mode: "day" | "hour", onModeChange = () => {}) {
  return createElement(UsageHeatmap, {
    dayCells: DAY_CELLS,
    hourCells: HOUR_CELLS,
    fromDate: "2026-10-30",
    toDate: "2026-11-03",
    mode,
    onModeChange,
    loading: false,
  });
}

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

describe("UsageHeatmap", () => {
  it("fixes the metric to total tokens and toggles only day or hour", async () => {
    await render(stack("day"));

    expect(
      container.querySelector('[aria-label="Heatmap metric"]'),
    ).toBeNull();
    const buckets = container.querySelector<HTMLElement>(
      '[aria-label="Heatmap bucket"]',
    )!;
    expect(buckets).not.toBeNull();
    const labels = [...buckets.querySelectorAll("button")].map(
      (button) => button.textContent,
    );
    expect(labels).toEqual(["Day", "Hour"]);
    expect(container.querySelector('caption')?.textContent).toBe(
      "Total tokens by day from 2026-10-30 to 2026-11-03",
    );
  });

  it("labels month changes below the contribution grid", async () => {
    await render(stack("day"));

    const months = [
      ...container.querySelectorAll<HTMLElement>("[data-heatmap-month]"),
    ].map((label) => label.dataset.heatmapMonth);
    expect(months).toEqual(["Oct", "Nov"]);

    const grid = container.querySelector('[data-heatmap-grid]')!;
    const monthRow = container.querySelector('[data-heatmap-months]')!;
    expect(grid).not.toBeNull();
    expect(monthRow).not.toBeNull();
    expect(grid.compareDocumentPosition(monthRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows exact values in the screen reader table and a turns note", async () => {
    await render(stack("day"));

    const values = [...container.querySelectorAll("span.sr-only table tbody td")].map(
      (cellElement) => cellElement.textContent,
    );
    expect(values).toContain("2026-11-02");
    expect(values).toContain("2,400");
    expect(container.textContent).toContain("3 turns without tokens");
    expect(container.textContent).toContain("Less");
    expect(container.textContent).toContain("More");
  });

  it("keeps the weekday-by-hour table in hour mode", async () => {
    await render(stack("hour"));

    expect(container.querySelector("caption")?.textContent).toBe(
      "Total tokens by weekday and hour",
    );
    const grid = container.querySelector<HTMLElement>(
      '[aria-label="Total tokens by weekday and hour"]',
    )!;
    expect(grid).not.toBeNull();
    const rows = [...container.querySelectorAll("span.sr-only table tbody tr")];
    expect(rows).toHaveLength(7);
    expect(rows[0].querySelector("th")?.textContent).toBe("Mon");
    expect(rows[0].querySelectorAll("td")).toHaveLength(24);
    expect(rows[0].querySelectorAll("td")[14].textContent).toBe("2,400");
  });
});
