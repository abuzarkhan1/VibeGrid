// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ModelRow, TopRow, UsageTotals } from "../model/usageApi";
import { ModelUsageTable, TopProjectsCard } from "./UsageTables";

let container: HTMLDivElement;
let root: Root;

async function render(node: ReturnType<typeof createElement>) {
  await act(async () => root.render(node));
}

const TOTALS: UsageTotals = {
  turns: 4,
  input: 1_200,
  output: 340,
  cacheRead: 800,
  cacheWrite: 60,
  total: 2_400,
  usageNotReported: 2,
  reportedCost: 0.5,
};

const ROW: ModelRow = {
  provider: "claude",
  modelId: "claude-sonnet-4-5",
  totals: TOTALS,
  avgTokensPerSecond: 42.5,
  lastUsed: Date.UTC(2026, 10, 1),
};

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

describe("ModelUsageTable", () => {
  it("renders the model columns without a provider column", async () => {
    await render(createElement(ModelUsageTable, { rows: [ROW] }));

    const headers = [
      ...container.querySelectorAll("thead th"),
    ].map((cell) => cell.textContent);
    expect(headers).toEqual([
      "Model",
      "Turns",
      "In",
      "Out",
      "Cache hit",
      "tok/s",
      "Est. cost",
      "Reported",
      "Last used",
    ]);
    expect(container.querySelector("table")?.className).toContain(
      "min-w-[44rem]",
    );
    expect(container.textContent).toContain("claude-sonnet-4-5");
    expect(container.textContent).toContain("40%");
    expect(container.textContent).toContain("42.5");
    expect(container.textContent).toContain("$0.50");
    // The provider icon conveys the provider once the column is gone.
    expect(container.querySelector("img, svg")).not.toBeNull();
    const reported = [...container.querySelectorAll("td")].find(
      (cell) => cell.textContent === "$0.50",
    );
    expect(reported?.getAttribute("title")).toContain(
      "Reported by the provider",
    );
  });

  it("renders an em dash with an explanation for unreported cells", async () => {
    await render(
      createElement(ModelUsageTable, {
        rows: [
          {
            ...ROW,
            totals: { ...TOTALS, cacheRead: 0 },
            avgTokensPerSecond: 0,
            lastUsed: 0,
          },
        ],
      }),
    );

    const dashes = [
      ...container.querySelectorAll("td"),
    ].filter((cell) => cell.textContent === "—");
    expect(dashes.length).toBeGreaterThanOrEqual(3);
    expect(
      dashes.some((cell) => cell.getAttribute("title") === "Not reported"),
    ).toBe(true);
    expect(
      dashes.some(
        (cell) =>
          cell.getAttribute("title") === "No published list price for this model",
      ),
    ).toBe(true);
  });

  it("shows a busy note while loading and an empty note without rows", async () => {
    await render(createElement(ModelUsageTable, { rows: [], loading: true }));
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    await render(createElement(ModelUsageTable, { rows: [] }));
    expect(container.textContent).toContain("No model usage in this range.");
  });
});

describe("UsageTables rate tooltip", () => {
  it("shows the cache rates behind an estimated cost", async () => {
    await render(
      createElement(ModelUsageTable, {
        rows: [
          {
            ...ROW,
            modelId: "claude-sonnet-4-6",
          },
        ],
      }),
    );
    const cost = [...container.querySelectorAll("td")].find((cell) =>
      cell.getAttribute("title")?.includes("list price verified"),
    );
    expect(cost?.getAttribute("title")).toContain("cache read $0.3");
    expect(cost?.getAttribute("title")).toContain("cache write $3.75");
    expect(cost?.getAttribute("title")).toContain("/M tokens");
  });
});

describe("TopProjectsCard", () => {
  const rows: TopRow[] = [
    { key: "/repo/vibegrid", totals: TOTALS },
    { key: "/repo/other", totals: { ...TOTALS, total: 1_200 } },
  ];

  it("ranks projects by tokens with a proportion bar", async () => {
    await render(createElement(TopProjectsCard, { rows }));

    expect(container.querySelector("h2")?.textContent).toBe("Top projects");
    expect(container.textContent).toContain("vibegrid");
    expect(container.textContent).toContain("other");
    expect(container.textContent).toContain("2.4K");
    const fills = container.querySelectorAll<HTMLElement>(
      "[data-project-bar-fill]",
    );
    expect(fills).toHaveLength(2);
    expect(fills[0].style.width).toBe("100%");
    expect(fills[1].style.width).toBe("50%");
  });

  it("shows a busy note while loading and an empty note without rows", async () => {
    await render(createElement(TopProjectsCard, { rows: [], loading: true }));
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    await render(createElement(TopProjectsCard, { rows: [] }));
    expect(container.textContent).toContain("No project usage in this range.");
  });
});
