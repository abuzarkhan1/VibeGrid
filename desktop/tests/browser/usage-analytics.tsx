import { createRoot } from "react-dom/client";
import { SettingsNav } from "../../src/app/shell/SettingsRail";
import { ProfilePage } from "../../src/features/profile/ui/ProfilePage";
import { UsageView } from "../../src/features/usage/ui/UsageView";
import { localDateKey } from "../../src/features/usage/model/usageAnalytics";
import type {
  BreakdownRow,
  TurnUsageRow,
  ModelSeriesRow,
  HeatmapCell,
  ModelRow,
  TopRow,
  UsageFilter,
  UsageTotals,
} from "../../src/features/usage/model/usageApi";
import {
  setCachedRateLimits,
} from "../../src/features/providers/model/rateLimitsCache";
import {
  saveUsageBudget,
} from "../../src/features/settings/model/usageBudget";
import {
  DEFAULT_PROVIDER_ACCOUNT_ID,
} from "../../src/features/providers/model/providerAccounts";
import type {
  ProviderRateLimits,
  RateLimitWindow,
} from "../../src/features/providers/model/rateLimits";
import "../../src/styles/index.css";

const MODE =
  new URLSearchParams(window.location.search).get("mode") ?? "data";
const NOW = Date.now();
const DAY_MS = 86_400_000;
const WINDOW_MS = 60_000;

function totals(parts: Omit<UsageTotals, "total">): UsageTotals {
  return {
    ...parts,
    total:
      parts.input + parts.output + parts.cacheRead + parts.cacheWrite,
  };
}

const MODELS: ModelRow[] = [
  {
    provider: "claude",
    modelId: "claude-sonnet-4-5",
    turns: 140,
    avgTokensPerSecond: 82.4,
    lastUsed: NOW - 2 * 3_600_000,
    totals: totals({
      turns: 140,
      input: 100_000,
      output: 50_000,
      cacheRead: 750_000,
      cacheWrite: 50_000,
      usageNotReported: 0,
      reportedCost: 0,
    }),
  },
  {
    provider: "claude",
    modelId: "claude-opus-4-5",
    turns: 25,
    avgTokensPerSecond: 54.1,
    lastUsed: NOW - 26 * 3_600_000,
    totals: totals({
      turns: 25,
      input: 20_000,
      output: 10_000,
      cacheRead: 100_000,
      cacheWrite: 0,
      usageNotReported: 0,
      reportedCost: 0,
    }),
  },
  {
    provider: "codex",
    modelId: "gpt-5.4",
    turns: 70,
    avgTokensPerSecond: 96.2,
    lastUsed: NOW - 5 * 3_600_000,
    totals: totals({
      turns: 70,
      input: 80_000,
      output: 30_000,
      cacheRead: 250_000,
      cacheWrite: 0,
      usageNotReported: 0,
      reportedCost: 0.42,
    }),
  },
  {
    provider: "codex",
    modelId: "gpt-5.4-mini",
    turns: 30,
    avgTokensPerSecond: 121.7,
    lastUsed: NOW - 9 * 3_600_000,
    totals: totals({
      turns: 30,
      input: 30_000,
      output: 8_000,
      cacheRead: 60_000,
      cacheWrite: 0,
      usageNotReported: 0,
      reportedCost: 0,
    }),
  },
  {
    provider: "opencode",
    modelId: "claude-sonnet-4-5",
    turns: 12,
    avgTokensPerSecond: 74.5,
    lastUsed: NOW - 30 * 3_600_000,
    totals: totals({
      turns: 12,
      input: 30_000,
      output: 10_000,
      cacheRead: 40_000,
      cacheWrite: 0,
      usageNotReported: 0,
      reportedCost: 0,
    }),
  },
  {
    provider: "devin",
    modelId: "devin-2",
    turns: 4,
    avgTokensPerSecond: 61.8,
    lastUsed: NOW - 52 * 3_600_000,
    totals: totals({
      turns: 4,
      input: 12_000,
      output: 4_000,
      cacheRead: 0,
      cacheWrite: 0,
      usageNotReported: 0,
      reportedCost: 0,
    }),
  },
  {
    provider: "cursor",
    modelId: "composer-1",
    turns: 2,
    avgTokensPerSecond: 0,
    lastUsed: NOW - 70 * 3_600_000,
    totals: totals({
      turns: 2,
      input: 8_000,
      output: 2_000,
      cacheRead: 0,
      cacheWrite: 0,
      usageNotReported: 0,
      reportedCost: 0,
    }),
  },
];

