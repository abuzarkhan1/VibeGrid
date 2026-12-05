import { useEffect, useRef, useState } from "react";
import {
  accountUsageKey,
  type AccountUsage,
} from "../../providers/model/accountUsage";
import {
  formatWindowLabel,
  RATE_LIMIT_POLL_MS,
  type ProviderRateLimits,
} from "../../providers/model/rateLimits";
import {
  providerAccounts,
  PROVIDER_ACCOUNT_PROVIDERS,
  type ProviderAccountProvider,
} from "../../providers/model/providerAccounts";
import { PI_QUOTA_SERIES, type PiQuota } from "./piQuota";
import { providerLabel } from "./providerCapabilities";
import type { HermesQuota } from "./quotaSources";
import {
  quotaQuerySeries,
  quotaRecordSnapshots,
  type QuotaPoint,
  type QuotaSeriesFilter,
  type QuotaSnapshotInput,
  type QuotaWindowInput,
} from "./usageApi";

export type QuotaSnapshotSources = {
  accountUsage: AccountUsage["usage"];
  opencode?: ProviderRateLimits | null;
  pi: PiQuota;
  hermes?: HermesQuota | null;
  now: number;
};

/**
 * Live readings shaped for `quota_record_snapshots`. Status-less, errored and
 * already-reset windows are dropped so the trend never shows a stale sample.
 */
export function quotaSnapshotInputs(
  sources: QuotaSnapshotSources,
): QuotaSnapshotInput[] {
  const inputs: QuotaSnapshotInput[] = [];
  const push = (
    provider: string,
    accountId: string,
    limits: ProviderRateLimits | null | undefined,
  ) => {
    if (!limits || limits.status !== "ok") return;
    const windows = rateLimitWindows(limits).filter(
      (window) => window.resetsAt == null || window.resetsAt > sources.now,
    );
    if (windows.length === 0) return;
    inputs.push({
      provider,
      accountId,
      source: "provider-api",
      capturedAt: limits.updatedAt > 0 ? limits.updatedAt : sources.now,
      windows,
    });
  };
  for (const provider of PROVIDER_ACCOUNT_PROVIDERS) {
    for (const account of providerAccounts(provider)) {
      push(
        provider,
        account.id,
        sources.accountUsage[accountUsageKey(account)],
      );
    }
  }
  push("opencode", "default", sources.opencode);
  for (const series of PI_QUOTA_SERIES) {
    push(series.agent, series.provider, sources.pi[series.key]);
  }
  const hermes = sources.hermes;
  if (hermes?.status === "ok") {
    const windows = hermes.windows
      .filter((window) => window.resetsAt == null || window.resetsAt > sources.now)
      .map((window) => ({
        key: window.label,
        minutes: null,
        usedPercent: window.usedPercent,
        resetsAt: window.resetsAt,
      }));
    if (windows.length > 0) {
      inputs.push({
        provider: "hermes",
        accountId: "default",
        source: "provider-api",
        capturedAt: hermes.fetchedAt,
        windows,
      });
    }
  }
  return inputs;
}

function rateLimitWindows(limits: ProviderRateLimits): QuotaWindowInput[] {
  return (
    [
      ["session", limits.session],
      ["weekly", limits.weekly],
      ["monthly", limits.monthly],
    ] as const
  ).flatMap(([key, window]) =>
    window
      ? [
          {
            key,
            minutes: window.windowMinutes,
            usedPercent: window.usedPercent,
            resetsAt: window.resetsAt,
          },
        ]
      : [],
  );
}

export type QuotaSeriesOption = {
  provider: string;
  accountId: string;
  windowKey: string;
  label: string;
};

export function quotaSeriesOptions(
  inputs: QuotaSnapshotInput[],
): QuotaSeriesOption[] {
  const seen = new Set<string>();
  const options: QuotaSeriesOption[] = [];
  for (const input of inputs) {
    for (const window of input.windows) {
      const id = `${input.provider}\u0000${input.accountId}\u0000${window.key}`;
      if (seen.has(id)) continue;
      seen.add(id);
      options.push({
        provider: input.provider,
        accountId: input.accountId,
        windowKey: window.key,
        label: seriesLabel(input.provider, input.accountId, window),
      });
    }
  }
  return options;
}

