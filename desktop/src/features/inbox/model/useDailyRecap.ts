import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  localTzOffsetMinutes,
  usageQueryBreakdown,
  usageQueryModels,
  usageQueryTop,
  type BreakdownRow,
  type ModelRow,
  type UsageTotals,
} from "../../usage/model/usageApi";
import { sumTotals } from "../../usage/model/usageAnalytics";
import {
  getAllRateLimits,
  subscribeRateLimits,
} from "../../providers/model/rateLimitsCache";
import {
  buildDailyRecap,
  recapWindows,
  type DailyRecap,
  type RecapDayUsage,
} from "./dailyRecap";

type FetchedRecap = {
  now: number;
  today: RecapDayUsage;
  yesterdaySoFar: UsageTotals | null;
  yesterday: { totals: UsageTotals; models: ModelRow[] } | null;
};

function rows<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/**
 * Today's recap from the local usage ledger, yesterday's baseline, and the
 * provider-reported quota snapshots. Rereads when `refreshToken` changes.
 */
export function useDailyRecap(refreshToken: number): {
  recap: DailyRecap | null;
  loading: boolean;
} {
  const snapshots = useSyncExternalStore(
    subscribeRateLimits,
    getAllRateLimits,
    getAllRateLimits,
  );
  const [fetched, setFetched] = useState<FetchedRecap | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const now = new Date();
    const { todayFrom, yesterdayFrom, yesterdayTo } = recapWindows(now);
    const tzOffsetMinutes = localTzOffsetMinutes(now);
    const todayFilter = { from: todayFrom, to: null };
    const yesterdaySoFarFilter = { from: yesterdayFrom, to: yesterdayTo };
    const yesterdayFilter = { from: yesterdayFrom, to: todayFrom };
    let live = true;
    setLoading(true);
    Promise.all([
      usageQueryBreakdown(todayFilter, "provider", tzOffsetMinutes),
      usageQueryTop(todayFilter, "sessions", 1_000),
      usageQueryTop(todayFilter, "projects", 5),
      usageQueryModels(todayFilter),
      usageQueryBreakdown(yesterdaySoFarFilter, "provider", tzOffsetMinutes),
      usageQueryBreakdown(yesterdayFilter, "provider", tzOffsetMinutes),
      usageQueryModels(yesterdayFilter),
    ])
      .then(([todayRows, sessions, projects, todayModels, beforeRows, yesterdayRows, yesterdayModels]) => {
        if (!live) return;
        const breakdown = rows<BreakdownRow>(todayRows);
        const chats = rows<{ totals?: UsageTotals }>(sessions).filter(
          (row) => (row.totals?.turns ?? 0) > 0,
        ).length;
        setFetched({
          now: now.getTime(),
          today: {
            totals: sumTotals(breakdown.map((row) => row.totals)),
            projects: rows<RecapDayUsage["projects"][number]>(projects),
            models: rows<ModelRow>(todayModels),
            chats,
            durationMs: breakdown.reduce(
              (total, row) => total + (row.durationMs ?? 0),
              0,
            ),
          },
          yesterdaySoFar: sumTotals(
            rows<BreakdownRow>(beforeRows).map((row) => row.totals),
          ),
          yesterday: {
            totals: sumTotals(
              rows<BreakdownRow>(yesterdayRows).map((row) => row.totals),
            ),
            models: rows<ModelRow>(yesterdayModels),
          },
        });
      })
      .catch(() => {
        if (live) setFetched(null);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [refreshToken]);

  const recap = useMemo(() => {
    if (!fetched) return null;
    return buildDailyRecap({
      now: fetched.now,
      today: fetched.today,
      yesterdaySoFar: fetched.yesterdaySoFar,
      yesterday: fetched.yesterday,
      quota: Object.values(snapshots),
    });
  }, [fetched, snapshots]);

  return { recap, loading };
}