const EARLIER_MODELS: ModelRow[] = MODELS.map((model) => ({
  ...model,
  totals: totals({
    ...model.totals,
    turns: Math.round(model.totals.turns * 0.8),
    input: Math.round(model.totals.input * 1.1),
    output: Math.round(model.totals.output * 0.8),
    cacheRead: Math.round(model.totals.cacheRead * 0.7),
  }),
}));

const TOP_SESSIONS: TopRow[] = [
  {
    key: "session-a",
    project: "vibegrid",
    modelId: "claude-sonnet-4-5",
    provider: "claude",
    durationMs: 5_400_000,
    lastActive: NOW - 2 * 3_600_000,
    totals: totals({ turns: 48, input: 40_000, output: 20_000, cacheRead: 300_000, cacheWrite: 20_000, usageNotReported: 0, reportedCost: 0 }),
  },
  {
    key: "session-b",
    project: "vibegrid",
    modelId: "gpt-5.4",
    provider: "codex",
    durationMs: 3_100_000,
    lastActive: NOW - 5 * 3_600_000,
    totals: totals({ turns: 31, input: 36_000, output: 14_000, cacheRead: 120_000, cacheWrite: 0, usageNotReported: 0, reportedCost: 0 }),
  },
  {
    key: "session-c",
    project: "vibegrid",
    modelId: "claude-opus-4-5",
    provider: "claude",
    durationMs: 1_900_000,
    lastActive: NOW - 26 * 3_600_000,
    totals: totals({ turns: 12, input: 9_000, output: 5_000, cacheRead: 44_000, cacheWrite: 0, usageNotReported: 0, reportedCost: 0 }),
  },
];

const TOP_PROJECTS: TopRow[] = [
  {
    key: "vibegrid",
    project: "vibegrid",
    durationMs: 8_500_000,
    lastActive: NOW - 2 * 3_600_000,
    totals: totals({ turns: 79, input: 76_000, output: 34_000, cacheRead: 420_000, cacheWrite: 20_000, usageNotReported: 0, reportedCost: 0 }),
  },
  {
    key: "vibegrid",
    project: "vibegrid",
    durationMs: 4_100_000,
    lastActive: NOW - 26 * 3_600_000,
    totals: totals({ turns: 44, input: 30_000, output: 18_000, cacheRead: 150_000, cacheWrite: 0, usageNotReported: 0, reportedCost: 0 }),
  },
  {
    key: "playground",
    project: "playground",
    durationMs: 1_200_000,
    lastActive: NOW - 52 * 3_600_000,
    totals: totals({ turns: 18, input: 12_000, output: 6_000, cacheRead: 40_000, cacheWrite: 0, usageNotReported: 0, reportedCost: 0 }),
  },
];

const DAY_WEIGHTS = Array.from(
  { length: 30 },
  (_, index) => 10 + ((index * 13) % 17) + (index % 7 === 3 ? 22 : 0),
);
const WEIGHT_SUM = DAY_WEIGHTS.reduce((sum, value) => sum + value, 0);

const TODAY = new Date(NOW);

function shiftDate(days: number): string {
  return localDateKey(
    new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() + days, 12),
  );
}

function dates(): string[] {
  return Array.from({ length: 30 }, (_, index) => shiftDate(index - 29));
}

