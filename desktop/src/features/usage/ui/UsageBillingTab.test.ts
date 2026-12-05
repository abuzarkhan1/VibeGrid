// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const openUrl = vi.fn().mockResolvedValue(undefined);
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: (...args: unknown[]) => openUrl(...args) }));

import type { ModelRow } from "../model/usageApi";
import { billingRows, billingTotals, BILLING_NOTE } from "../model/usageBilling";
import { UsageBillingTab } from "./UsageBillingTab";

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
  } as unknown as ModelRow;
}

let container: HTMLDivElement;
let root: Root;

async function render(node: ReturnType<typeof createElement>) {
  await act(async () => root.render(node));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  openUrl.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("billing rows", () => {
  it("prices each provider plan from its own models and its verified rates", () => {
    const rows = billingRows([
      modelRow("claude", "claude-opus-4-5", 1_000_000, 0),
      modelRow("codex", "gpt-5.1", 0, 1_000_000),
    ]);
    const claude = rows.find((row) => row.provider === "claude")!;
    expect(claude.tokens).toBe(1_000_000);
    expect(claude.estimatedUsd).toBeGreaterThan(0);
    // The provider's own price page comes from a verified catalog row.
    expect(claude.pricingUrl).toBe("https://claude.com/pricing");
    // A plan note exists because subscription plans are not billed per token.
    expect(claude.planNote).toContain("not billed per token");
  });

  it("keeps tokens visible when a model has no verified rate", () => {
    const rows = billingRows([
      modelRow("claude", "claude-opus-4-5", 1_000, 0),
      modelRow("claude", "some-unlisted-model", 2_000, 0),
    ]);
    const claude = rows.find((row) => row.provider === "claude")!;
    // The priced part still estimates; the unpriced part is counted, not hidden.
    expect(claude.estimatedUsd).toBeGreaterThan(0);
    expect(claude.unpricedTokens).toBe(2_000);
    expect(claude.unpricedModels).toBe(1);
    expect(claude.tokens).toBe(3_000);
  });

  it("reports no estimate at all when nothing is priced, instead of $0.00", () => {
    const rows = billingRows([modelRow("claude", "unlisted", 5_000, 0)]);
    expect(rows[0].estimatedUsd).toBeNull();
    expect(billingTotals(rows).pricedProviders).toBe(0);
    expect(billingTotals(rows).estimatedUsd).toBe(0);
  });

  it("sums reported spend beside the estimate and sorts by tokens", () => {
    const rows = billingRows([
      modelRow("codex", "gpt-5.1", 100, 0, 1.25),
      modelRow("claude", "claude-opus-4-5", 5_000, 0),
    ]);
    expect(rows[0].provider).toBe("claude");
    const totals = billingTotals(rows);
    expect(totals.reportedUsd).toBeCloseTo(1.25);
    expect(totals.pricedProviders).toBe(2);
  });
});

describe("UsageBillingTab", () => {
  it("says VibeGrid bills nothing and explains the rows", async () => {
    await render(
      createElement(UsageBillingTab, {
        models: [modelRow("claude", "claude-opus-4-5", 1_000_000, 0)],
      }),
    );
    expect(container.textContent).toContain(BILLING_NOTE);
    expect(
      container.querySelector('[data-billing-row="claude"]'),
    ).not.toBeNull();
    // No checkout: this page is information, not a purchase.
    expect(container.textContent).not.toContain("Upgrade");
  });

  it("links a plan to the provider's published prices", async () => {
    await render(
      createElement(UsageBillingTab, {
        models: [modelRow("claude", "claude-opus-4-5", 1_000, 0)],
      }),
    );
    const link = container.querySelector<HTMLButtonElement>(
      '[data-billing-price-link="claude"]',
    )!;
    await act(async () => {
      link.click();
    });
    expect(openUrl).toHaveBeenCalledWith("https://claude.com/pricing");
  });

  it("names unpriced tokens rather than showing a made-up cost", async () => {
    await render(
      createElement(UsageBillingTab, {
        models: [modelRow("claude", "unlisted", 4_000, 0)],
      }),
    );
    expect(
      container.querySelector("[data-billing-unpriced]")?.textContent,
    ).toContain("no verified rate");
  });

  it("leaves the headline numbers empty when nothing could be priced", async () => {
    // The rows already refuse to invent a cost; the tiles must not print $0.00
    // for the same tokens, which is the number a reader looks at first.
    await render(
      createElement(UsageBillingTab, {
        models: [modelRow("claude", "unlisted-model", 5_000, 0)],
      }),
    );
    const tiles = [...container.querySelectorAll("[data-usage-stat-tile]")].map(
      (tile) => tile.textContent ?? "",
    );
    expect(tiles.join(" | ")).not.toContain("$0.00");
    expect(tiles.join(" | ")).toContain("—");
    // The token count is still true, so it is still shown.
    expect(tiles.join(" | ")).toContain("5K");
  });

  it("names the plan in each price link so a screen reader can tell them apart", async () => {
    await render(
      createElement(UsageBillingTab, {
        models: [
          modelRow("claude", "claude-opus-4-5", 1_000, 0),
          modelRow("codex", "gpt-5.1", 1_000, 0),
        ],
      }),
    );
    const links = [
      ...container.querySelectorAll<HTMLButtonElement>("[data-billing-price-link]"),
    ];
    const names = links.map((link) => link.getAttribute("aria-label"));
    // Every plan gets its own accessible name instead of eleven "Prices".
    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);
    for (const name of names) expect(name).toMatch(/^Prices for \S/);
  });

  it("says a range has nothing to price instead of an empty table", async () => {
    await render(createElement(UsageBillingTab, { models: [] }));
    expect(container.textContent).toContain("nothing to price");
  });
});
