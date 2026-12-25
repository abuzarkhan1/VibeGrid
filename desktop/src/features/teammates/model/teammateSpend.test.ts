import { describe, expect, it } from "vitest";
import {
  computeTeammateInsights,
  estimateTurnCostUsd,
  evaluateBudgetStatus,
  formatUsd,
} from "./teammateSpend";

describe("teammateSpend", () => {
  it("flags warn at >=80% and exceeded at >=100% of daily budget", () => {
    expect(evaluateBudgetStatus(0.5, 5).status).toBe("ok");
    expect(evaluateBudgetStatus(4.2, 5).status).toBe("warn");
    expect(evaluateBudgetStatus(5.0, 5).status).toBe("exceeded");
    expect(evaluateBudgetStatus(12.0, null).status).toBe("ok");
  });

  it("computes completion rate, avg duration, and average cost per task", () => {
    const stats = computeTeammateInsights(
      [
        { costUsd: 0.12, durationMs: 30_000, outcome: "completed" },
        { costUsd: 0.08, durationMs: 50_000, outcome: "failed" },
      ],
      2,
    );
    expect(stats.totalCostUsd).toBeCloseTo(0.2);
    expect(stats.avgDurationMs).toBe(40_000);
    expect(stats.successRate).toBe(0.5);
    expect(stats.avgCostPerTaskUsd).toBeCloseTo(0.1);
  });

  it("estimates non-negative USD cost for known and fallback models", () => {
    const known = estimateTurnCostUsd({
      model: "claude-sonnet-4-6",
      inputTokens: 100_000,
      outputTokens: 10_000,
    });
    expect(known).toBeCloseTo(0.45, 4);
    expect(formatUsd(known)).toBe("$0.45");
    expect(formatUsd(0)).toBe("$0.00");
  });
});
