import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchPiUsage,
  type PiUsageAgent,
  type PiUsageProvider,
} from "../../providers/model/piUsage";
import {
  RATE_LIMIT_MIN_REFETCH_MS,
  type ProviderRateLimits,
} from "../../providers/model/rateLimits";

export const PI_QUOTA_AGENTS = ["pi", "omp"] as const;
export const PI_UPSTREAMS = ["anthropic", "openai-codex"] as const;

export const PI_UPSTREAM_LABELS: Record<PiUsageProvider, string> = {
  anthropic: "Anthropic",
  "openai-codex": "OpenAI Codex",
};

export type PiQuotaKey = `${PiUsageAgent}:${PiUsageProvider}`;

export type PiQuotaSeries = {
  key: PiQuotaKey;
  agent: PiUsageAgent;
  provider: PiUsageProvider;
};

export function piQuotaKey(
  agent: PiUsageAgent,
  provider: PiUsageProvider,
): PiQuotaKey {
  return `${agent}:${provider}`;
}

export const PI_QUOTA_SERIES: readonly PiQuotaSeries[] = [
  { key: "pi:anthropic", agent: "pi", provider: "anthropic" },
  { key: "pi:openai-codex", agent: "pi", provider: "openai-codex" },
  { key: "omp:anthropic", agent: "omp", provider: "anthropic" },
  { key: "omp:openai-codex", agent: "omp", provider: "openai-codex" },
];

export const PI_QUOTA_KEYS: readonly PiQuotaKey[] = PI_QUOTA_SERIES.map(
  (entry) => entry.key,
);

export type PiQuota = Record<PiQuotaKey, ProviderRateLimits | null>;

const EMPTY: PiQuota = {
  "pi:anthropic": null,
  "pi:openai-codex": null,
  "omp:anthropic": null,
  "omp:openai-codex": null,
};

/** Every flavor reads its own agent store's OAuth credentials in the host. */
export function usePiQuota(enabled = true) {
  const [usage, setUsage] = useState<PiQuota>(EMPTY);
  const [refreshing, setRefreshing] = useState(false);
  const lastFetchAt = useRef(0);
  const inflight = useRef<Promise<unknown> | null>(null);

  const load = useCallback(
    (force = false) => {
      if (!enabled) return Promise.resolve();
      if (inflight.current) return inflight.current;
      if (
        !force &&
        Date.now() - lastFetchAt.current < RATE_LIMIT_MIN_REFETCH_MS
      ) {
        return Promise.resolve();
      }
      setRefreshing(true);
      const run = Promise.allSettled(
        PI_QUOTA_SERIES.map((entry) =>
          fetchPiUsage(entry.provider, entry.agent).then((limits) => ({
            key: entry.key,
            limits,
          })),
        ),
      )
        .then((results) => {
          setUsage((current) => {
            const next = { ...current };
            for (const result of results) {
              if (result.status === "fulfilled") {
                next[result.value.key] = result.value.limits;
              }
            }
            return next;
          });
        })
        .finally(() => {
          lastFetchAt.current = Date.now();
          inflight.current = null;
          setRefreshing(false);
        });
      inflight.current = run;
      return run;
    },
    [enabled],
  );

  useEffect(() => {
    void load();
  }, [load]);

  return { usage, refreshing, refresh: () => void load(true) };
}
