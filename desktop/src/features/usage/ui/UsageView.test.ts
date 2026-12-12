// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { ask, save } from "@tauri-apps/plugin-dialog";
import { clearCachedRateLimits } from "../../providers/model/rateLimitsCache";
import { saveUsageBudget } from "../../settings/model/usageBudget";
import { UsageView } from "./UsageView";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  ask: vi.fn(async () => true),
  save: vi.fn(),
}));

type InvokeArgs = Record<string, unknown> | undefined;

const accountUsageState = vi.hoisted(() => ({
  usage: {
    "claude:default": {
      provider: "claude",
      session: {
        usedPercent: 42,
        windowMinutes: 300,
        resetsAt: Date.UTC(2026, 10, 2, 18),
      },
      weekly: null,
      monthly: null,
      resetCredits: null,
      updatedAt: Date.UTC(2026, 10, 2, 9),
      error: null,
      status: "ok",
    },
  } as Record<string, unknown>,
  now: Date.UTC(2026, 10, 2),
}));

vi.mock("../../providers/model/accountUsage", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../providers/model/accountUsage")>();
  return {
    ...actual,
    useProviderAccountUsage: () => ({
      usage: accountUsageState.usage,
      now: accountUsageState.now,
      refreshing: false,
      refresh: vi.fn(),
    }),
  };
});

vi.mock("../model/piQuota", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../model/piQuota")>();
  return {
    ...actual,
    usePiQuota: () => ({
      usage: {
        "pi:anthropic": null,
        "pi:openai-codex": null,
        "omp:anthropic": null,
        "omp:openai-codex": null,
      },
      refreshing: false,
      refresh: vi.fn(),
    }),
  };
});

const TOTALS = {
  turns: 4,
  input: 1_200,
  output: 340,
  cacheRead: 800,
  cacheWrite: 60,
  total: 2_400,
  usageNotReported: 2,
  reportedCost: 0,
};

function providedRows(args: InvokeArgs): string[] {
  const filters = (args?.filters ?? {}) as { providers?: string[] };
  return filters.providers ?? [];
}

function baseUsageCommands(command: string, args?: InvokeArgs) {
  switch (command) {
    case "usage_query_breakdown": {
      const groupBy = args?.groupBy as string;
      if (groupBy === "provider") {
        return [{ key: "claude", provider: "claude", totals: TOTALS }];
      }
      if (groupBy === "model") {
        return [
          {
            key: "claude:claude-sonnet-4-5",
            provider: "claude",
            modelId: "claude-sonnet-4-5",
            totals: TOTALS,
          },
        ];
      }
      const hasRange = (args?.filters as { from?: unknown } | undefined)?.from;
      return [
        {
          key: hasRange === undefined ? "2026-10-01" : "2026-11-01",
          totals: TOTALS,
        },
      ];
    }
    case "usage_query_models":
      return [
        {
          provider: "claude",
          modelId: "claude-sonnet-4-5",
          totals: TOTALS,
          avgTokensPerSecond: 42.5,
          lastUsed: Date.UTC(2026, 10, 1),
        },
      ];
    case "usage_query_model_series":
      return [
        {
          bucket: "2026-11-01",
          provider: "claude",
          modelId: "claude-sonnet-4-5",
          totals: TOTALS,
        },
      ];
    case "usage_query_turns":
      return [
        {
          source: "session",
          sessionId: "session-9f3a12be77",
          sessionTitle: "Fix token parser",
          blockId: "u1",
          provider: "claude",
          modelId: "claude-sonnet-4-5",
          startedAt: Date.UTC(2026, 10, 1, 12, 30),
          durationMs: 2400,
          inputTokens: 1200,
          outputTokens: 340,
          cacheReadTokens: 800,
          cacheWriteTokens: 60,
          totalTokens: 2400,
          cacheHit: 40,
          tokensPerSecond: 1000,
          reportedCostUsd: 0.015,
          project: "/repo/vibegrid",
          usageReported: true,
          attribution: "exact",
        },
      ];
    case "usage_query_top":
      return args?.kind === "sessions"
        ? [
            {
              key: "session-9f3a12be77",
              project: "/repo/vibegrid",
              totals: TOTALS,
            },
          ]
        : [{ key: "/repo/vibegrid", totals: TOTALS }];
    case "usage_query_heatmap":
      return [
        {
          date: "2026-11-01",
          hour: args?.bucket === "hour" ? 14 : null,
          turns: TOTALS.turns,
          input: TOTALS.input,
          output: TOTALS.output,
          cached: TOTALS.cacheRead,
          total: TOTALS.total,
          usageNotReported: TOTALS.usageNotReported,
          value: TOTALS.total,
        },
      ];
    case "usage_backfill_status":
      return { state: "complete", processed: 3, total: 3 };
    case "usage_clear_history":
      return null;
    case "fetch_opencode_go_usage":
      return { status: "unavailable", error: "OpenCode Go not connected" };
    case "fetch_fx_credits":
      return {
        status: "ok",
        balanceUsd: 95.5,
        totalUsedUsd: 4.5,
        error: null,
      };
    case "fetch_hermes_usage":
      return {
        status: "ok",
        provider: "anthropic",
        title: "Claude Max",
        plan: "Max 20x",
        windows: [
          {
            label: "Weekly limit",
            usedPercent: 12,
            resetsAt: null,
            detail: null,
          },
        ],
        details: [],
        error: null,
      };
    case "cursor_admin_status":
      return false;
    case "quota_record_snapshots":
      return 1;
    case "quota_query_series":
      return [
        {
          capturedAt: Date.UTC(2026, 10, 1),
          usedPercent: 40,
          resetsAt: null,
        },
        {
          capturedAt: Date.UTC(2026, 10, 2),
          usedPercent: 42,
          resetsAt: null,
        },
      ];
    default:
      return undefined;
  }
}

