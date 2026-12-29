import { invoke } from "@tauri-apps/api/core";
import { MODEL_PRICING } from "../../usage/model/modelPricing";

export type TeammateUsageSummary = {
  readonly teammateId: string;
  readonly spentTodayUsd: number;
  readonly spentTotalUsd: number;
  readonly inputTokensToday: number;
  readonly outputTokensToday: number;
  readonly runsTotal: number;
  readonly runsSucceeded: number;
  readonly avgDurationMs: number;
  readonly dailyLimitUsd?: number | null;
  readonly autoPause: boolean;
};

export type BudgetStatus = {
  readonly status: "ok" | "warn" | "exceeded";
  readonly ratio: number;
};

export function evaluateBudgetStatus(
  spentTodayUsd: number,
  dailyLimitUsd: number | null | undefined,
): BudgetStatus {
  if (!dailyLimitUsd || !Number.isFinite(dailyLimitUsd) || dailyLimitUsd <= 0) {
    return { status: "ok", ratio: 0 };
  }
  const ratio = Math.max(0, spentTodayUsd / dailyLimitUsd);
  if (ratio >= 1) return { status: "exceeded", ratio };
  if (ratio >= 0.8) return { status: "warn", ratio };
  return { status: "ok", ratio };
}

export function estimateTurnCostUsd(input: {
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens?: number;
}): number {
  const needle = input.model.trim().toLowerCase();
  const pricing = MODEL_PRICING.find(
    (entry) =>
      needle === entry.nativeId.toLowerCase() ||
      needle.includes(entry.nativeId.toLowerCase()),
  );
  const inRate = pricing?.input ?? 2 / 1_000_000;
  const outRate = pricing?.output ?? 10 / 1_000_000;
  const cacheRate = pricing?.cacheRead ?? inRate * 0.2;
  const cost =
    Math.max(0, input.inputTokens) * inRate +
    Math.max(0, input.outputTokens) * outRate +
    Math.max(0, input.cacheReadTokens ?? 0) * cacheRate;
  return Number(cost.toFixed(6));
}

export type TeammateInsights = {
  readonly totalCostUsd: number;
  readonly avgDurationMs: number;
  readonly successRate: number;
  readonly avgCostPerTaskUsd: number;
};

export function computeTeammateInsights(
  entries: ReadonlyArray<{
    readonly costUsd: number;
    readonly durationMs: number;
    readonly outcome: string;
  }>,
  completedTasksCount: number,
): TeammateInsights {
  const totalCostUsd = entries.reduce((sum, e) => sum + Math.max(0, e.costUsd), 0);
  const timed = entries.filter((e) => e.durationMs > 0);
  const avgDurationMs =
    timed.length > 0
      ? Math.round(timed.reduce((sum, e) => sum + e.durationMs, 0) / timed.length)
      : 0;
  const succeeded = entries.filter((e) => e.outcome === "completed").length;
  const successRate = entries.length > 0 ? succeeded / entries.length : 1;
  const avgCostPerTaskUsd =
    completedTasksCount > 0 ? totalCostUsd / completedTasksCount : 0;
  return { totalCostUsd, avgDurationMs, successRate, avgCostPerTaskUsd };
}

export function formatUsd(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return "$0.00";
  if (amount < 0.01) return `$${amount.toFixed(4)}`;
  return `$${amount.toFixed(2)}`;
}

export function formatDurationCompact(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  const secs = Math.round(ms / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
}

export async function loadTeammateUsageSummaries(
  teammateId?: string,
): Promise<TeammateUsageSummary[]> {
  try {
    const rows = await invoke<TeammateUsageSummary[]>("teammates_usage_summary", {
      teammateId: teammateId ?? null,
    });
    return Array.isArray(rows) ? rows.filter(row => row && typeof row.teammateId === "string" &&
      [row.spentTodayUsd, row.runsTotal, row.runsSucceeded, row.avgDurationMs].every(Number.isFinite)) : [];
  } catch {
    return [];
  }
}

export async function saveTeammateBudget(input: {
  readonly teammateId: string;
  readonly dailyLimitUsd: number | null;
  readonly autoPause: boolean;
}): Promise<void> {
  await invoke("teammates_set_budget", {
    teammateId: input.teammateId,
    dailyLimitUsd: input.dailyLimitUsd,
    autoPause: input.autoPause,
  });
}

export async function recordTeammateUsage(input: {
  readonly entryId?: string;
  readonly teammateId: string;
  readonly taskId?: string;
  readonly sessionId: string;
  readonly harness: string;
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens?: number;
  readonly costUsd?: number;
  readonly durationMs?: number;
  readonly outcome?: string;
}): Promise<void> {
  const costUsd =
    typeof input.costUsd === "number" && Number.isFinite(input.costUsd) && input.costUsd >= 0
      ? Number(input.costUsd.toFixed(6))
      : estimateTurnCostUsd({
          model: input.model,
          inputTokens: input.inputTokens,
          outputTokens: input.outputTokens,
          ...(input.cacheReadTokens !== undefined ? { cacheReadTokens: input.cacheReadTokens } : {}),
        });
  await invoke("teammates_record_usage", {
    input: {
      entryId: input.entryId ?? null,
      teammateId: input.teammateId,
      taskId: input.taskId ?? null,
      sessionId: input.sessionId,
      harness: input.harness,
      model: input.model,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      cacheReadTokens: input.cacheReadTokens ?? 0,
      costUsd,
      durationMs: input.durationMs ?? 0,
      outcome: input.outcome ?? "completed",
    },
  }).catch(() => undefined);
}
