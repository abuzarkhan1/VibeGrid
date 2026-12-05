import { describe, expect, it } from "vitest";
import {
  CACHE_ESTIMATE_NOTE,
  assessCache,
  cacheBreakdownLabel,
  cacheObservationFromUsage,
  cacheStateLabel,
  formatIdleSeconds,
  mergeCacheObservation,
  observedTtl,
  ttlLabel,
  type CacheObservation,
} from "./claudeCache";

const AT = 1_700_000_000_000;

function observation(overrides: Partial<CacheObservation> = {}): CacheObservation {
  return {
    at: AT,
    inputTokens: 1_204,
    cacheReadTokens: 12_941,
    cacheWriteTokens: 2_002,
    ...overrides,
  };
}

describe("observedTtl", () => {
  it("reads the 1h lifetime when both lifetimes were written", () => {
    expect(
      observedTtl({
        cache_creation: {
          ephemeral_1h_input_tokens: 200,
          ephemeral_5m_input_tokens: 800,
        },
      }),
    ).toEqual({ ttlSeconds: 3600, partialTtlSeconds: 300 });
  });

  it("reads a 5m write", () => {
    expect(
      observedTtl({ cache_creation: { ephemeral_5m_input_tokens: 800 } }),
    ).toEqual({ ttlSeconds: 300 });
  });

  it("has no lifetime when only the scalar totals are reported", () => {
    expect(observedTtl({ cache_creation_input_tokens: 900 })).toEqual({});
    expect(observedTtl({})).toEqual({});
    expect(observedTtl(null)).toEqual({});
  });

  it("ignores zero-token lifetime buckets", () => {
    expect(
      observedTtl({
        cache_creation: {
          ephemeral_1h_input_tokens: 0,
          ephemeral_5m_input_tokens: 800,
        },
      }),
    ).toEqual({ ttlSeconds: 300 });
  });
});

describe("cacheObservationFromUsage", () => {
  it("captures the last request's cache accounting", () => {
    expect(
      cacheObservationFromUsage(
        {
          input_tokens: 1_204,
          cache_read_input_tokens: 12_941,
          cache_creation_input_tokens: 2_002,
          cache_creation: { ephemeral_5m_input_tokens: 2_002 },
        },
        AT,
        "msg_1",
      ),
    ).toEqual({
      at: AT,
      inputTokens: 1_204,
      cacheReadTokens: 12_941,
      cacheWriteTokens: 2_002,
      ttlSeconds: 300,
      messageId: "msg_1",
    });
  });

  it("still reports a request that read and wrote nothing, without a lifetime", () => {
    expect(
      cacheObservationFromUsage(
        {
          input_tokens: 900,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
        AT,
      ),
    ).toEqual({
      at: AT,
      inputTokens: 900,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
  });

  it("has nothing to observe without cache token fields", () => {
    expect(cacheObservationFromUsage({ input_tokens: 900 }, AT)).toBeUndefined();
    expect(cacheObservationFromUsage(null, AT)).toBeUndefined();
  });
});

describe("assessCache", () => {
  it("stays likely warm inside the observed lifetime", () => {
    const assessed = assessCache(
      observation({ ttlSeconds: 300 }),
      AT + 120_000,
    );
    expect(assessed).toEqual({
      state: "warm",
      idleSeconds: 120,
      ttlSeconds: 300,
      contextTokens: 14_943,
    });
  });

  it("turns likely expired once the lifetime has certainly elapsed", () => {
    expect(
      assessCache(observation({ ttlSeconds: 300 }), AT + 299_000).state,
    ).toBe("warm");
    expect(
      assessCache(observation({ ttlSeconds: 300 }), AT + 300_000).state,
    ).toBe("expired");
  });

  it("keeps both lifetimes on the assessment", () => {
    const assessed = assessCache(
      observation({ ttlSeconds: 3600, partialTtlSeconds: 300 }),
      AT + 60_000,
    );
    expect(assessed.ttlSeconds).toBe(3600);
    expect(assessed.partialTtlSeconds).toBe(300);
  });

  it("does not claim a state without an observed lifetime", () => {
    expect(assessCache(observation(), AT + 3_600_000).state).toBe("unknown");
  });

  it("never reports negative idle time", () => {
    expect(assessCache(observation({ ttlSeconds: 300 }), AT - 5_000)).toEqual({
      state: "warm",
      idleSeconds: 0,
      ttlSeconds: 300,
      contextTokens: 14_943,
    });
  });
});

describe("mergeCacheObservation", () => {
  it("keeps the first reading of the same provider message", () => {
    const first = observation({ messageId: "msg_1", at: AT });
    const repeat = observation({ messageId: "msg_1", at: AT + 1_000 });
    expect(mergeCacheObservation(first, repeat)).toBe(first);
  });

  it("takes a new message's reading", () => {
    const first = observation({ messageId: "msg_1" });
    const next = observation({ messageId: "msg_2", cacheReadTokens: 50 });
    expect(mergeCacheObservation(first, next)).toBe(next);
  });

  it("takes an anonymous reading", () => {
    const first = observation({ messageId: "msg_1" });
    const next = observation();
    expect(mergeCacheObservation(first, next)).toBe(next);
  });
});

describe("cache labels", () => {
  it("names each state", () => {
    expect(cacheStateLabel("warm")).toBe("Prompt cache likely warm");
    expect(cacheStateLabel("expired")).toBe("Prompt cache likely expired");
    expect(cacheStateLabel("unknown")).toBe("Prompt cache lifetime unknown");
  });

  it("abbreviates lifetimes", () => {
    expect(ttlLabel(3600)).toBe("1h");
    expect(ttlLabel(300)).toBe("5m");
    expect(ttlLabel(90)).toBe("90s");
    expect(ttlLabel(undefined)).toBeNull();
  });

  it("summarizes the last request's token split", () => {
    expect(
      cacheBreakdownLabel({
        inputTokens: 1_500,
        cacheReadTokens: 9_400,
        cacheWriteTokens: 200,
      }),
    ).toBe("Cache read 9.4K · written 200 · 1.5K outside cache");
  });

  it("humanizes idle time", () => {
    expect(formatIdleSeconds(0)).toBe("just now");
    expect(formatIdleSeconds(4)).toBe("just now");
    expect(formatIdleSeconds(42)).toBe("42s ago");
    expect(formatIdleSeconds(125)).toBe("2m ago");
    expect(formatIdleSeconds(3_900)).toBe("1h 5m ago");
    expect(formatIdleSeconds(7_200)).toBe("2h ago");
    expect(formatIdleSeconds(90_000)).toBe("1d ago");
  });

  it("keeps the estimate disclaimer explicit", () => {
    expect(CACHE_ESTIMATE_NOTE).toBe(
      "Estimated from the last turn's token report, not a provider guarantee.",
    );
  });
});