let container: HTMLDivElement;
let root: Root;

async function render() {
  await act(async () =>
    root.render(
      createElement(UsageView, {
        tabbed: true,
        onClose: vi.fn(),
      }),
    ),
  );
}

function buttonByText(text: string): HTMLButtonElement {
  const match = Array.from(
    container.querySelectorAll<HTMLButtonElement>("button"),
  ).find((button) => button.textContent?.trim() === text);
  if (!match) throw new Error(`Missing button: ${text}`);
  return match;
}

function tabByLabel(label: string): HTMLButtonElement {
  const match = Array.from(
    container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  ).find((button) => button.textContent?.trim() === label);
  if (!match) throw new Error(`Missing tab: ${label}`);
  return match;
}

async function selectTab(label: string) {
  await act(async () => tabByLabel(label).click());
}

async function openMenu() {
  const trigger = container.querySelector<HTMLButtonElement>(
    '[aria-label="Export or clear usage data"]',
  );
  if (!trigger) throw new Error("Missing export menu trigger");
  await act(async () => trigger.click());
}

function menuItem(text: string): HTMLButtonElement {
  const match = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
  ).find((button) => button.textContent?.trim() === text);
  if (!match) throw new Error(`Missing menu item: ${text}`);
  return match;
}

function callsFor(command: string) {
  return vi
    .mocked(invoke)
    .mock.calls.filter(([name]) => name === command);
}

