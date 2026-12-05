import { describe, expect, it } from "vitest";
import type { ModelRow, TopRow, UsageTotals } from "../../usage/model/usageApi";
import type { ProviderRateLimits } from "../../providers/model/rateLimits";
import {
  buildDailyRecap,
  recapWindows,
  type DailyRecapInput,
} from "./dailyRecap";

const NOW = new Date(2026, 10, 10, 15, 30);

function totals(overrides: Partial<UsageTotals> = {}): UsageTotals {
  return {
    turns: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    total: 0,
    usageNotReported: 0,
    reportedCost: 0,
    ...overrides,
  };
}

function model(
  modelId: string,
  provider: string,
  tokens: number,
  turns: number,
): ModelRow {
  return {
    provider,
    modelId,
    totals: totals({ total: tokens, turns }),
    avgTokensPerSecond: 0,
    lastUsed: NOW.getTime(),
  };
}

function project(key: string, tokens: number, turns: number): TopRow {
  return {
    key,
    project: key,
    totals: totals({ total: tokens, turns }),
    durationMs: 0,
    lastActive: NOW.getTime(),
  };
}

function input(overrides: Partial<DailyRecapInput> = {}): DailyRecapInput {
  return {
    now: NOW.getTime(),
    today: {
      totals: totals(),
      projects: [],
      models: [],
      chats: 0,
      durationMs: 0,
    },
    yesterdaySoFar: null,
    yesterday: null,
    quota: [],
    ...overrides,
  };
}

function okLimits(
  provider: ProviderRateLimits["provider"],
  usedPercent: number,
  windowMinutes: number,
  resetsAt: number | null = null,
): ProviderRateLimits {
  return {
    provider,
    session: { usedPercent, windowMinutes, resetsAt },
    weekly: null,
    monthly: null,
    resetCredits: null,
    updatedAt: NOW.getTime(),
    error: null,
    status: "ok",
  };
}

function digestText(recap: ReturnType<typeof buildDailyRecap>): string[] {
  return recap.sentences.map((sentence) =>
    sentence.parts.map((part) => part.text).join(""),
  );
}

