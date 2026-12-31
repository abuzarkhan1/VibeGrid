// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { idleRateLimits, type ProviderRateLimits } from "../../providers/model/rateLimits";
import { UsageQuotaSection } from "./UsageQuotaSection";

vi.mock("./CursorTeamCard", () => ({ CursorTeamCard: () => null }));
vi.mock("../../providers/model/providerAccounts", () => ({
  PROVIDER_ACCOUNT_PROVIDERS: ["claude", "codex", "devin"],
  providerAccounts: (provider: string) => provider === "codex" ? [{ provider, id: "default", label: "Personal" }] : [],
}));

const now = Date.UTC(2026, 10, 6, 12);

function codexLimits(): ProviderRateLimits {
  return {
    ...idleRateLimits("codex"), status: "ok", updatedAt: now,
    session: { usedPercent: 42, windowMinutes: 300, resetsAt: now + 2 * 3_600_000 },
    resetCredits: {
      availableCount: 2,
      credits: [{
        id: "reset-1",
        resetType: "codexRateLimits",
        status: "available",
        grantedAt: now - 86_400_000,
        expiresAt: now + 6 * 86_400_000,
        title: "Full reset",
        description: null,
      }],
    },
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function render(reading: ProviderRateLimits, onRefresh?: () => void) {
  return act(async () => root.render(createElement(UsageQuotaSection, {
    accountUsage: { usage: { "codex:default": reading }, now, refreshing: false, refresh: () => {} },
    opencode: { ...idleRateLimits("opencode"), status: "unavailable", error: "Not connected" },
    pi: { "pi:anthropic": null, "pi:openai-codex": null, "omp:anthropic": null, "omp:openai-codex": null },
    fx: null,
    hermes: null,
    onRefresh,
  })));
}

function codexCard(): Element {
  const card = container.querySelector('[data-quota-account="codex:Personal"]');
  expect(card).not.toBeNull();
  return card!;
}

describe("UsageQuotaSection", () => {
  it("shows WorkBuddy credits spent here and says the balance is on its website", async () => {
    await act(async () => root.render(createElement(UsageQuotaSection, {
      accountUsage: { usage: {}, now, refreshing: false, refresh: () => {} },
      opencode: idleRateLimits("opencode"),
      pi: { "pi:anthropic": null, "pi:openai-codex": null, "omp:anthropic": null, "omp:openai-codex": null },
      fx: null,
      hermes: null,
      workbuddy: { month: 12.4, total: 30 },
    })));
    const card = container.querySelector('[data-quota-account^="codebuddy:"]')!;
    expect(card.textContent).toContain("12.4 credits");
    expect(card.textContent).toContain("30 credits in total");
    expect(card.textContent).toContain("does not share your remaining balance");
    expect(card.querySelector("button")?.textContent).toBe("Check balance");
  });

  it("renders the VibeGrid usage cards with remaining meters, pace and banked resets", async () => {
    await render(codexLimits());

    const card = codexCard();
    expect(card.getAttribute("aria-label")).toBe("Codex · Personal");
    const meter = card.querySelector('[role="progressbar"][aria-label="5h remaining"]');
    expect(meter?.getAttribute("aria-valuenow")).toBe("58");
    expect(card.textContent).toContain("58% left");
    expect(card.textContent).toContain("Resets in 2h");
    expect(card.textContent).toContain("18% in reserve");
    expect(card.textContent).toContain("Lasts until reset");
    expect(card.textContent).toContain("Banked resets");
    expect(card.textContent).toContain("2 available");
    expect(card.textContent).toContain("Reset 1");
    expect(
      [...card.querySelectorAll("button")].filter((button) => button.textContent === "Use reset"),
    ).toHaveLength(1);
  });

  it("drops windows past their reset instead of showing a stale reading", async () => {
    const limits = codexLimits();
    limits.session = { ...limits.session!, resetsAt: now - 1 };
    await render(limits);

    const card = codexCard();
    expect(card.querySelector('[role="progressbar"]')).toBeNull();
    expect(card.textContent).not.toContain("% left");
    expect(card.textContent).toContain("Banked resets");
  });

  it("hides meters and resets when the provider reports an error", async () => {
    await render({ ...codexLimits(), status: "error", error: "offline" });

    const card = codexCard();
    expect(card.querySelector('[role="progressbar"]')).toBeNull();
    expect(card.textContent).toContain("offline");
    expect(card.textContent).not.toContain("Banked resets");
  });

  it("reloads live readings every minute while mounted", async () => {
    vi.useFakeTimers();
    const onRefresh = vi.fn();
    await render(codexLimits(), onRefresh);

    expect(onRefresh).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(60_000));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(60_000));
    expect(onRefresh).toHaveBeenCalledTimes(2);
    await act(async () => root.unmount());
    act(() => vi.advanceTimersByTime(120_000));
    expect(onRefresh).toHaveBeenCalledTimes(2);
  });
});
