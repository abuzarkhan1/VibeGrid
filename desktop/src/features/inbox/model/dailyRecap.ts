// FILE: dailyRecap.ts
// Purpose: The Inbox's day in a glance: a short digest of what the agents did today
//          and compact tiles for the parts of it. A sentence or tile exists only
//          when the ledger holds its data; nothing here estimates or invents numbers.
// Layer: Inbox model (pure)
// Exports: buildDailyRecap, recapWindows, and the recap types

import type { ModelRow, TopRow, UsageTotals } from "../../usage/model/usageApi";
import { formatTokens } from "../../sessions/model/contextUsage";
import { formatExactTokens } from "../../usage/model/usageAnalytics";
import { providerLabel } from "../../usage/model/providerCapabilities";
import {
  formatResetCountdown,
  formatUsagePercent,
  formatWindowLabel,
  type ProviderRateLimits,
  type RateLimitWindow,
} from "../../providers/model/rateLimits";

export type RecapTone = "good" | "bad";

/** A run of digest text; `strong` runs carry the facts. */
export type RecapPart = {
  text: string;
  strong?: boolean;
  tone?: RecapTone;
};

export type RecapSentence = {
  id: "sent" | "work" | "agents" | "yesterday";
  parts: RecapPart[];
};

export type RecapTileId =
  | "model"
  | "project"
  | "tokens"
  | "agents"
  | "yesterday"
  | "quota";

export type RecapTile = {
  id: RecapTileId;
  lead: string;
  value: string;
  detail: string | null;
  detailTone?: RecapTone;
};

export type DailyRecap = {
  sentences: RecapSentence[];
  tiles: RecapTile[];
};

export type RecapDayUsage = {
  totals: UsageTotals;
  /** Top projects, already sorted by tokens. */
  projects: TopRow[];
  /** Every model of the window, already sorted by tokens. */
  models: ModelRow[];
  /** Chats that ran at least one turn. */
  chats: number;
  /** Summed turn durations, the closest measure of agent time. */
  durationMs: number;
};

export type DailyRecapInput = {
  now: number;
  today: RecapDayUsage;
  /** Yesterday's totals up to this same time of day. */
  yesterdaySoFar: UsageTotals | null;
  yesterday: { totals: UsageTotals; models: ModelRow[] } | null;
  /** Latest provider snapshots; only provider-reported windows are drawn. */
  quota: ProviderRateLimits[];
};

const AGENT_TIME_MIN_MS = 60_000;

/** Local-day bounds for the query windows: midnight today, and yesterday up to now. */
export function recapWindows(now: Date): {
  todayFrom: number;
  yesterdayFrom: number;
  yesterdayTo: number;
} {
  const todayFrom = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const yesterdayFrom = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 1,
  ).getTime();
  const yesterdayTo = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 1,
    now.getHours(),
    now.getMinutes(),
    now.getSeconds(),
    now.getMilliseconds(),
  ).getTime();
  return { todayFrom, yesterdayFrom, yesterdayTo };
}

function plural(count: number, one: string, many: string): string {
  return `${formatExactTokens(count)} ${count === 1 ? one : many}`;
}

function projectName(key: string): string {
  const parts = key.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? key;
}

function text(value: string): RecapPart {
  return { text: value };
}

function strong(value: string, tone?: RecapTone): RecapPart {
  return tone ? { text: value, strong: true, tone } : { text: value, strong: true };
}

/** "20% more" / "20% fewer" against yesterday; null when there is nothing to compare. */
function changeAmount(
  today: number,
  yesterday: number | null | undefined,
  fewer: string,
): { words: string; tone: RecapTone } | null {
  if (yesterday == null || yesterday <= 0 || today < 0) return null;
  const percent = Math.round(((today - yesterday) / yesterday) * 100);
  if (percent === 0) return null;
  const amount = `${Math.abs(percent)}%`;
  return percent > 0
    ? { words: `${amount} more`, tone: "good" }
    : { words: `${amount} ${fewer}`, tone: "bad" };
}