const DATES = dates();
const HEATMAP_DATES = Array.from({ length: 365 }, (_, index) =>
  shiftDate(index - 364),
);

function distribute(total: number): number[] {
  const values = DAY_WEIGHTS.slice(0, 29).map((weight) =>
    Math.floor((total * weight) / WEIGHT_SUM),
  );
  values.push(total - values.reduce((sum, value) => sum + value, 0));
  return values;
}

type Daily = { date: string; tokens: number; turns: number };

function modelDaily(): Map<string, Daily[]> {
  const result = new Map<string, Daily[]>();
  for (const model of MODELS) {
    const values = distribute(model.totals.total);
    const base = Math.floor(model.totals.turns / DATES.length);
    const extra = model.totals.turns - base * DATES.length;
    const daily = DATES.map((date, index) => ({
      date,
      tokens: values[index],
      turns: base + (index < extra ? 1 : 0),
    }));
    result.set(`${model.provider}\u0000${model.modelId}`, daily);
  }
  return result;
}

const MODEL_DAILY = modelDaily();

function filterModels(filters: UsageFilter = {}): ModelRow[] {
  const providers = filters.providers ?? [];
  const models = filters.models ?? [];
  const earlier = filters.to != null && filters.to < NOW - DAY_MS;
  return (earlier ? EARLIER_MODELS : MODELS).filter(
    (model) =>
      (providers.length === 0 || providers.includes(model.provider)) &&
      (models.length === 0 || models.includes(model.modelId)),
  );
}

function filterDaily(filters: UsageFilter = {}): Daily[] {
  const selected = new Set(
    filterModels(filters).map((model) => `${model.provider}\u0000${model.modelId}`),
  );
  return DATES.map((date, index) => {
    let tokens = 0;
    let turns = 0;
    for (const key of selected) {
      const day = MODEL_DAILY.get(key)?.[index];
      tokens += day?.tokens ?? 0;
      turns += day?.turns ?? 0;
    }
    return { date, tokens, turns };
  });
}

function sumTotals(rows: ModelRow[]): UsageTotals {
  return rows.reduce<UsageTotals>(
    (sum, row) => ({
      turns: sum.turns + row.totals.turns,
      input: sum.input + row.totals.input,
      output: sum.output + row.totals.output,
      cacheRead: sum.cacheRead + row.totals.cacheRead,
      cacheWrite: sum.cacheWrite + row.totals.cacheWrite,
      total: sum.total + row.totals.total,
      usageNotReported: sum.usageNotReported + row.totals.usageNotReported,
      reportedCost: sum.reportedCost + row.totals.reportedCost,
    }),
    {
      turns: 0,
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: 0,
      usageNotReported: 0,
      reportedCost: 0,
    },
  );
}

function providerRows(filters: UsageFilter = {}): BreakdownRow[] {
  const grouped = new Map<string, ModelRow[]>();
  for (const model of filterModels(filters)) {
    grouped.set(model.provider, [
      ...(grouped.get(model.provider) ?? []),
      model,
    ]);
  }
  return [...grouped.entries()].map(([provider, rows]) => ({
    key: provider,
    provider,
    totals: sumTotals(rows),
  }));
}

function modelBreakdown(filters: UsageFilter = {}): BreakdownRow[] {
  return filterModels(filters).map((model) => ({
    key: model.modelId,
    provider: model.provider,
    modelId: model.modelId,
    totals: model.totals,
  }));
}

function dayBreakdown(filters: UsageFilter = {}): BreakdownRow[] {
  return filterDaily(filters).map((day, index) => ({
    key: day.date,
    durationMs: day.turns * (21_000 + ((index * 7) % 11) * 2_300),
    totals: totals({
      turns: day.turns,
      input: Math.round(day.tokens * 0.22),
      output: Math.round(day.tokens * 0.08),
      cacheRead: Math.round(day.tokens * 0.66),
      cacheWrite: Math.round(day.tokens * 0.04),
      usageNotReported: 0,
      reportedCost: 0,
    }),
  }));
}

