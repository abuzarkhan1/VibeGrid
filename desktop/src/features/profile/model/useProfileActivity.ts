import { useCallback, useEffect, useRef, useState } from "react";
import {
  localTzOffsetMinutes,
  usageBackfillStatus,
  usageQueryBreakdown,
  usageQueryHeatmap,
  usageQueryModelSeries,
  usageQueryModels,
  type BreakdownRow,
  type HeatmapCell,
  type ModelRow,
  type ModelSeriesRow,
} from "../../usage/model/usageApi";
import { rangeWindow } from "../../usage/model/usageAnalytics";

type ProfileActivity = {
  days: BreakdownRow[];
  hours: HeatmapCell[];
  models: ModelRow[];
  recentModels: ModelSeriesRow[];
};

const EMPTY: ProfileActivity = { days: [], hours: [], models: [], recentModels: [] };
const BACKFILL_POLL_MS = 1_500;

export function useProfileActivity() {
  const [windows] = useState(() => ({
    year: rangeWindow("all"),
    recent: rangeWindow("30d"),
  }));
  const [activity, setActivity] = useState(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    const offset = localTzOffsetMinutes();
    const { year, recent } = windows;
    setLoading(true);
    try {
      const [days, hours, models, recentModels] = await Promise.all([
        usageQueryBreakdown({}, "day", offset),
        usageQueryHeatmap(
          { from: new Date(`${year.fromDate}T00:00:00`).getTime() },
          offset,
          "hour",
          "total",
        ),
        usageQueryModels({}),
        usageQueryModelSeries({ from: recent.from, to: recent.to }, offset, "day"),
      ]);
      if (request.current !== id) return;
      setActivity({ days, hours, models, recentModels });
      setError(null);
    } catch (failure) {
      if (request.current !== id) return;
      setError(failure instanceof Error ? failure.message : String(failure));
    }
    setLoading(false);
  }, [windows]);

  useEffect(() => {
    let timer: number | undefined;
    let disposed = false;
    const poll = async (waiting: boolean) => {
      const status = await usageBackfillStatus().catch(() => null);
      if (disposed) return;
      if (status?.state === "running") {
        timer = window.setTimeout(() => void poll(true), BACKFILL_POLL_MS);
      } else if (waiting) {
        void load();
      }
    };
    void load();
    void poll(false);
    return () => {
      disposed = true;
      request.current++;
      window.clearTimeout(timer);
    };
  }, [load]);

  return { ...activity, windows, loading, error, reload: load };
}
