import { describe, expect, it } from "vitest";
import { deriveUsagePace } from "./usagePace";

const FIVE_HOURS = 300;
const NOW = 1_764_000_000_000;
const RESETS_AT = NOW + 150 * 60_000; // half of the 5h window remains

describe("deriveUsagePace", () => {
  it("returns null without a reset time or window duration", () => {
    expect(
      deriveUsagePace({ remainingPercent: 60, nowMs: NOW, windowDurationMins: FIVE_HOURS }),
    ).toBeNull();
    expect(
      deriveUsagePace({ remainingPercent: 60, nowMs: NOW, resetsAtMs: RESETS_AT }),
    ).toBeNull();
  });

  it("returns null once the reset has passed or the window has not started", () => {
    expect(
      deriveUsagePace({
        remainingPercent: 60,
        nowMs: RESETS_AT,
        resetsAtMs: RESETS_AT,
        windowDurationMins: FIVE_HOURS,
      }),
    ).toBeNull();
    expect(
      deriveUsagePace({
        remainingPercent: 60,
        nowMs: RESETS_AT - FIVE_HOURS * 60_000 - 1,
        resetsAtMs: RESETS_AT,
        windowDurationMins: FIVE_HOURS,
      }),
    ).toBeNull();
  });

  it("reads zero usage as ahead with a full reserve", () => {
    const pace = deriveUsagePace({
      remainingPercent: 100,
      nowMs: RESETS_AT - 270 * 60_000, // 30m into a 5h window
      resetsAtMs: RESETS_AT,
      windowDurationMins: FIVE_HOURS,
    });
    expect(pace).toEqual({
      status: "ahead",
      expectedRemainingPercent: 90,
      amountText: "10% in reserve",
      etaText: "Lasts until reset",
    });
  });

  it("holds the projection floor when the window has barely started", () => {
    const pace = deriveUsagePace({
      remainingPercent: 99,
      nowMs: RESETS_AT - 299 * 60_000, // 1m in: floored to 5% elapsed
      resetsAtMs: RESETS_AT,
      windowDurationMins: FIVE_HOURS,
    });
    expect(pace?.status).toBe("ahead");
    expect(pace?.expectedRemainingPercent).toBe(95);
    expect(pace?.amountText).toBe("4% in reserve");
  });

  it("reads usage at the elapsed pace as on track", () => {
    const pace = deriveUsagePace({
      remainingPercent: 55,
      nowMs: RESETS_AT - 150 * 60_000, // half elapsed, 45% used
      resetsAtMs: RESETS_AT,
      windowDurationMins: FIVE_HOURS,
    });
    expect(pace).toEqual({
      status: "on-track",
      expectedRemainingPercent: 50,
      amountText: "5% in reserve",
      etaText: "Lasts until reset",
    });
  });

  it("projects the run-out time when usage is behind pace", () => {
    const pace = deriveUsagePace({
      remainingPercent: 20,
      nowMs: RESETS_AT - 150 * 60_000, // half elapsed, 80% used
      resetsAtMs: RESETS_AT,
      windowDurationMins: FIVE_HOURS,
    });
    expect(pace?.status).toBe("behind");
    expect(pace?.expectedRemainingPercent).toBe(50);
    expect(pace?.amountText).toBe("30% in deficit");
    expect(pace?.etaText).toBe("Runs out in 37m");
  });

  it("reports the limit once the window is used up", () => {
    const pace = deriveUsagePace({
      remainingPercent: 0,
      nowMs: RESETS_AT - 150 * 60_000,
      resetsAtMs: RESETS_AT,
      windowDurationMins: FIVE_HOURS,
    });
    expect(pace?.status).toBe("behind");
    expect(pace?.etaText).toBe("Limit reached");
  });

  it("drops the reserve line when the difference rounds to zero", () => {
    const pace = deriveUsagePace({
      remainingPercent: 50,
      nowMs: RESETS_AT - 150 * 60_000,
      resetsAtMs: RESETS_AT,
      windowDurationMins: FIVE_HOURS,
    });
    expect(pace?.status).toBe("on-track");
    expect(pace?.amountText).toBeNull();
  });
});
