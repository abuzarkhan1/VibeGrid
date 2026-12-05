import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { asRecord } from "../../../integrations/harness/providers/codex/codexProtocol";
import { RATE_LIMIT_MIN_REFETCH_MS } from "../../providers/model/rateLimits";

export type FxCreditsStatus = "ok" | "unavailable" | "error";

export type FxCredits = {
  status: FxCreditsStatus;
  balanceUsd: number | null;
  totalUsedUsd: number | null;
  error: string | null;
};

export type HermesQuotaWindow = {
  label: string;
  usedPercent: number;
  resetsAt: number | null;
  detail: string | null;
};

export type HermesQuota = {
  status: FxCreditsStatus;
  title: string | null;
  plan: string | null;
  windows: HermesQuotaWindow[];
  details: string[];
  error: string | null;
  fetchedAt: number;
};

const FX_UNEXPECTED = "The fx credits response was unexpected.";
const HERMES_UNEXPECTED = "The Hermes usage response was unexpected.";
const FX_TRANSPORT = "Could not fetch fx credits. Try refreshing.";
const HERMES_TRANSPORT = "Could not run the Hermes usage command. Try refreshing.";

export async function fetchFxCredits(): Promise<FxCredits> {
  try {
    return parseFxCredits(await invoke<unknown>("fetch_fx_credits"));
  } catch {
    return fxError(FX_TRANSPORT);
  }
}

export async function fetchHermesUsage(): Promise<HermesQuota> {
  try {
    return parseHermesUsage(await invoke<unknown>("fetch_hermes_usage"));
  } catch {
    return hermesError(HERMES_TRANSPORT);
  }
}

export function parseFxCredits(value: unknown): FxCredits {
  const rec = asRecord(value);
  if (!rec) return fxError(FX_UNEXPECTED);
  if (rec.status === "unavailable") {
    return {
      ...fxError(
        message(rec.error) ??
          "The Vercel AI Gateway key is not authorized for credits.",
      ),
      status: "unavailable",
    };
  }
  if (rec.status === "error") {
    return fxError(message(rec.error) ?? FX_TRANSPORT);
  }
  const balanceUsd = usdAmount(rec.balanceUsd);
  const totalUsedUsd = usdAmount(rec.totalUsedUsd);
  if (rec.status !== "ok" || balanceUsd == null || totalUsedUsd == null) {
    return fxError(FX_UNEXPECTED);
  }
  return { status: "ok", balanceUsd, totalUsedUsd, error: null };
}

export function parseHermesUsage(
  value: unknown,
  fetchedAt = Date.now(),
): HermesQuota {
  const rec = asRecord(value);
  if (!rec) return hermesError(HERMES_UNEXPECTED, fetchedAt);
  if (rec.status === "unavailable") {
    return {
      ...hermesError(
        message(rec.error) ?? "Hermes usage is not available.",
        fetchedAt,
      ),
      status: "unavailable",
    };
  }
  if (rec.status === "error") {
    return hermesError(message(rec.error) ?? HERMES_TRANSPORT, fetchedAt);
  }
  if (rec.status !== "ok") return hermesError(HERMES_UNEXPECTED, fetchedAt);
  const windows = Array.isArray(rec.windows)
    ? rec.windows
        .map(parseHermesWindow)
        .filter((window): window is HermesQuotaWindow => window != null)
    : [];
  if (windows.length === 0) {
    return hermesError("The Hermes usage response had no windows.", fetchedAt);
  }
  return {
    status: "ok",
    title: message(rec.title),
    plan: message(rec.plan),
    windows,
    details: Array.isArray(rec.details)
      ? rec.details.filter(
          (detail): detail is string =>
            typeof detail === "string" && detail.trim() !== "",
        )
      : [],
    error: null,
    fetchedAt,
  };
}

function parseHermesWindow(raw: unknown): HermesQuotaWindow | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const label = message(rec.label);
  const usedPercent = rec.usedPercent;
  if (
    !label ||
    typeof usedPercent !== "number" ||
    !Number.isFinite(usedPercent) ||
    usedPercent < 0 ||
    usedPercent > 100
  ) {
    return null;
  }
  let resetsAt: number | null = null;
  if (rec.resetsAt != null) {
    if (
      typeof rec.resetsAt !== "number" ||
      !Number.isFinite(rec.resetsAt) ||
      rec.resetsAt <= 0
    ) {
      return null;
    }
    resetsAt = rec.resetsAt;
  }
  return { label, usedPercent, resetsAt, detail: message(rec.detail) };
}

function fxError(error: string): FxCredits {
  return { status: "error", balanceUsd: null, totalUsedUsd: null, error };
}

function hermesError(error: string, fetchedAt = Date.now()): HermesQuota {
  return {
    status: "error",
    title: null,
    plan: null,
    windows: [],
    details: [],
    error,
    fetchedAt,
  };
}

function usdAmount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function message(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

export type ExtraQuotaSources = {
  fx: FxCredits | null;
  hermes: HermesQuota | null;
};

const EMPTY: ExtraQuotaSources = { fx: null, hermes: null };

/** fx credits and Hermes quota, both fetched by the host process. */
export function useExtraQuotaSources(enabled = true) {
  const [sources, setSources] = useState<ExtraQuotaSources>(EMPTY);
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
      const run = Promise.allSettled([fetchFxCredits(), fetchHermesUsage()])
        .then(([fx, hermes]) => {
          setSources((current) => ({
            fx: fx.status === "fulfilled" ? fx.value : current.fx,
            hermes: hermes.status === "fulfilled" ? hermes.value : current.hermes,
          }));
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

  return { ...sources, refreshing, refresh: () => void load(true) };
}
