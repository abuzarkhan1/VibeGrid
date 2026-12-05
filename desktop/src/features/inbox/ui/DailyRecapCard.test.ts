// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import { DailyRecapCard, DailyRecapPanel } from "./DailyRecapCard";
import { clearCachedRateLimits } from "../../providers/model/rateLimitsCache";
import type { DailyRecap } from "../model/dailyRecap";

const roots: Root[] = [];

function mount(node: ReturnType<typeof createElement>): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(node));
  return host;
}

const recap: DailyRecap = {
  sentences: [
    {
      id: "sent",
      parts: [
        { text: "Your agents ran " },
        { text: "12 turns", strong: true },
        { text: " across " },
        { text: "3 chats", strong: true },
        { text: ", " },
        { text: "20% more", strong: true, tone: "good" },
        { text: " than this time yesterday." },
      ],
    },
  ],
  tiles: [
    {
      id: "tokens",
      lead: "You used",
      value: "10K tokens",
      detail: "4K other · 6K from cache",
    },
    {
      id: "quota",
      lead: "Left on Claude Code, 5h window",
      value: "18%",
      detail: "Resets in 47m",
      detailTone: "bad",
    },
  ],
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  clearCachedRateLimits();
});

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
  vi.mocked(invoke).mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("DailyRecapCard", () => {
  it("renders the digest and the tiles", () => {
    const host = mount(createElement(DailyRecapCard, { recap }));
    const card = host.querySelector("[data-daily-recap]");
    expect(card).not.toBeNull();
    expect(card!.textContent).toContain(
      "Your agents ran 12 turns across 3 chats, 20% more than this time yesterday.",
    );
    const tokens = host.querySelector('[data-recap-tile="tokens"]');
    expect(tokens!.textContent).toContain("You used");
    expect(tokens!.textContent).toContain("10K tokens");
    expect(tokens!.textContent).toContain("4K other · 6K from cache");
  });

  it("paints tone words with the state colors", () => {
    const host = mount(createElement(DailyRecapCard, { recap }));
    const good = [...host.querySelectorAll("span")].find(
      (span) => span.textContent === "20% more",
    );
    expect(good!.className).toContain("text-state-done");
    const detail = [...host.querySelectorAll("dd")].find(
      (dd) => dd.textContent === "Resets in 47m",
    );
    expect(detail!.className).toContain("text-state-danger/90");
  });

  it("renders nothing without a story", () => {
    const empty = mount(createElement(DailyRecapCard, { recap: null }));
    expect(empty.querySelector("[data-daily-recap]")).toBeNull();
    const hollow = mount(
      createElement(DailyRecapCard, { recap: { sentences: [], tiles: [] } }),
    );
    expect(hollow.querySelector("[data-daily-recap]")).toBeNull();
  });
});

describe("DailyRecapPanel", () => {
  it("reads today's ledger and renders the digest", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 10, 10, 15, 30));
    const todayFrom = new Date(2026, 10, 10, 0, 0).getTime();
    const yesterdayFrom = new Date(2026, 10, 9, 0, 0).getTime();
    vi.mocked(invoke).mockImplementation((command: string, args?: unknown) => {
      const filters = (args as { filters?: { from?: number; to?: number | null } })
        ?.filters;
      if (command === "usage_query_breakdown") {
        if (filters?.from === todayFrom) {
          return Promise.resolve([
            {
              key: "claude",
              provider: "claude",
              totals: {
                turns: 12,
                input: 0,
                output: 0,
                cacheRead: 0,
                cacheWrite: 0,
                total: 5_000,
                usageNotReported: 0,
                reportedCost: 0,
              },
              durationMs: 0,
            },
          ]);
        }
        return Promise.resolve([]);
      }
      if (command === "usage_query_top") {
        const kind = (args as { kind?: string }).kind;
        if (kind === "sessions" && filters?.from === todayFrom) {
          return Promise.resolve([
            { key: "s1", totals: { turns: 12 } },
            { key: "s2", totals: { turns: 3 } },
            { key: "s3", totals: { turns: 0 } },
          ]);
        }
        return Promise.resolve([]);
      }
      if (command === "usage_query_models") {
        if (filters?.from === todayFrom) {
          return Promise.resolve([
            {
              provider: "claude",
              modelId: "claude-sonnet-4",
              totals: {
                turns: 12,
                input: 0,
                output: 0,
                cacheRead: 0,
                cacheWrite: 0,
                total: 5_000,
                usageNotReported: 0,
                reportedCost: 0,
              },
              avgTokensPerSecond: 0,
              lastUsed: 0,
            },
          ]);
        }
        return Promise.resolve([]);
      }
      return Promise.resolve([]);
    });

    const host = mount(createElement(DailyRecapPanel, { refreshToken: 0 }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(yesterdayFrom).toBeLessThan(todayFrom);
    const card = host.querySelector("[data-daily-recap]");
    expect(card).not.toBeNull();
    expect(card!.textContent).toContain(
      "Your agents ran 12 turns across 2 chats.",
    );
    expect(card!.textContent).toContain("5K tokens");
    expect(card!.textContent).toContain("claude-sonnet-4");
  });

  it("stays hidden when the queries fail", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(invoke).mockRejectedValue(new Error("no host"));
    const host = mount(createElement(DailyRecapPanel, { refreshToken: 0 }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(host.querySelector("[data-daily-recap]")).toBeNull();
  });
});