function heatmapDays(filters: UsageFilter = {}): Daily[] {
  const recent = new Map(filterDaily(filters).map((day) => [day.date, day]));
  const selectedShare =
    sumTotals(filterModels(filters)).total / sumTotals(MODELS).total;
  return HEATMAP_DATES.map((date, index) => {
    const day = recent.get(date);
    if (day) return day;
    const tokens =
      index % 9 === 4
        ? 0
        : Math.round((1_200 + ((index * 37) % 11) * 1_200) * selectedShare);
    return {
      date,
      tokens,
      turns: tokens > 0 ? Math.max(1, Math.round(tokens / 3_000)) : 0,
    };
  });
}

function dayCells(filters: UsageFilter = {}): HeatmapCell[] {
  return heatmapDays(filters).map((day) => ({
    date: day.date,
    hour: null,
    turns: day.turns,
    input: Math.round(day.tokens * 0.22),
    output: Math.round(day.tokens * 0.08),
    cached: Math.round(day.tokens * 0.7),
    total: day.tokens,
    usageNotReported: 0,
    value: day.tokens,
  }));
}

function hourCells(filters: UsageFilter = {}): HeatmapCell[] {
  return heatmapDays(filters).flatMap((day) => {
    if (day.turns === 0) return [];
    return Array.from({ length: 9 }, (_, offset) => {
      const hour = 9 + offset;
      const value = Math.round((day.tokens * (offset + 2)) / 54);
      return {
        date: day.date,
        hour,
        turns: Math.max(1, Math.round((day.turns * (offset + 2)) / 54)),
        input: 0,
        output: 0,
        cached: 0,
        total: value,
        usageNotReported: 0,
        value,
      };
    });
  });
}

function providerShareRows(filters: UsageFilter = {}): BreakdownRow[] {
  return providerRows(filters);
}

function limitWindow(
  usedPercent: number,
  windowMinutes: number,
  resetsAt: number | null,
): RateLimitWindow {
  return { usedPercent, windowMinutes, resetsAt };
}

function limits(
  provider: ProviderRateLimits["provider"],
  windows: Partial<ProviderRateLimits>,
): ProviderRateLimits {
  return {
    provider,
    session: null,
    weekly: null,
    monthly: null,
    resetCredits: null,
    updatedAt: NOW,
    error: null,
    status: "ok",
    ...windows,
  };
}

setCachedRateLimits(
  "claude",
  DEFAULT_PROVIDER_ACCOUNT_ID,
  limits("claude", {
    session: limitWindow(38, 300, NOW + 157 * WINDOW_MS),
    weekly: limitWindow(64, 10_080, NOW + 4 * DAY_MS),
  }),
);
setCachedRateLimits(
  "claude",
  "account-personal",
  limits("claude", {
    status: "unavailable",
    error: "Claude not signed in",
    updatedAt: 0,
  }),
);
setCachedRateLimits(
  "codex",
  DEFAULT_PROVIDER_ACCOUNT_ID,
  limits("codex", {
    session: limitWindow(88, 300, NOW + 95 * WINDOW_MS),
    weekly: limitWindow(30, 10_080, NOW + 2 * DAY_MS),
    resetCredits: {
      availableCount: 2,
      credits: [
        {
          id: "credit-1",
          resetType: "codexRateLimits",
          status: "available",
          grantedAt: NOW - 3 * DAY_MS,
          expiresAt: NOW + 9 * DAY_MS,
          title: "Full reset",
          description: null,
        },
        {
          id: "credit-2",
          resetType: "codexRateLimits",
          status: "redeemed",
          grantedAt: NOW - 12 * DAY_MS,
          expiresAt: null,
          title: "Redeemed reset",
          description: null,
        },
      ],
    },
  }),
);
setCachedRateLimits(
  "devin",
  DEFAULT_PROVIDER_ACCOUNT_ID,
  limits("devin", {
    status: "unavailable",
    error: "Devin not signed in",
    updatedAt: 0,
  }),
);
setCachedRateLimits(
  "opencode",
  DEFAULT_PROVIDER_ACCOUNT_ID,
  limits("opencode", {
    session: limitWindow(22, 300, NOW + 3 * 3_600_000),
    weekly: limitWindow(49, 10_080, NOW + 5 * DAY_MS),
  }),
);

