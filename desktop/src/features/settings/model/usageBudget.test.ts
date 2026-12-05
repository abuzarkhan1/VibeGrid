// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  loadUsageBudget,
  normalizeMonthlyBudgetUsd,
  saveUsageBudget,
  subscribeUsageBudget,
  USAGE_BUDGET_DEFAULT,
  USAGE_BUDGET_KEY,
} from "./usageBudget";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("usage budget preference", () => {
  it("is off by default", () => {
    expect(USAGE_BUDGET_DEFAULT).toEqual({
      enabled: false,
      monthlyBudgetUsd: 50,
    });
    expect(loadUsageBudget()).toEqual(USAGE_BUDGET_DEFAULT);
  });

  it("stores the switch and amount together and notifies this window", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeUsageBudget(listener);

    saveUsageBudget({ enabled: true, monthlyBudgetUsd: 25.5 });

    expect(loadUsageBudget()).toEqual({
      enabled: true,
      monthlyBudgetUsd: 25.5,
    });
    expect(JSON.parse(localStorage.getItem(USAGE_BUDGET_KEY) ?? "")).toEqual({
      enabled: true,
      monthlyBudgetUsd: 25.5,
    });
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("rounds the amount to cents", () => {
    expect(saveUsageBudget({ enabled: true, monthlyBudgetUsd: 19.999 })).toEqual(
      { enabled: true, monthlyBudgetUsd: 20 },
    );
  });

  it("rejects amounts that are not positive finite numbers", () => {
    for (const value of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "10"]) {
      expect(normalizeMonthlyBudgetUsd(value)).toBeNull();
    }
    expect(normalizeMonthlyBudgetUsd(0.01)).toBe(0.01);
    expect(normalizeMonthlyBudgetUsd(1_000_000)).toBe(1_000_000);
    expect(normalizeMonthlyBudgetUsd(1_000_001)).toBeNull();
  });

  it("falls back to the default when storage holds a bad payload", () => {
    localStorage.setItem(USAGE_BUDGET_KEY, "{not json");
    expect(loadUsageBudget()).toEqual(USAGE_BUDGET_DEFAULT);

    localStorage.setItem(
      USAGE_BUDGET_KEY,
      JSON.stringify({ enabled: true, monthlyBudgetUsd: -4 }),
    );
    expect(loadUsageBudget()).toEqual({
      enabled: true,
      monthlyBudgetUsd: USAGE_BUDGET_DEFAULT.monthlyBudgetUsd,
    });
  });
});