async function waitForLoaded() {
  await vi.waitFor(() =>
    expect(container.textContent).toContain("Total tokens"),
  );
  await vi.waitFor(() =>
    expect(callsFor("usage_query_heatmap").length).toBeGreaterThan(0),
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  vi.mocked(invoke).mockReset();
  vi.mocked(ask).mockReset().mockResolvedValue(true);
  vi.mocked(save).mockReset().mockResolvedValue(null);
  localStorage.clear();
  clearCachedRateLimits();
  vi.mocked(invoke).mockImplementation(async (command: string, args?: InvokeArgs) =>
    baseUsageCommands(command, args),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  clearCachedRateLimits();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("usage page", () => {
  it("leads Overview with measured stats and model shares", async () => {
    await render();
    await waitForLoaded();

    expect(container.textContent).toContain("Usage & Analytics");
    expect(container.textContent).toContain("Total tokens");
    expect(container.textContent).toContain("2.4K");
    expect(container.textContent).toContain("Peak day");
    expect(container.textContent).toContain("Cache hit");
    expect(container.textContent).toContain("40%");
    expect(container.textContent).toContain("Total turns");
    expect(container.textContent).toContain("2 turns without tokens");
    expect(container.textContent).toContain("Model usage");
    expect(container.textContent).toContain("claude-sonnet-4-5");
    expect(container.textContent).not.toContain("Activity");
    expect(container.textContent).not.toMatch(/Latency & Responsiveness|Context growth|success rate|p95:/);
    // The overview no longer carries the removed sections or a second
    // provider table.
    expect(container.textContent).not.toContain("By provider");
    expect(container.textContent).not.toContain("Top sessions");
    expect(container.textContent).not.toContain("Cost coverage");
    // One provider is not a share.
    expect(container.textContent).not.toContain("Provider share");
  });

  it("moves between Overview, Models & Cost, Quota and Data", async () => {
    await render();
    await waitForLoaded();

    expect(tabByLabel("Overview").getAttribute("aria-selected")).toBe("true");
    expect(container.querySelector('[role="tabpanel"]')).not.toBeNull();

    await selectTab("Models & Cost");
    expect(tabByLabel("Models & Cost").getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(container.textContent).toContain("Top models");
    expect(container.textContent).toContain("claude-sonnet-4-5");
    expect(container.textContent).toContain("Est. cost");
    expect(container.textContent).toContain("Last used");
    expect(container.textContent).toContain("Top projects");
    expect(container.textContent).toContain("vibegrid");

    await selectTab("Quota");
    expect(container.textContent).toContain("Quota & credits");
    expect(container.textContent).toContain("Quota trend");
    expect(container.textContent).toContain("Weekly limit");
    expect(container.textContent).toContain("No quota is reported by");

    await selectTab("Data");
    expect(container.textContent).toContain("Local usage data");
    expect(container.textContent).toContain("History since");
    expect(container.textContent).toContain("2026-10-01");
    expect(container.textContent).toContain("Background backfill");
    expect(container.textContent).toContain("Up to date");
    expect(container.textContent).toContain("How these numbers work");
    expect(container.textContent).toContain("Quota is account-level");
  });

  it("opens analytics with its charts, then the cost tables", async () => {
    await render();
    await waitForLoaded();
    await selectTab("Analytics");
    const analytics = container.querySelector("[data-usage-analytics]");
    expect(analytics).not.toBeNull();
    expect(analytics?.textContent).toContain("Spend");
    await selectTab("Models & Cost");
    expect(tabByLabel("Models & Cost").getAttribute("aria-selected")).toBe("true");
  });

  it("switches tabs from the keyboard", async () => {
    await render();
    await waitForLoaded();

    const tablist = container.querySelector<HTMLElement>('[role="tablist"]')!;
    await act(async () =>
      tablist.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      ),
    );
    expect(tabByLabel("Analytics").getAttribute("aria-selected")).toBe("true");
    await act(async () =>
      tablist.dispatchEvent(
        new KeyboardEvent("keydown", { key: "End", bubbles: true }),
      ),
    );
    expect(tabByLabel("Data").getAttribute("aria-selected")).toBe("true");
  });

  it("sends the selected range window to the provider and drops the delta for All time", async () => {
    await render();
    await waitForLoaded();

    const range = container.querySelector<HTMLElement>(
      '[aria-label="Usage range"]',
    )!;
    const all = Array.from(range.querySelectorAll<HTMLButtonElement>("button"))
      .find((button) => button.textContent === "All time");
    expect(all).toBeDefined();

    await act(async () => all!.click());
    await vi.waitFor(() => {
      const filtered = callsFor("usage_query_breakdown").filter(
        ([, args]) =>
          ((args as InvokeArgs)?.filters as { from?: unknown } | undefined)
            ?.from === null,
      );
      expect(filtered.length).toBeGreaterThan(0);
    });
    expect(container.querySelector('[data-usage-stat="Total tokens"]')?.textContent).toContain("2.4K");
    expect(container.textContent).not.toContain("previous period");
  });

  it("filters by provider through the toolbar pill", async () => {
    await render();
    await waitForLoaded();

    const trigger = container.querySelector<HTMLButtonElement>(
      '[aria-label="Provider: All providers"]',
    )!;
    await act(async () => trigger.click());
    const option = await vi.waitFor(() => {
      const match = Array.from(
        document.querySelectorAll<HTMLButtonElement>('[role="option"]'),
      ).find((entry) => entry.textContent?.includes("Claude Code"));
      expect(match).toBeDefined();
      return match!;
    });
    await act(async () => option.click());

    await vi.waitFor(() => {
      const filtered = callsFor("usage_query_breakdown").filter(
        ([, args]) => providedRows(args as InvokeArgs)[0] === "claude",
      );
      expect(filtered.length).toBeGreaterThan(0);
    });
  });

  it("shows the provider share strip once two providers appear", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (
        command === "usage_query_breakdown" &&
        (args?.groupBy as string) === "provider"
      ) {
        return [
          { key: "claude", provider: "claude", totals: TOTALS },
          { key: "codex", provider: "codex", totals: TOTALS },
        ];
      }
      return baseUsageCommands(command, args);
    });
    await render();
    await waitForLoaded();

    expect(container.textContent).toContain("Provider share");
    const share = container.querySelector<HTMLElement>(
      '[role="img"][aria-label*="tokens in total"]',
    );
    expect(share?.getAttribute("aria-label")).toContain("Claude Code 50%");
    expect(share?.getAttribute("aria-label")).toContain("Codex 50%");
  });

  it("refuses to clear history when the confirmation is cancelled", async () => {
    vi.mocked(ask).mockResolvedValue(false);
    await render();
    await waitForLoaded();

    await openMenu();
    await act(async () => menuItem("Clear usage history…").click());
    expect(ask).toHaveBeenCalledOnce();
    expect(callsFor("usage_clear_history")).toHaveLength(0);
  });

  it("clears history after confirmation, reloads and lands on Data", async () => {
    await render();
    await waitForLoaded();

    const before = callsFor("usage_query_breakdown").length;
    await openMenu();
    await act(async () => menuItem("Clear usage history…").click());
    await vi.waitFor(() =>
      expect(callsFor("usage_clear_history")).toHaveLength(1),
    );
    await vi.waitFor(() =>
      expect(callsFor("usage_query_breakdown").length).toBeGreaterThan(before),
    );
    expect(tabByLabel("Data").getAttribute("aria-selected")).toBe("true");
    expect(container.textContent).toContain("Local usage data");
  });

  it("shows backfill progress inside Data", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (command === "usage_backfill_status") {
        return { state: "running", processed: 1, total: 4 };
      }
      return baseUsageCommands(command, args);
    });
    await render();
    await waitForLoaded();
    await selectTab("Data");

    expect(container.textContent).toContain("1 of 4 sessions");
    expect(container.querySelector('[role="progressbar"]')).not.toBeNull();
  });

  it("warns through the budget gauge instead of a separate banner", async () => {
    saveUsageBudget({ enabled: true, monthlyBudgetUsd: 1 });
    vi.mocked(invoke).mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (command === "usage_query_models") {
        return [
          {
            provider: "claude",
            modelId: "claude-sonnet-5-5",
            totals: {
              ...TOTALS,
              input: 1_000_000,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              total: 1_000_000,
              usageNotReported: 0,
            },
            avgTokensPerSecond: 0,
            lastUsed: Date.UTC(2026, 10, 1),
          },
        ];
      }
      return baseUsageCommands(command, args);
    });
    await render();
    await waitForLoaded();

    expect(container.textContent).toContain("Estimated spend this month");
    expect(container.textContent).toContain("$2.00 of $1.00");
    expect(container.textContent).toContain("This month is over the budget.");
    expect(container.textContent).toContain("Estimated spend");
    expect(container.textContent).not.toContain("above your $1.00 budget");
  });

  it("keeps the page usable when a query fails", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (
        command === "usage_query_breakdown" &&
        (args?.groupBy as string) === "provider"
      ) {
        throw new Error("database is locked");
      }
      return baseUsageCommands(command, args);
    });
    await render();
    await vi.waitFor(() =>
      expect(container.textContent).toContain(
        "Could not load usage: database is locked",
      ),
    );
    expect(container.querySelector('[aria-label="Usage summary"]')).toBeNull();
    expect(container.textContent).not.toContain("Total tokens");
    await selectTab("Data");
    expect(container.textContent).toContain("Local usage data");
  });

  it("shows the load error above a backfill failure and never stacks them", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (
        command === "usage_query_breakdown" &&
        (args?.groupBy as string) === "provider"
      ) {
        throw new Error("database is locked");
      }
      if (command === "usage_backfill_status") {
        return { state: "failed", processed: 2, total: 4, error: "disk full" };
      }
      return baseUsageCommands(command, args);
    });
    await render();
    await vi.waitFor(() =>
      expect(container.textContent).toContain("Could not load usage"),
    );
    expect(container.textContent).not.toContain("The background backfill stopped");
  });

  it("shows a backfill failure when nothing more severe is pending", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (command === "usage_backfill_status") {
        return { state: "failed", processed: 2, total: 4, error: "disk full" };
      }
      return baseUsageCommands(command, args);
    });
    await render();
    await vi.waitFor(() =>
      expect(container.textContent).toContain("The background backfill stopped"),
    );
    expect(container.textContent).toContain("disk full");
  });

  it("exports CSV and JSON from the overflow menu and writes nothing when cancelled", async () => {
    vi.mocked(save).mockResolvedValueOnce("/tmp/vibegrid-usage.csv");
    await render();
    await waitForLoaded();

    await openMenu();
    await act(async () => menuItem("Export models (CSV)").click());
    await vi.waitFor(() =>
      expect(callsFor("write_text_file")).toHaveLength(1),
    );
    const [, csvArgs] = callsFor("write_text_file")[0] as [
      string,
      { path: string; content: string },
    ];
    expect(csvArgs.path).toBe("/tmp/vibegrid-usage.csv");
    const [header, row] = csvArgs.content.trimEnd().split("\n");
    expect(header).toContain("provider,model,input_tokens");
    expect(
      row.startsWith("claude,claude-sonnet-4-5,1200,340,800,60,2400,4,2,42.5,"),
    ).toBe(true);
    expect(vi.mocked(save)).toHaveBeenCalledWith({
      defaultPath: expect.stringMatching(
        /^vibegrid-usage-\d{4}-\d{2}-\d{2}\.csv$/,
      ),
      filters: [{ name: "CSV", extensions: ["csv"] }],
    });
    await vi.waitFor(() =>
      expect(container.textContent).toContain("Exported vibegrid-usage-"),
    );
    expect(tabByLabel("Data").getAttribute("aria-selected")).toBe("true");

    vi.mocked(save).mockResolvedValueOnce("/tmp/vibegrid-usage.json");
    await openMenu();
    await act(async () => menuItem("Export usage (JSON)").click());
    await vi.waitFor(() =>
      expect(callsFor("write_text_file")).toHaveLength(2),
    );
    const [, jsonArgs] = callsFor("write_text_file")[1] as [
      string,
      { path: string; content: string },
    ];
    const parsed = JSON.parse(jsonArgs.content);
    expect(parsed.app).toBe("VibeGrid");
    expect(parsed.currency).toBe("USD");
    expect(parsed.models[0].modelId).toBe("claude-sonnet-4-5");
    expect(parsed.range.from).toBe(new Date(parsed.range.from).toISOString());

    vi.mocked(save).mockResolvedValueOnce("/tmp/vibegrid-usage-turns.csv");
    await openMenu();
    await act(async () => menuItem("Export turns (CSV)").click());
    await vi.waitFor(() =>
      expect(callsFor("write_text_file")).toHaveLength(3),
    );
    const [, turnsArgs] = callsFor("write_text_file")[2] as [
      string,
      { path: string; content: string },
    ];
    expect(turnsArgs.path).toBe("/tmp/vibegrid-usage-turns.csv");
    expect(turnsArgs.content).toContain("started_at,provider,model,session_id");
    expect(turnsArgs.content).toContain("Fix token parser");

    await selectTab("Models & Cost");
    expect(container.textContent).toContain("Per-turn provider report");
    expect(container.textContent).toContain("Fix token parser");

    vi.mocked(save).mockResolvedValueOnce(null);
    await openMenu();
    await act(async () => menuItem("Export usage (JSON)").click());
    await act(async () => {});
    expect(callsFor("write_text_file")).toHaveLength(3);
  });
});

describe("usage page states", () => {
  it("renders skeleton tiles instead of fabricated zeros on a cold load", async () => {
    // Never settles: the page must stay in its loading state.
    vi.mocked(invoke).mockImplementation(() => new Promise(() => {}));
    await render();
    expect(
      container.querySelectorAll('[aria-busy="true"]').length,
    ).toBeGreaterThanOrEqual(4);
    expect(container.textContent).not.toContain("No usage yet");
    expect(container.textContent).not.toContain("No usage in this range.");
    // The page must not claim zeros for range totals.
    expect(container.textContent).not.toContain("2.4K");
  });

  it("shows the honest empty state when no usage was ever recorded", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string, args?: InvokeArgs) => {
      if (command.startsWith("usage_query_")) return [];
      return baseUsageCommands(command, args);
    });
    await render();

    await vi.waitFor(() =>
      expect(container.textContent).toContain("No usage yet"),
    );
    const empty = container.querySelector('[aria-label="No usage yet"]')!;
    expect(empty.textContent).toContain(
      "Usage appears after your first session.",
    );
    expect(empty.querySelector("button")).toBeNull();

    await selectTab("Data");
    expect(container.textContent).toContain("No turns recorded");
  });
});