function seriesLabel(
  provider: string,
  accountId: string,
  window: QuotaWindowInput,
): string {
  return [
    providerLabel(provider),
    accountLabel(provider, accountId),
    window.minutes != null
      ? formatWindowLabel(window.minutes)
      : window.key,
  ]
    .filter(Boolean)
    .join(" · ");
}

function accountLabel(provider: string, accountId: string): string | null {
  if (provider === "pi" || provider === "omp") {
    return accountId === "anthropic" ? "Anthropic" : accountId === "openai-codex" ? "OpenAI Codex" : "Legacy upstream (unknown)";
  }
  if (!isAccountProvider(provider)) return null;
  return (
    providerAccounts(provider).find((account) => account.id === accountId)
      ?.label ?? accountId
  );
}

function isAccountProvider(
  provider: string,
): provider is ProviderAccountProvider {
  return (PROVIDER_ACCOUNT_PROVIDERS as readonly string[]).includes(provider);
}

/**
 * Samples the current readings into `quota_snapshots` whenever they change.
 * Returns a counter that grows when rows were actually inserted, so a trend
 * query can include the fresh point.
 */
export function useQuotaRecorder(
  inputs: QuotaSnapshotInput[],
  enabled = true,
): number {
  const [version, setVersion] = useState(0);
  const signature = inputs.length > 0 ? JSON.stringify(inputs) : "";
  const inputsRef = useRef(inputs);
  inputsRef.current = inputs;
  useEffect(() => {
    if (!enabled || signature === "") return;
    let cancelled = false;
    quotaRecordSnapshots(inputsRef.current)
      .then((inserted) => {
        if (!cancelled && inserted > 0) setVersion((value) => value + 1);
      })
      .catch(() => {
        // History is an additive surface; a failed sample must not break the page.
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, signature]);
  return version;
}

/**
 * Bucket-max downsampling for the trend line: every bucket keeps its highest
 * used percentage, so spikes survive a long history.
 */
export function downsampleQuotaSeries(
  points: QuotaPoint[],
  maxPoints = 120,
): QuotaPoint[] {
  if (points.length <= maxPoints || maxPoints < 1) return points;
  const first = points[0].capturedAt;
  const span = points[points.length - 1].capturedAt - first;
  if (span <= 0) return points.slice(0, maxPoints);
  const step = span / maxPoints;
  const buckets: (QuotaPoint | undefined)[] = new Array(maxPoints);
  for (const point of points) {
    const index = Math.min(
      maxPoints - 1,
      Math.floor((point.capturedAt - first) / step),
    );
    const current = buckets[index];
    if (!current || point.usedPercent >= current.usedPercent) {
      buckets[index] = point;
    }
  }
  return buckets.filter((point): point is QuotaPoint => point != null);
}

export type QuotaSeriesState = {
  points: QuotaPoint[];
  loading: boolean;
  error: string | null;
};

export function useQuotaSeries(
  filter: QuotaSeriesFilter | null,
  version = 0,
): QuotaSeriesState {
  const [points, setPoints] = useState<QuotaPoint[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const filterKey = filter ? JSON.stringify(filter) : "";
  useEffect(() => {
    const current =
      filterKey === "" ? null : (JSON.parse(filterKey) as QuotaSeriesFilter);
    if (!current) {
      setPoints([]);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    quotaQuerySeries(current)
      .then((rows) => {
        if (cancelled) return;
        setPoints(rows);
        setError(null);
      })
      .catch((cause) => {
        if (cancelled) return;
        setPoints([]);
        setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filterKey, version]);
  return { points, loading, error };
}

/** One shared quota refresh loop; skips ticks while the window is hidden. */
export function useQuotaPoller(
  refresh: () => void,
  enabled = true,
  intervalMs = RATE_LIMIT_POLL_MS,
): void {
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    if (!enabled) return;
    const tick = () => {
      if (document.visibilityState === "visible") refreshRef.current();
    };
    const timer = window.setInterval(tick, intervalMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [enabled, intervalMs]);
}
