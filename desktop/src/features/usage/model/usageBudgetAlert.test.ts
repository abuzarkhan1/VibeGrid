// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  formatBudgetUsd,
  monthToDateRange,
  useMonthToDateCost,
} from "./usageBudgetAlert";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe("budget helpers", () => {
  it("formats dollars without depending on the machine locale", () => {
    expect(formatBudgetUsd(51.666)).toBe("$51.67");
    expect(formatBudgetUsd(50)).toBe("$50.00");
    expect(formatBudgetUsd(1234.5)).toBe("$1234.50");
  });

  it("measures from local midnight on the first of the month", () => {
    const now = new Date(2026, 10, 3, 9, 30).getTime();
    expect(monthToDateRange(now)).toEqual({
      from: new Date(2026, 10, 1).getTime(),
      to: now,
    });
  });
});

const ROW = {
  provider: "claude",
  modelId: "claude-sonnet-5-5",
  totals: {
    turns: 1,
    input: 1_000_000,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    total: 1_000_000,
    usageNotReported: 0,
    reportedCost: 0,
  },
  avgTokensPerSecond: 0,
  lastUsed: 0,
};

function Probe({ enabled, revision }: { enabled: boolean; revision: number }) {
  const { summary: cost, loading, error } = useMonthToDateCost(
    enabled,
    revision,
  );
  return createElement(
    "div",
    null,
    `${loading ? "loading" : "idle"}|${cost?.estimatedTotalUsd ?? "none"}|${error ?? ""}`,
  );
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue([ROW]);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("month-to-date cost", () => {
  it("loads only while alerts are enabled and reloads on demand", async () => {
    await act(async () => root.render(createElement(Probe, { enabled: false, revision: 0 })));
    expect(invoke).not.toHaveBeenCalled();
    expect(container.textContent).toBe("idle|none|");

    await act(async () => root.render(createElement(Probe, { enabled: true, revision: 0 })));
    await vi.waitFor(() => expect(container.textContent).toBe("idle|2|"));
    expect(invoke).toHaveBeenCalledTimes(1);
    const [command, args] = vi.mocked(invoke).mock.calls[0] as [
      string,
      { filters: { from: number; to: number } },
    ];
    expect(command).toBe("usage_query_models");
    const to = args.filters.to;
    const toDate = new Date(to);
    expect(args.filters.from).toBe(
      new Date(toDate.getFullYear(), toDate.getMonth(), 1).getTime(),
    );
    expect(Math.abs(Date.now() - to)).toBeLessThan(5_000);

    await act(async () => root.render(createElement(Probe, { enabled: true, revision: 1 })));
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
  });

  it("reports a failed month read without inventing a total", async () => {
    vi.mocked(invoke).mockRejectedValue(new Error("database is locked"));
    await act(async () => root.render(createElement(Probe, { enabled: true, revision: 0 })));
    await vi.waitFor(() =>
      expect(container.textContent).toBe("idle|none|database is locked"),
    );
  });
});
