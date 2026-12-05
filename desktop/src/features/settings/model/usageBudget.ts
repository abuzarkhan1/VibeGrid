import { useSyncExternalStore } from "react";

export type UsageBudget = {
  enabled: boolean;
  monthlyBudgetUsd: number;
};

export const USAGE_BUDGET_DEFAULT: UsageBudget = {
  enabled: false,
  monthlyBudgetUsd: 50,
};
export const USAGE_BUDGET_KEY = "vibegrid.usageBudget.v1";
/** Fired on `window` whenever the budget changes (detail: UsageBudget). */
export const USAGE_BUDGET_CHANGE_EVENT = "vibegrid:usagebudgetchange";

const MAX_MONTHLY_BUDGET_USD = 1_000_000;

/** Positive dollars rounded to cents, or null when the value cannot be a budget. */
export function normalizeMonthlyBudgetUsd(value: unknown): number | null {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value <= 0 ||
    value > MAX_MONTHLY_BUDGET_USD
  ) {
    return null;
  }
  const cents = Math.round(value * 100) / 100;
  return cents > 0 ? cents : null;
}

function parseStored(raw: string | null): UsageBudget {
  if (raw == null) return USAGE_BUDGET_DEFAULT;
  try {
    const parsed = JSON.parse(raw) as {
      enabled?: unknown;
      monthlyBudgetUsd?: unknown;
    };
    return {
      enabled: parsed?.enabled === true,
      monthlyBudgetUsd:
        normalizeMonthlyBudgetUsd(parsed?.monthlyBudgetUsd) ??
        USAGE_BUDGET_DEFAULT.monthlyBudgetUsd,
    };
  } catch {
    return USAGE_BUDGET_DEFAULT;
  }
}

function readRaw(): string | null {
  try {
    return localStorage.getItem(USAGE_BUDGET_KEY);
  } catch {
    return null;
  }
}

// useSyncExternalStore compares snapshots by identity, so the parsed value is
// cached until the stored string changes.
let cachedRaw: string | null | undefined;
let cached: UsageBudget = USAGE_BUDGET_DEFAULT;

function readStored(): UsageBudget {
  const raw = readRaw();
  if (raw === cachedRaw) return cached;
  cachedRaw = raw;
  cached = parseStored(raw);
  return cached;
}

// Holds a saved value only while storage failed to keep it, so the switch
// still moves for this window when localStorage is unavailable.
let unsaved: UsageBudget | null = null;

export function loadUsageBudget(): UsageBudget {
  return unsaved ?? readStored();
}

export function saveUsageBudget(next: UsageBudget): UsageBudget {
  const value: UsageBudget = {
    enabled: next.enabled === true,
    monthlyBudgetUsd:
      normalizeMonthlyBudgetUsd(next.monthlyBudgetUsd) ??
      USAGE_BUDGET_DEFAULT.monthlyBudgetUsd,
  };
  try {
    localStorage.setItem(USAGE_BUDGET_KEY, JSON.stringify(value));
  } catch {
    // private mode / quota
  }
  const stored = readStored();
  unsaved =
    stored.enabled === value.enabled &&
    stored.monthlyBudgetUsd === value.monthlyBudgetUsd
      ? null
      : value;
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<UsageBudget>(USAGE_BUDGET_CHANGE_EVENT, {
        detail: value,
      }),
    );
  }
  return value;
}

export function subscribeUsageBudget(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key !== USAGE_BUDGET_KEY && event.key !== null) return;
    unsaved = null;
    onStoreChange();
  };
  window.addEventListener(USAGE_BUDGET_CHANGE_EVENT, onStoreChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(USAGE_BUDGET_CHANGE_EVENT, onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function useUsageBudget(): UsageBudget {
  return useSyncExternalStore(
    subscribeUsageBudget,
    loadUsageBudget,
    () => USAGE_BUDGET_DEFAULT,
  );
}
