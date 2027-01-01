// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COST_DISCLAIMER } from "../model/modelPricing";
import { summarizeCosts } from "../model/usageCost";
import type { ModelRow } from "../model/usageApi";
import { CostCoverageBadge, TopModelsCard } from "./UsageCostSection";

let container: HTMLDivElement;
let root: Root;

async function render(node: ReturnType<typeof createElement>) {
  await act(async () => root.render(node));
}

function modelRow(
  provider: string,
  modelId: string,
  input: number,
  output: number,
  reportedCost = 0,
): ModelRow {
  return {
    provider,
    modelId,
    totals: {
      turns: 1,
      input,
      output,
      cacheRead: 0,
      cacheWrite: 0,
      total: input + output,
      usageNotReported: 0,
      reportedCost,
    },
    avgTokensPerSecond: 12,
    lastUsed: Date.now(),
  };
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
    true;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("TopModelsCard", () => {
  it("lists the top five models with cost, bars and one disclaimer", async () => {
    const summary = summarizeCosts([
      modelRow("claude", "claude-fable-5", 1_000_000, 0),
      modelRow("claude", "claude-opus-4-5", 1_000_000, 0),
      modelRow("claude", "claude-sonnet-5", 1_000_000, 0),
      modelRow("claude", "claude-haiku-4-5", 1_000_000, 0),
      modelRow("codex", "gpt-5", 0, 1_000_000),
      modelRow("codex", "gpt-5-mini", 1_000_000, 0),
    ]);
    await render(createElement(TopModelsCard, { summary }));

    expect(container.querySelector("h2")?.textContent).toBe("Top models");
    expect(container.querySelectorAll("[data-model-cost]").length).toBe(5);
    expect(container.textContent).toContain("claude-opus-4-5");
    expect(container.textContent).toContain("$5.00");
    expect(container.textContent).not.toContain("gpt-5-mini");
    expect(container.textContent!.split(COST_DISCLAIMER).length - 1).toBe(1);

    const bars = [
      ...container.querySelectorAll<HTMLElement>("[data-model-bar-fill]"),
    ];
    const priced = bars.find(
      (bar) => bar.dataset.modelBarFill === "claude-opus-4-5",
    );
    expect(priced?.className).toContain("bg-usage-accent");
  });

  it("keeps exactly one cost disclaimer with the coverage popover open", async () => {
    const summary = summarizeCosts([
      modelRow("claude", "claude-opus-4-5", 1_000_000, 0),
    ]);
    await render(createElement(TopModelsCard, { summary }));
    const badge = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Estimate",
    )!;
    await act(async () => badge.click());
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.body.textContent!.split(COST_DISCLAIMER).length - 1).toBe(1);
  });

  it("marks an unpriced model with an em dash and a quiet reason", async () => {
    const summary = summarizeCosts([
      modelRow("cursor", "composer-1", 500_000, 0),
    ]);
    await render(createElement(TopModelsCard, { summary }));

    expect(container.textContent).toContain("—");
    expect(container.textContent).toContain("pricing unavailable");
    const reason = [
      ...container.querySelectorAll<HTMLElement>("span"),
    ].find((span) => span.textContent === "pricing unavailable");
    expect(reason?.className).toContain("text-[10px]");
    expect(reason?.className).toContain("text-content/45");
    const bar = container.querySelector<HTMLElement>("[data-model-bar-fill]");
    expect(bar?.className).toContain("bg-content/25");
  });

  it("shows a busy note while loading and an empty note without rows", async () => {
    const summary = summarizeCosts([]);
    await render(createElement(TopModelsCard, { summary, loading: true }));
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    await render(createElement(TopModelsCard, { summary }));
    expect(container.textContent).toContain("No model usage in this range.");
  });
});

describe("CostCoverageBadge", () => {
  function trigger(): HTMLButtonElement {
    return container.querySelector("button")!;
  }

  it("opens a coverage popover from the Estimate badge", async () => {
    await render(createElement(CostCoverageBadge));

    const button = trigger();
    expect(button.textContent).toBe("Estimate");
    expect(button.getAttribute("aria-haspopup")).toBe("dialog");
    expect(button.getAttribute("aria-expanded")).toBe("false");

    await act(async () => button.click());

    expect(button.getAttribute("aria-expanded")).toBe("true");
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Cost coverage");
    expect(dialog.textContent).toContain("Estimated from list price");
    expect(dialog.textContent).toContain("Claude Code");
    expect(dialog.textContent).toContain("Reported by provider");
    expect(dialog.textContent).toContain("Per-step cost");
    expect(dialog.textContent).toContain("No cost source");
    expect(dialog.textContent).toContain(
      "No published per-token price for Cursor-hosted models.",
    );

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });
});
