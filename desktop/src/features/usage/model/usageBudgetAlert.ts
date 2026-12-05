import { useEffect, useState } from "react";
import { summarizeCosts, type CostSummary } from "./usageCost";
import { usageQueryModels } from "./usageApi";

/** Deterministic dollars; currency formatting stays out of exports and tests. */
export function formatBudgetUsd(value: number): string {
  return `$${value.toFixed(2)}`;
}

/** Local midnight on the first of the month through `now`. */
export function monthToDateRange(now: number): { from: number; to: number } {
  const date = new Date(now);
  return {
    from: new Date(date.getFullYear(), date.getMonth(), 1).getTime(),
    to: now,
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Estimated listed spend for the current calendar month, read only while the
 * budget alert is enabled. Provider-reported spend is not included here.
 */
export function useMonthToDateCost(enabled: boolean, refreshKey = 0) {
  const [summary, setSummary] = useState<CostSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) {
      setSummary(null);
      setError(null);
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    usageQueryModels(monthToDateRange(Date.now()))
      .then((rows) => {
        if (!alive) return;
        setSummary(summarizeCosts(rows));
        setError(null);
      })
      .catch((failure: unknown) => {
        if (!alive) return;
        setSummary(null);
        setError(messageOf(failure));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [enabled, refreshKey]);

  return { summary, loading, error };
}
