// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HeatmapCell, ModelSeriesRow } from "../model/usageApi";
import { providerColors } from "../model/usageComparison";
import { UsageModelTrend } from "./UsageModelTrend";
import { UsagePeakHours } from "./UsagePeakHours";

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

const render = (element: ReactElement) => act(async () => root.render(element));

const modelRow = (modelId: string, total: number) =>
  ({ bucket: "2026-11-01", provider: "claude", modelId, totals: { total } }) as ModelSeriesRow;

describe("UsageModelTrend", () => {
  it("names the five largest models and folds the rest into one series", async () => {
    await render(
      createElement(UsageModelTrend, {
        rows: [10, 70, 60, 50, 40, 30, 20].map((total) => modelRow(`m${total}`, total)),
      }),
    );
    const heads = Array.from(container.querySelectorAll("th")).map((th) => th.textContent);
    expect(heads).toEqual(["Bucket", "m70", "m60", "m50", "m40", "m30", "Other models"]);
    expect(container.querySelector("tbody td:last-child")?.textContent).toBe("30");
  });

  it("shows an empty note without usage", async () => {
    await render(createElement(UsageModelTrend, { rows: [] }));
    expect(container.textContent).toContain("No model usage in this range.");
  });
});

describe("UsagePeakHours", () => {
  it("adds up each hour across days", async () => {
    const cell = (hour: number, total: number) => ({ hour, total }) as HeatmapCell;
    await render(
      createElement(UsagePeakHours, { cells: [cell(9, 10), cell(9, 15), cell(14, 20)] }),
    );
    const values = Array.from(container.querySelectorAll("tbody td")).map((td) => td.textContent);
    expect(values).toHaveLength(24);
    expect(values[9]).toBe("25");
    expect(values[14]).toBe("20");
  });
});

describe("providerColors", () => {
  it("gives a provider one color whatever order the rows arrive in", () => {
    const rows = [
      { provider: "codex", tokens: 5 },
      { provider: "claude", tokens: 9 },
    ];
    const color = providerColors(rows);
    expect(color("claude")).toBe("var(--usage-1)");
    expect(providerColors([...rows].reverse())("codex")).toBe(color("codex"));
    expect(color("unseen")).toBe("var(--usage-other)");
  });
});
