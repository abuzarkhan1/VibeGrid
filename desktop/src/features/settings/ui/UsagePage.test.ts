// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UsagePage } from "./UsagePage";
import { idleRateLimits, type ProviderRateLimits } from "../../providers/model/rateLimits";
import { loadUsagePopoverResetCredits } from "../model/displayPrefs";

const NOW = 1_764_000_000_000;
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

const state = vi.hoisted(() => ({
  usage: {} as Record<string, ProviderRateLimits>,
  opencode: null as ProviderRateLimits | null,
  identities: {} as Record<string, { plan?: string | null } | null>,
  loadRateLimits: vi.fn(async () => undefined),
  consume: vi.fn(async () => "reset" as const),
}));

vi.mock("../../providers/model/accountUsage", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../providers/model/accountUsage")>();
  return {
    ...actual,
    useProviderAccountUsage: () => ({
      usage: state.usage,
      now: NOW,
      refreshing: false,
      refresh: () => {},
    }),
  };
});

vi.mock("../../providers/model/rateLimitsCache", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../providers/model/rateLimitsCache")>();
  return {
    ...actual,
    useCachedRateLimits: () => state.opencode as ProviderRateLimits,
    loadRateLimits: state.loadRateLimits,
  };
});

vi.mock("../../providers/model/providerAccountIdentity", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("../../providers/model/providerAccountIdentity")
  >();
  return {
    ...actual,
    useProviderAccountIdentities: () => state.identities,
  };
});

vi.mock("../../providers/model/rateLimitsFetch", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../providers/model/rateLimitsFetch")>();
  return {
    ...actual,
    consumeCodexRateLimitResetCredit: state.consume,
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function okLimits(
  provider: ProviderRateLimits["provider"],
  extra: Partial<ProviderRateLimits> = {},
): ProviderRateLimits {
  return {
    ...idleRateLimits(provider),
    status: "ok",
    updatedAt: NOW,
    ...extra,
  };
}

let container: HTMLDivElement;
let root: Root;

async function renderPage() {
  await act(async () => {
    root.render(createElement(UsagePage));
  });
}

beforeEach(async () => {
  localStorage.removeItem("vibegrid.usagePopoverResetCredits");
  localStorage.removeItem("vibegrid.showRemainingUsage");
  state.loadRateLimits.mockClear();
  state.consume.mockClear();
  state.usage = {};
  state.identities = {};
  state.opencode = idleRateLimits("opencode");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("UsagePage", () => {
  it("renders a VibeGrid-style card per provider with meters, pace, plan, and credits", async () => {
    state.usage = {
      "claude:default": okLimits("claude", {
        session: {
          usedPercent: 20,
          windowMinutes: 300,
          resetsAt: NOW + HOUR,
        },
      }),
      "codex:default": okLimits("codex", {
        weekly: {
          usedPercent: 90,
          windowMinutes: 10_080,
          resetsAt: NOW + 2 * DAY,
        },
        resetCredits: {
          availableCount: 2,
          credits: [
            {
              id: "c1",
              resetType: "codexRateLimits",
              status: "available",
              grantedAt: null,
              expiresAt: NOW + HOUR,
              title: null,
              description: null,
            },
          ],
        },
      }),
      "devin:default": okLimits("devin", {
        session: {
          usedPercent: 10,
          windowMinutes: 1_440,
          resetsAt: NOW + HOUR,
        },
        extraUsageBalance: -1.67,
      }),
    };
    state.opencode = okLimits("opencode", {
      monthly: {
        usedPercent: 55,
        windowMinutes: 43_200,
        resetsAt: NOW + 5 * DAY,
      },
    });
    state.identities = { "claude:default": { plan: "Max" } };

    await renderPage();
    const text = container.textContent ?? "";

    expect(text).toContain("Usage popovers");
    expect(text).toContain("Provider usage");
    expect(text).toContain("Claude Code");
    expect(text).toContain("Max");
    expect(text).toContain("80% left");
    expect(text).toContain("60% in reserve");
    expect(text).toContain("Lasts until reset");
    expect(text).toContain("Resets in 1h");
    expect(text).toContain("Weekly");
    expect(text).toContain("10% left");
    expect(text).toContain("Banked resets");
    expect(text).toContain("2 available");
    expect(text).toContain("Reset 1");
    expect(text).toContain("Use reset");
    expect(text).toContain("Expires in 1h 0m");
    expect(text).toContain("OpenCode");
    expect(text).toContain("Monthly");
    expect(text).toContain("45% left");
    expect(text).toContain("Extra usage balance");
    expect(text).toContain("$-1.67");

    const progress = container.querySelectorAll('[role="progressbar"]');
    expect(progress.length).toBe(4);
    expect(progress[0]?.getAttribute("aria-label")).toBe("5h remaining");
    expect(progress[0]?.getAttribute("aria-valuenow")).toBe("80");
  });

  it("shows the loading card until any provider settles", async () => {
    state.usage = {};
    await renderPage();
    expect(container.textContent).toContain("Loading provider usage…");
    expect(container.textContent).not.toContain("Claude Code");
  });

  it("labels unsigned and failed providers with VibeGrid pills and details", async () => {
    state.usage = {
      "claude:default": {
        ...idleRateLimits("claude"),
        status: "unavailable",
        error: "Claude CLI not found",
      },
      "codex:default": okLimits("codex"),
      "devin:default": {
        ...idleRateLimits("devin"),
        status: "error",
        error: "Devin usage request failed",
      },
    };
    state.opencode = idleRateLimits("opencode");

    await renderPage();
    const text = container.textContent ?? "";
    expect(text).toContain("Not signed in");
    expect(text).toContain("Claude CLI not found");
    expect(text).toContain("No usage data reported yet.");
    expect(text).toContain("Unavailable");
    expect(text).toContain("Devin usage request failed");
    expect(
      container.querySelector('[role="progressbar"]'),
    ).toBeNull();
  });

  it("persists the popover banked-resets toggle", async () => {
    await renderPage();
    expect(loadUsagePopoverResetCredits()).toBe(true);
    const toggle = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Banked resets"]',
    );
    expect(toggle).not.toBeNull();
    await act(async () => {
      toggle!.click();
    });
    expect(loadUsagePopoverResetCredits()).toBe(false);
    expect(toggle!.getAttribute("aria-checked")).toBe("false");
  });

  it("force-refreshes every provider from the Refresh button", async () => {
    await renderPage();
    state.loadRateLimits.mockClear();
    const button = Array.from(container.querySelectorAll("button")).find(
      (candidate) => candidate.textContent?.includes("Refresh"),
    );
    expect(button).toBeTruthy();
    await act(async () => {
      button!.click();
    });
    const calls = state.loadRateLimits.mock.calls as unknown as [
      string,
      string,
      boolean,
    ][];
    expect(calls).toContainEqual(["claude", "default", true]);
    expect(calls).toContainEqual(["codex", "default", true]);
    expect(calls).toContainEqual(["opencode", "default", true]);
    expect(calls).toContainEqual(["devin", "default", true]);
  });
});