/** "45m" / "1h 30m"; whole minutes, hours folded. */
export function formatWorkDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours}h ${rest}m` : `${hours}h`;
}

function modelShare(model: ModelRow, tokens: number): number | null {
  if (model.totals.total <= 0 || tokens <= 0) return null;
  return Math.round((model.totals.total / tokens) * 100);
}

function sentenceSent(input: DailyRecapInput): RecapSentence | null {
  const { totals, chats } = input.today;
  if (totals.turns <= 0) return null;
  const parts: RecapPart[] = [text("Your agents ran "), strong(plural(totals.turns, "turn", "turns"))];
  if (chats > 0) {
    parts.push(text(" across "), strong(plural(chats, "chat", "chats")));
  }
  const change = changeAmount(totals.turns, input.yesterdaySoFar?.turns, "fewer");
  if (change) {
    parts.push(
      text(", "),
      strong(change.words, change.tone),
      text(" than this time yesterday."),
    );
  } else {
    parts.push(text("."));
  }
  return { id: "sent", parts };
}

function sentenceWork(input: DailyRecapInput): RecapSentence | null {
  const topProject = input.today.projects[0];
  const bestModel = input.today.models[0];
  if (!topProject && !bestModel) return null;
  const parts: RecapPart[] = [];
  if (topProject) {
    parts.push(
      text("Most of it went into "),
      strong(projectName(topProject.project ?? topProject.key)),
    );
  }
  if (bestModel) {
    const name = strong(bestModel.modelId);
    if (!topProject) {
      parts.push(name, text(" did most of the work."));
      return { id: "work", parts };
    }
    parts.push(text(", with "), name);
    const share = modelShare(bestModel, input.today.totals.total);
    if (share !== null && share < 100) {
      parts.push(text(" carrying "), strong(`${share}%`), text(" of the tokens"));
    } else {
      parts.push(text(" doing the work"));
    }
  }
  parts.push(text("."));
  return { id: "work", parts };
}

function sentenceAgents(input: DailyRecapInput): RecapSentence | null {
  if (input.today.durationMs < AGENT_TIME_MIN_MS) return null;
  return {
    id: "agents",
    parts: [
      text("Your agents ran for "),
      strong(formatWorkDuration(input.today.durationMs)),
      text("."),
    ],
  };
}

function sentenceYesterday(input: DailyRecapInput): RecapSentence | null {
  const yesterday = input.yesterday;
  if (!yesterday) return null;
  const { totals, models } = yesterday;
  if (totals.total <= 0 && totals.turns <= 0) return null;
  const parts: RecapPart[] = [];
  if (totals.turns > 0) {
    parts.push(
      text("Nothing ran yet today. Yesterday you ran "),
      strong(plural(totals.turns, "turn", "turns")),
      text(" and used "),
    );
  } else {
    parts.push(text("Nothing ran yet today. Yesterday your agents used "));
  }
  parts.push(strong(`${formatTokens(totals.total)} tokens`));
  const best = models[0];
  if (best) {
    parts.push(text(", mostly with "), strong(best.modelId));
  }
  parts.push(text("."));
  return { id: "yesterday", parts };
}

function tilesFor(input: DailyRecapInput): RecapTile[] {
  const tiles: RecapTile[] = [];
  const { totals, models, projects, chats, durationMs } = input.today;

  const bestModel = models[0];
  if (bestModel) {
    const share = modelShare(bestModel, totals.total);
    tiles.push({
      id: "model",
      lead: "Your best model was",
      value: bestModel.modelId,
      detail:
        share !== null
          ? `${share}% of tokens, ${plural(bestModel.totals.turns, "turn", "turns")}`
          : `${plural(bestModel.totals.turns, "turn", "turns")} through ${providerLabel(bestModel.provider)}`,
    });
  }

  const topProject = projects[0];
  if (topProject) {
    const next = projects[1];
    tiles.push({
      id: "project",
      lead: "You worked most on",
      value: projectName(topProject.project ?? topProject.key),
      detail: next
        ? `${plural(topProject.totals.turns, "turn", "turns")}, then ${projectName(next.project ?? next.key)}`
        : `${plural(topProject.totals.turns, "turn", "turns")}, ${formatTokens(topProject.totals.total)} tokens`,
    });
  }

  if (totals.total > 0) {
    const cacheRead = Math.min(totals.total, totals.cacheRead);
    const change = changeAmount(totals.total, input.yesterdaySoFar?.total, "less");
    const tile: RecapTile = {
      id: "tokens",
      lead: "You used",
      value: `${formatTokens(totals.total)} tokens`,
      detail:
        cacheRead > 0
          ? `${formatTokens(totals.total - cacheRead)} other · ${formatTokens(cacheRead)} from cache`
          : change
            ? `${change.words} than this time yesterday`
            : null,
    };
    if (change?.tone === "good" && cacheRead <= 0) tile.detailTone = "good";
    tiles.push(tile);
  }

  if (durationMs >= AGENT_TIME_MIN_MS) {
    tiles.push({
      id: "agents",
      lead: "Your agents worked for",
      value: formatWorkDuration(durationMs),
      detail: chats > 0 ? plural(chats, "chat", "chats") : null,
    });
  }

  const yesterday = input.yesterday;
  if (yesterday && yesterday.totals.total > 0) {
    const best = yesterday.models[0];
    tiles.push({
      id: "yesterday",
      lead: "Yesterday you used",
      value: `${formatTokens(yesterday.totals.total)} tokens`,
      detail: best
        ? `${plural(yesterday.totals.turns, "turn", "turns")}, mostly ${best.modelId}`
        : plural(yesterday.totals.turns, "turn", "turns"),
    });
  }

  const tightest = tightestQuota(input.quota, input.now);
  if (tightest) {
    tiles.push({
      id: "quota",
      lead: `Left on ${providerLabel(tightest.provider)}, ${formatWindowLabel(tightest.window.windowMinutes)} window`,
      value: formatUsagePercent(100 - tightest.window.usedPercent),
      detail:
        tightest.window.resetsAt == null
          ? "Your tightest limit"
          : formatResetCountdown(tightest.window.resetsAt - input.now),
    });
  }

  return tiles;
}

function tightestQuota(
  quota: ProviderRateLimits[],
  now: number,
): { provider: string; window: RateLimitWindow } | null {
  let best: { provider: string; window: RateLimitWindow } | null = null;
  for (const limits of quota) {
    // Windows only exist once a provider reported them; a failed refresh keeps
    // the last report rather than blanking the tile.
    for (const window of [limits.session, limits.weekly, limits.monthly]) {
      if (!window) continue;
      if (window.resetsAt != null && window.resetsAt <= now) continue;
      const remaining = 100 - window.usedPercent;
      const bestRemaining = best ? 100 - best.window.usedPercent : Infinity;
      if (remaining < bestRemaining) best = { provider: limits.provider, window };
    }
  }
  return best;
}

/** The day in two or three sentences over compact tiles; empty when nothing was logged. */
export function buildDailyRecap(input: DailyRecapInput): DailyRecap {
  const sentences: RecapSentence[] = [];
  const sent = sentenceSent(input);
  if (sent) sentences.push(sent);
  const work = sentenceWork(input);
  if (work) sentences.push(work);
  const agents = sentenceAgents(input);
  if (agents) sentences.push(agents);
  if (sentences.length === 0) {
    const yesterday = sentenceYesterday(input);
    if (yesterday) sentences.push(yesterday);
  }
  return { sentences, tiles: tilesFor(input) };
}
