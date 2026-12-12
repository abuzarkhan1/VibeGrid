import { useCallback, useEffect, useRef, useState } from "react";
import {
  usageBackfillStatus,
  usageClearHistory,
  usageQueryBreakdown,
  usageQueryHeatmap,
  usageQueryModelSeries,
  usageQueryModels,
  usageQueryTop,
  usageQueryTurns,
  type BackfillStatus,
  type BreakdownRow,
  type HeatmapCell,
  type ModelRow,
  type ModelSeriesRow,
  type TopRow,
  type TurnUsageRow,
  type UsageFilter,
} from "./usageApi";

export type SeriesGranularity = "day" | "week" | "month";

export type UsageSnapshot = {
  providerRows: BreakdownRow[];
  seriesRows: BreakdownRow[];
  modelRows: ModelRow[];
  costRows: ModelSeriesRow[];
  topSessions: TopRow[];
  topProjects: TopRow[];
  dayCells: HeatmapCell[];
  hourCells: HeatmapCell[];
  turnRows: TurnUsageRow[];
};

export type UsageOptions = {
  providers: string[];
  models: { id: string; provider: string | null }[];
};

const EMPTY_SNAPSHOT: UsageSnapshot = {
  providerRows: [],
  seriesRows: [],
  modelRows: [],
  costRows: [],
  topSessions: [],
  topProjects: [],
  dayCells: [],
  hourCells: [],
  turnRows: [],
};

const EMPTY_OPTIONS: UsageOptions = { providers: [], models: [] };

const TOP_LIMIT = 25;
const BACKFILL_POLL_MS = 1_500;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Aggregated, filtered usage for the page. The Rust side summarizes before
 * the payload crosses IPC; this hook only keeps the latest request visible
 * and skips stale responses.
 */
export function useUsageData({
  filters,
  heatmapFilters = filters,
  granularity,
  tzOffsetMinutes,
}: {
  filters: UsageFilter;
  /** The activity calendar is a fixed year window, independent of the range. */
  heatmapFilters?: UsageFilter;
  granularity: SeriesGranularity;
  tzOffsetMinutes: number;
}) {
  const queryKey = JSON.stringify([
    filters,
    heatmapFilters,
    granularity,
    tzOffsetMinutes,
  ]);
  const [result, setResult] = useState<{
    key: string;
    snapshot: UsageSnapshot;
    loading: boolean;
    error: string | null;
  }>({ key: queryKey, snapshot: EMPTY_SNAPSHOT, loading: true, error: null });
  const [options, setOptions] = useState<UsageOptions>(EMPTY_OPTIONS);
  const [dataSince, setDataSince] = useState<string | null>(null);
  const [optionsReady, setOptionsReady] = useState(false);
  const [backfill, setBackfill] = useState<BackfillStatus | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setResult((current) => ({
      key: queryKey,
      snapshot: current.key === queryKey ? current.snapshot : EMPTY_SNAPSHOT,
      loading: true,
      error: null,
    }));
    try {
      const [providerRows, seriesRows, modelRows, topSessions, topProjects, dayCells, hourCells, costRows, turnRows] = await Promise.all([
        usageQueryBreakdown(filters, "provider", tzOffsetMinutes),
        usageQueryBreakdown(filters, granularity, tzOffsetMinutes),
        usageQueryModels(filters),
        usageQueryTop(filters, "sessions", TOP_LIMIT),
        usageQueryTop(filters, "projects", TOP_LIMIT),
        usageQueryHeatmap(heatmapFilters, tzOffsetMinutes, "day", "total"),
        usageQueryHeatmap(heatmapFilters, tzOffsetMinutes, "hour", "total"),
        usageQueryModelSeries(filters, tzOffsetMinutes, granularity),
        usageQueryTurns(filters, 200),
      ]);
      if (requestId.current !== id) return;
      setResult({
        key: queryKey,
        snapshot: { providerRows, seriesRows, modelRows, topSessions, topProjects, dayCells, hourCells, costRows, turnRows },
        loading: false,
        error: null,
      });
    } catch (error) {
      if (requestId.current !== id) return;
      setResult((current) => ({ ...current, loading: false, error: messageOf(error) }));
    }
  }, [filters, heatmapFilters, granularity, tzOffsetMinutes, queryKey]);

  const loadOptions = useCallback(async () => {
    const [models, days] = await Promise.allSettled([
      usageQueryBreakdown({}, "model", tzOffsetMinutes),
      usageQueryBreakdown({}, "day", tzOffsetMinutes),
    ]);
    if (models.status === "fulfilled") {
      const providers = new Set<string>();
      const entries: UsageOptions["models"] = [];
      for (const row of models.value) {
        const provider = row.provider ?? row.modelId ?? row.key;
        providers.add(provider);
        entries.push({
          id: row.modelId ?? row.key,
          provider: row.provider ?? null,
        });
      }
      setOptions({
        providers: [...providers].sort((left, right) =>
          left.localeCompare(right),
        ),
        models: entries.sort((left, right) => left.id.localeCompare(right.id)),
      });
    }
    // A failed read keeps the previous earliest day instead of claiming the
    // history is empty.
    if (days.status === "fulfilled") {
      setDataSince(days.value[0]?.key ?? null);
    }
    setOptionsReady(true);
  }, [tzOffsetMinutes]);

  const refresh = useCallback(async () => {
    await Promise.allSettled([load(), loadOptions()]);
  }, [load, loadOptions]);

  const clearHistory = useCallback(async () => {
    await usageClearHistory();
    await refresh();
    setBackfill(await usageBackfillStatus());
  }, [refresh]);

  useEffect(() => {
    void load();
    void loadOptions();
    return () => { requestId.current++; };
  }, [load, loadOptions]);

  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  useEffect(() => {
    let disposed = false;
    let timer: number | undefined;
    let previousState: string | null = null;
    const poll = async () => {
      try {
        const status = await usageBackfillStatus();
        if (disposed) return;
        setBackfill(status);
        const finished =
          previousState === "running" &&
          (status.state === "complete" || status.state === "failed");
        previousState = status.state;
        if (status.state === "running") {
          timer = window.setTimeout(poll, BACKFILL_POLL_MS);
        } else if (finished) {
          void refreshRef.current();
        }
      } catch {
        // A failed status read should not block the page; data still loads.
      }
    };
    void poll();
    return () => {
      disposed = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, []);

  const current = result.key === queryKey;
  const snapshot = current ? result.snapshot : EMPTY_SNAPSHOT;
  return {
    ...snapshot,
    ready: snapshot !== EMPTY_SNAPSHOT,
    options,
    optionsReady,
    dataSince,
    backfill,
    loading: !current || result.loading,
    error: current ? result.error : null,
    refresh,
    clearHistory,
  };
}
