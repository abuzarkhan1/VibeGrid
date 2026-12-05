import { describe, expect, it } from "vitest";
import {
  COLD_RESUME_IDLE_MS,
  COLD_RESUME_MIN_CONTEXT_TOKENS,
  isAutomaticSend,
  lastTurnEndedAt,
  shouldOfferColdResume,
} from "./coldCache";
import type { Block } from "./session";

const NOW = new Date(2026, 10, 10, 12, 0, 0).getTime();
const MINUTE = 60_000;

function userBlock(
  startedAt: number,
  durationMs: number | undefined,
  extra: Partial<Block> = {},
): Block {
  return {
    id: `u${startedAt}`,
    role: "user",
    text: "hello",
    startedAt,
    durationMs,
    ...extra,
  };
}

function assistantBlock(startedAt: number): Block {
  return { id: `a${startedAt}`, role: "assistant", text: "hi", startedAt };
}

function check(overrides: Partial<Parameters<typeof shouldOfferColdResume>[0]> = {}) {
  return shouldOfferColdResume({
    provider: "claude",
    enabled: true,
    now: NOW,
    busy: false,
    automatic: false,
    text: "keep going",
    contextUsed: COLD_RESUME_MIN_CONTEXT_TOKENS,
    lastTurnEndedAt: NOW - COLD_RESUME_IDLE_MS,
    ...overrides,
  });
}

describe("lastTurnEndedAt", () => {
  it("measures from the end of the newest completed user turn", () => {
    const blocks = [
      userBlock(NOW - 200 * MINUTE, 10 * MINUTE),
      assistantBlock(NOW - 190 * MINUTE),
      userBlock(NOW - 80 * MINUTE, 5 * MINUTE),
      assistantBlock(NOW - 75 * MINUTE),
    ];
    expect(lastTurnEndedAt(blocks)).toBe(NOW - 75 * MINUTE);
  });

  it("ignores mid-turn interjections and unsent drafts", () => {
    const blocks = [
      userBlock(NOW - 90 * MINUTE, 20 * MINUTE),
      userBlock(NOW - 75 * MINUTE, undefined, { sentAt: NOW - 75 * MINUTE }),
      userBlock(NOW - 10 * MINUTE, undefined, { draft: true }),
    ];
    expect(lastTurnEndedAt(blocks)).toBe(NOW - 70 * MINUTE);
  });

  it("falls back to the turn start when the run never stamped a duration", () => {
    expect(lastTurnEndedAt([userBlock(NOW - 30 * MINUTE, undefined)])).toBe(
      NOW - 30 * MINUTE,
    );
  });

  it("is undefined without a submitted user turn", () => {
    expect(lastTurnEndedAt([])).toBeUndefined();
    expect(lastTurnEndedAt([assistantBlock(NOW)])).toBeUndefined();
    expect(
      lastTurnEndedAt([{ id: "d", role: "user", text: "x", draft: true }]),
    ).toBeUndefined();
  });
});

describe("shouldOfferColdResume", () => {
  it("asks once the idle window and context floor are both reached", () => {
    expect(check()).toBe(true);
    expect(
      check({ lastTurnEndedAt: NOW - 3 * 60 * MINUTE, contextUsed: 180_000 }),
    ).toBe(true);
  });

  it("stays quiet for a warm conversation", () => {
    expect(check({ lastTurnEndedAt: NOW - (COLD_RESUME_IDLE_MS - 1) })).toBe(
      false,
    );
    expect(check({ contextUsed: COLD_RESUME_MIN_CONTEXT_TOKENS - 1 })).toBe(
      false,
    );
    expect(check({ contextUsed: undefined })).toBe(false);
    expect(check({ lastTurnEndedAt: undefined })).toBe(false);
  });

  it("only covers providers with a cached prompt and only when enabled", () => {
    expect(check({ enabled: false })).toBe(false);
    expect(check({ provider: "codex" })).toBe(false);
  });

  it("never interrupts a running turn, an automatic send, or /compact", () => {
    expect(check({ busy: true })).toBe(false);
    expect(check({ automatic: true })).toBe(false);
    expect(check({ text: "/compact" })).toBe(false);
    expect(check({ text: "  /COMPACT " })).toBe(false);
  });
});

describe("isAutomaticSend", () => {
  it("marks app-issued turns as automatic", () => {
    expect(isAutomaticSend(undefined)).toBe(false);
    expect(isAutomaticSend({})).toBe(false);
    expect(isAutomaticSend({ managed: true })).toBe(true);
    expect(isAutomaticSend({ goalContinuation: true })).toBe(true);
    expect(isAutomaticSend({ queuedMessageId: "q1" })).toBe(true);
    expect(isAutomaticSend({ appRequestId: "r1" })).toBe(true);
    expect(isAutomaticSend({ monoSessionCompletion: { sessionId: "s" } })).toBe(
      true,
    );
    expect(isAutomaticSend({ ciRepair: true })).toBe(true);
    expect(isAutomaticSend({ planBlockId: "p1" })).toBe(true);
  });
});
