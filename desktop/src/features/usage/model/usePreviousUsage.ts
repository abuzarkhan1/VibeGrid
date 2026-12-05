import { useEffect, useMemo, useState } from "react";
import { sumTotals, type UsageRange } from "./usageAnalytics";
import {
  usageQueryBreakdown,
  usageQueryModels,
  type UsageFilter,
  type UsageTotals,
} from "./usageApi";
import { summarizeCosts, type CostSummary } from "./usageCost";
import { previousRangeWindow } from "./usageComparison";

export type PreviousUsage = {
  totals: UsageTotals | null;
  cost: CostSummary | null;
  durationMs: number | null;
  loading: boolean;
  error: string | null;
};

const EMPTY: PreviousUsage = {
  totals: null,
  cost: null,
  durationMs: null,
  loading: false,
  error: null,
};

/**
 * Baseline for the KPI deltas: the same filters over the equal-length period
 * before the selected range. All time has no baseline and reports nulls, so
 * the UI renders an em dash instead of inventing a comparison.
 */
export function usePreviousUsage({
  range,
  anchor,
  provider,
  model,
  tzOffsetMinutes,
  customFrom,
  customTo,
}: {
  range: UsageRange;
  anchor: Date;
  provider: string;
  model: string;
  tzOffsetMinutes: number;
  customFrom?: number | null;
  customTo?: number | null;
}): PreviousUsage {
  const window = useMemo(
    () => previousRangeWindow(range, anchor, customFrom, customTo),
    [range, anchor, customFrom, customTo],
  );
  const [state, setState] = useState<PreviousUsage>(EMPTY);

  useEffect(() => {
    if (!window) {
      setState(EMPTY);
      return;
    }
    const filters: UsageFilter = {
      providers: provider === "all" ? [] : [provider],
      models: model === "all" ? [] : [model],
      from: window.from,
      to: window.to,
    };
    let live = true;
    setState((current) => ({ ...current, loading: true, error: null }));
    Promise.all([
      usageQueryBreakdown(filters, "provider", tzOffsetMinutes),
      usageQueryModels(filters),
    ])
      .then(([rows, models]) => {
        if (!live) return;
        const totalDurationMs = rows.reduce(
          (acc, row) => acc + (row.durationMs ?? 0),
          0,
        );
        setState({
          totals: sumTotals(rows.map((row) => row.totals)),
          cost: summarizeCosts(models),
          durationMs: totalDurationMs > 0 ? totalDurationMs : null,
          loading: false,
          error: null,
        });
      })
      .catch((error: unknown) => {
        if (!live) return;
        setState({
          totals: null,
          cost: null,
          durationMs: null,
          loading: false,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    return () => {
      live = false;
    };
  }, [window, provider, model, tzOffsetMinutes]);

  return state;
}