localStorage.setItem(
  "vibegrid.providerAccounts.v1",
  JSON.stringify({
    claude: [
      { id: "default", provider: "claude", label: "Work" },
      { id: "account-personal", provider: "claude", label: "Personal" },
    ],
    codex: [{ id: "default", provider: "codex", label: "Personal" }],
  }),
);
saveUsageBudget({ enabled: true, monthlyBudgetUsd: 35 });

const QUOTA_POINTS = Array.from({ length: 16 }, (_, index) => ({
  capturedAt: NOW - (15 - index) * DAY_MS,
  usedPercent: 22 + index * 1.1,
  resetsAt: null,
}));

type InvokeArgs = Record<string, unknown> | undefined;

async function fixtureInvoke(command: string, args?: InvokeArgs): Promise<unknown> {
  if (command === "plugin:event|listen") return 0;
  if (command === "plugin:event|unlisten") return undefined;
  if (command === "cursor_admin_status") return false;
  if (command === "quota_record_snapshots") return 0;
  if (command === "usage_clear_history") return 0;
  if (command === "usage_backfill_status") {
    return {
      state: "complete",
      processed: 1284,
      total: 1284,
      startedAt: NOW - 3 * DAY_MS,
      finishedAt: NOW - 2 * DAY_MS,
    };
  }
  if (command === "quota_query_series") return QUOTA_POINTS;
  if (command === "fetch_pi_usage") {
    const provider = args?.provider;
    const agent = args?.agent;
    if (agent === "omp" && provider === "anthropic") {
      return { status: "unavailable", message: "Not signed in to omp" };
    }
    if (agent === "pi" && provider === "openai-codex") {
      return { status: "error", message: "Pi usage request failed" };
    }
    return {
      status: "ok",
      windows: {
        session: limitWindow(agent === "pi" ? 55 : 34, 300, NOW + 95 * WINDOW_MS),
        weekly: limitWindow(provider === "anthropic" ? 30 : 61, 10_080, NOW + 4 * DAY_MS),
      },
    };
  }
  if (command === "fetch_hermes_usage") {
    return {
      status: "ok",
      title: "Hermes Pro",
      plan: "Pro · monthly",
      windows: [
        { label: "Monthly", usedPercent: 46, resetsAt: NOW + 9 * DAY_MS, detail: "46% used" },
      ],
      details: ["Auto-refill on", "Team workspace"],
    };
  }
  if (command === "user_profile") {
    return {
      name: "Ada Lovelace",
      source: "git",
      photo: new URLSearchParams(location.search).has("photo")
        ? `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#2f6f8f"/><circle cx="48" cy="14" r="22" fill="#f2b35d"/><circle cx="30" cy="48" r="24" fill="#c4527a"/></svg>')}`
        : null,
    };
  }
  if (command === "fetch_fx_credits") {
    return { status: "ok", balanceUsd: 128.4, totalUsedUsd: 71.6 };
  }
  if (command.startsWith("usage_query_") || command === "usage_query_models") {
    if (MODE === "error") throw new Error("usage database is locked");
    const filters = (args?.filters ?? {}) as UsageFilter;
    if (MODE === "empty") {
      return [];
    }
    if (command === "usage_query_models") return filterModels(filters);
    if (command === "usage_query_breakdown") {
      const groupBy = args?.groupBy;
      if (groupBy === "provider") return providerShareRows(filters);
      if (groupBy === "model") return modelBreakdown(filters);
      if (groupBy === "day") return dayBreakdown(filters);
      if (groupBy === "week" || groupBy === "month") return dayBreakdown(filters);
    }
    if (command === "usage_query_heatmap") {
      return args?.bucket === "hour" ? hourCells(filters) : dayCells(filters);
    }
    if (command === "usage_query_top") {
      return args?.kind === "projects" ? TOP_PROJECTS : TOP_SESSIONS;
    }
    if (command === "usage_query_model_series") {
      return filterModels(filters).flatMap(({ provider, modelId, totals: usage }) => {
        const rows = new Map<string, ModelSeriesRow>();
        const input = distribute(usage.input);
        const output = distribute(usage.output);
        const cacheRead = distribute(usage.cacheRead);
        const cacheWrite = distribute(usage.cacheWrite);
        const daily = MODEL_DAILY.get(provider + "\u0000" + modelId)!;
        daily.forEach(({ date, turns }, i) => {
          const day = new Date(date + "T12:00:00");
          let bucket = date;
          if (args?.bucket === "week") {
            day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
            bucket = localDateKey(day);
          } else if (args?.bucket === "month") bucket = date.slice(0, 7);
          const row = rows.get(bucket) ?? { bucket, provider, modelId, totals: sumTotals([]) };
          row.totals.input += input[i];
          row.totals.output += output[i];
          row.totals.cacheRead += cacheRead[i];
          row.totals.cacheWrite += cacheWrite[i];
          row.totals.total += input[i] + output[i] + cacheRead[i] + cacheWrite[i];
          row.totals.turns += turns;
          rows.set(bucket, row);
        });
        return [...rows.values()];
      });
    }
    if (command === "usage_query_turns") {
      return filterModels(filters).flatMap((model) =>
        Array.from({ length: model.turns }, (_, i): TurnUsageRow => {
          const share = (n: number) => Math.floor(n / model.turns) + Number(i < n % model.turns);
          const inputTokens = share(model.totals.input);
          const outputTokens = share(model.totals.output);
          const cacheReadTokens = share(model.totals.cacheRead);
          const cacheWriteTokens = share(model.totals.cacheWrite);
          return {
            source: "fixture", sessionId: model.modelId, sessionTitle: model.modelId,
            blockId: model.modelId + "-" + i, provider: model.provider, modelId: model.modelId,
            durationMs: 9_000 + ((i * 7_919) % 41) * 1_100,
            startedAt: (model.lastUsed ?? NOW) - Math.floor(i * 28 / model.turns) * DAY_MS - i * WINDOW_MS,
            inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens,
            totalTokens: inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens,
            tokensPerSecond: model.avgTokensPerSecond ?? 0, usageReported: true, attribution: "reported",
          };
        }),
      ).sort((a, b) => b.startedAt - a.startedAt).slice(0, Number(args?.limit ?? 200));
    }
  }
  throw new Error(`Unexpected fixture command: ${command}`);
}

Object.assign(window, {
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
  __TAURI_INTERNALS__: {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main" },
    },
    transformCallback: () => 0,
    invoke: fixtureInvoke,
  },
});

const PROFILE = new URLSearchParams(window.location.search).get("surface") === "profile";

createRoot(document.getElementById("root")!).render(
  PROFILE ? (
    <div className="flex h-full bg-background-base text-content">
      <div className="flex w-60 shrink-0 flex-col border-r border-stroke">
        <SettingsNav section="profile" onSelect={() => {}} onClose={() => {}} />
      </div>
      <div data-settings-scroll className="@container/settings min-w-0 flex-1 overflow-y-auto">
        <div className="settings-page">
          <ProfilePage />
        </div>
      </div>
    </div>
  ) : (
    <UsageView tabbed onClose={() => {}} />
  ),
);