describe("buildDailyRecap", () => {
  it("stays empty on a day with no activity", () => {
    const recap = buildDailyRecap(input());
    expect(recap.sentences).toEqual([]);
    expect(recap.tiles).toEqual([]);
  });

  it("tells the turns without inventing models or projects", () => {
    const recap = buildDailyRecap(
      input({
        today: {
          totals: totals({ turns: 12, total: 5_000 }),
          projects: [],
          models: [],
          chats: 3,
          durationMs: 0,
        },
      }),
    );
    expect(digestText(recap)).toEqual([
      "Your agents ran 12 turns across 3 chats.",
    ]);
    expect(recap.tiles.map((tile) => tile.id)).toEqual(["tokens"]);
    expect(recap.tiles[0]).toMatchObject({
      lead: "You used",
      value: "5K tokens",
    });
  });

  it("compares the day with the same time yesterday", () => {
    const more = buildDailyRecap(
      input({
        today: {
          totals: totals({ turns: 12 }),
          projects: [],
          models: [],
          chats: 2,
          durationMs: 0,
        },
        yesterdaySoFar: totals({ turns: 10 }),
      }),
    );
    expect(digestText(more)[0]).toBe(
      "Your agents ran 12 turns across 2 chats, 20% more than this time yesterday.",
    );
    expect(more.sentences[0]!.parts.at(-2)).toMatchObject({
      text: "20% more",
      tone: "good",
    });

    const fewer = buildDailyRecap(
      input({
        today: {
          totals: totals({ turns: 8 }),
          projects: [],
          models: [],
          chats: 2,
          durationMs: 0,
        },
        yesterdaySoFar: totals({ turns: 10 }),
      }),
    );
    expect(digestText(fewer)[0]).toContain("20% fewer than this time yesterday.");
    expect(fewer.sentences[0]!.parts.at(-2)).toMatchObject({
      text: "20% fewer",
      tone: "bad",
    });
  });

  it("leaves the comparison out when yesterday has no turns", () => {
    const recap = buildDailyRecap(
      input({
        today: {
          totals: totals({ turns: 4 }),
          projects: [],
          models: [],
          chats: 1,
          durationMs: 0,
        },
        yesterdaySoFar: totals({ turns: 0 }),
      }),
    );
    expect(digestText(recap)[0]).toBe("Your agents ran 4 turns across 1 chat.");
  });

  it("names the top project and the model that carried the tokens", () => {
    const recap = buildDailyRecap(
      input({
        today: {
          totals: totals({ turns: 9, total: 10_000 }),
          projects: [project("/work/vibegrid", 8_000, 7)],
          models: [
            model("claude-sonnet-4", "claude", 7_500, 6),
            model("gpt-5-codex", "codex", 2_500, 3),
          ],
          chats: 4,
          durationMs: 0,
        },
      }),
    );
    expect(digestText(recap)).toContain(
      "Most of it went into vibegrid, with claude-sonnet-4 carrying 75% of the tokens.",
    );
    expect(recap.tiles.map((tile) => tile.id)).toEqual([
      "model",
      "project",
      "tokens",
    ]);
    expect(recap.tiles[0]).toMatchObject({
      lead: "Your best model was",
      value: "claude-sonnet-4",
      detail: "75% of tokens, 6 turns",
    });
    expect(recap.tiles[1]).toMatchObject({
      lead: "You worked most on",
      value: "vibegrid",
      detail: "7 turns, 8K tokens",
    });
  });

  it("credits a lone model with the work when no project is recorded", () => {
    const recap = buildDailyRecap(
      input({
        today: {
          totals: totals({ turns: 5, total: 4_000 }),
          projects: [],
          models: [model("gpt-5-codex", "codex", 4_000, 5)],
          chats: 2,
          durationMs: 0,
        },
      }),
    );
    expect(digestText(recap)).toContain("gpt-5-codex did most of the work.");
  });

  it("reports agent time only once there is a minute of it", () => {
    const quiet = buildDailyRecap(
      input({
        today: {
          totals: totals({ turns: 1, total: 100 }),
          projects: [],
          models: [],
          chats: 1,
          durationMs: 30_000,
        },
      }),
    );
    expect(quiet.sentences.map((sentence) => sentence.id)).not.toContain(
      "agents",
    );
    expect(quiet.tiles.map((tile) => tile.id)).not.toContain("agents");

    const busy = buildDailyRecap(
      input({
        today: {
          totals: totals({ turns: 4, total: 900 }),
          projects: [],
          models: [],
          chats: 2,
          durationMs: 5_400_000,
        },
      }),
    );
    expect(digestText(busy)).toContain("Your agents ran for 1h 30m.");
    expect(busy.tiles.find((tile) => tile.id === "agents")).toMatchObject({
      lead: "Your agents worked for",
      value: "1h 30m",
      detail: "2 chats",
    });
  });

  it("splits cache reads from other tokens", () => {
    const recap = buildDailyRecap(
      input({
        today: {
          totals: totals({ turns: 2, total: 10_000, cacheRead: 6_000 }),
          projects: [],
          models: [],
          chats: 1,
          durationMs: 0,
        },
      }),
    );
    expect(recap.tiles.find((tile) => tile.id === "tokens")).toMatchObject({
      value: "10K tokens",
      detail: "4K other · 6K from cache",
    });
  });

  it("tells yesterday instead when today has nothing yet", () => {
    const recap = buildDailyRecap(
      input({
        yesterday: {
          totals: totals({ turns: 6, total: 12_000 }),
          models: [model("claude-opus-4", "claude", 9_000, 4)],
        },
      }),
    );
    expect(digestText(recap)).toEqual([
      "Nothing ran yet today. Yesterday you ran 6 turns and used 12K tokens, mostly with claude-opus-4.",
    ]);
    expect(recap.tiles.find((tile) => tile.id === "yesterday")).toMatchObject({
      lead: "Yesterday you used",
      value: "12K tokens",
      detail: "6 turns, mostly claude-opus-4",
    });
    expect(recap.tiles.map((tile) => tile.id)).not.toContain("tokens");
  });

  it("draws quota only from windows the providers reported", () => {
    const idle: ProviderRateLimits = {
      provider: "opencode",
      session: null,
      weekly: null,
      monthly: null,
      resetCredits: null,
      updatedAt: 0,
      error: null,
      status: "idle",
    };
    const expired = okLimits("devin", 95, 1_440, NOW.getTime() - 60_000);
    const recap = buildDailyRecap(
      input({ quota: [okLimits("claude", 40, 300), idle, expired] }),
    );
    expect(recap.tiles.find((tile) => tile.id === "quota")).toMatchObject({
      lead: "Left on Claude Code, 5h window",
      value: "60%",
      detail: "Your tightest limit",
    });
  });

  it("picks the tightest live provider window", () => {
    const recap = buildDailyRecap(
      input({
        quota: [
          okLimits("claude", 40, 300),
          okLimits("codex", 82, 10_080),
        ],
      }),
    );
    expect(recap.tiles.find((tile) => tile.id === "quota")).toMatchObject({
      lead: "Left on Codex, wk window",
      value: "18%",
    });
  });
});

describe("recapWindows", () => {
  it("bounds today at local midnight and yesterday at the same clock time", () => {
    const windows = recapWindows(NOW);
    expect(new Date(windows.todayFrom)).toEqual(
      new Date(2026, 10, 10, 0, 0, 0, 0),
    );
    expect(new Date(windows.yesterdayFrom)).toEqual(
      new Date(2026, 10, 9, 0, 0, 0, 0),
    );
    expect(new Date(windows.yesterdayTo)).toEqual(
      new Date(2026, 10, 9, 15, 30, 0, 0),
    );
  });
});
