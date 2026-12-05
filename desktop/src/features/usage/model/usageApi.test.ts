import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import {
  localTzOffsetMinutes,
  quotaQuerySeries,
  quotaRecordSnapshots,
  usageBackfillStatus,
  usageClearHistory,
  usageQueryBreakdown,
  usageQueryHeatmap,
  usageQueryModels,
  usageQueryTop,
  type QuotaSnapshotInput,
  type UsageFilter,
} from "./usageApi";

const filter: UsageFilter = {
  providers: ["claude"],
  models: [],
  from: 1,
  to: 2,
};

beforeEach(() => invoke.mockReset());

describe("usage API", () => {
  it("sends the local UTC offset, not the browser's inverted one", () => {
    const getTimezoneOffset = vi
      .spyOn(Date.prototype, "getTimezoneOffset")
      .mockReturnValue(-330);
    expect(localTzOffsetMinutes(new Date(0))).toBe(330);
    getTimezoneOffset.mockRestore();
  });

  it("queries the heatmap with camelCase arguments", async () => {
    invoke.mockResolvedValue([]);
    await usageQueryHeatmap(filter, 330, "hour", "turns");
    expect(invoke).toHaveBeenCalledWith("usage_query_heatmap", {
      filters: filter,
      tzOffsetMinutes: 330,
      bucket: "hour",
      metric: "turns",
    });
  });

  it("queries breakdowns and top rows", async () => {
    invoke.mockResolvedValue([]);
    await usageQueryBreakdown(filter, "day", 330);
    expect(invoke).toHaveBeenLastCalledWith("usage_query_breakdown", {
      filters: filter,
      groupBy: "day",
      tzOffsetMinutes: 330,
    });
    await usageQueryTop(filter, "projects", 5);
    expect(invoke).toHaveBeenLastCalledWith("usage_query_top", {
      filters: filter,
      kind: "projects",
      limit: 5,
    });
    await usageQueryModels(filter);
    expect(invoke).toHaveBeenLastCalledWith("usage_query_models", { filters: filter });
  });

  it("reads backfill state and clears history", async () => {
    invoke.mockResolvedValueOnce({ state: "complete", processed: 3, total: 3 });
    expect(await usageBackfillStatus()).toMatchObject({ state: "complete" });
    invoke.mockResolvedValueOnce(7);
    expect(await usageClearHistory()).toBe(7);
    expect(invoke).toHaveBeenLastCalledWith("usage_clear_history");
  });

  it("records quota snapshots and queries one series", async () => {
    const snapshots: QuotaSnapshotInput[] = [
      {
        provider: "claude",
        accountId: "default",
        source: "provider-api",
        capturedAt: 1,
        windows: [
          { key: "session", minutes: 300, usedPercent: 10, resetsAt: null },
        ],
      },
    ];
    invoke.mockResolvedValueOnce(3);
    expect(await quotaRecordSnapshots(snapshots)).toBe(3);
    expect(invoke).toHaveBeenLastCalledWith("quota_record_snapshots", {
      snapshots,
    });

    const filter = {
      provider: "claude",
      accountId: "default",
      windowKey: "session",
      from: null,
      to: null,
    };
    invoke.mockResolvedValueOnce([
      { capturedAt: 1, usedPercent: 10, resetsAt: null },
    ]);
    expect(await quotaQuerySeries(filter)).toHaveLength(1);
    expect(invoke).toHaveBeenLastCalledWith("quota_query_series", { filter });
  });
});
