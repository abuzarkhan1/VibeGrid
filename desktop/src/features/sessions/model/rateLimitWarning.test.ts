import { describe, expect, it } from "vitest";
import {
  rateLimitWarningKey,
  rateLimitWarningText,
} from "./rateLimitWarning";

describe("rate limit warning", () => {
  it("reads a percent figure from a reported utilization", () => {
    expect(rateLimitWarningText({ utilization: 91 })).toBe("91% used");
    expect(rateLimitWarningText({ utilization: 90.6 })).toBe("91% used");
    expect(rateLimitWarningText({})).toBe("Approaching usage limit");
  });

  it("keeps one dismissal per session, reset, and rounded percent", () => {
    const warning = { utilization: 91, resetsAt: 1_790_000_000_000 };
    const key = rateLimitWarningKey("chat-1", warning);
    expect(key).toBe("chat-1\u001f1790000000000\u001f91");
    // A sub-percent drift inside the same episode must not re-open the bar.
    expect(
      rateLimitWarningKey("chat-1", {
        utilization: 91.2,
        resetsAt: 1_790_000_000_000,
      }),
    ).toBe(
      rateLimitWarningKey("chat-1", {
        utilization: 90.8,
        resetsAt: 1_790_000_000_000,
      }),
    );
    expect(rateLimitWarningKey("chat-2", warning)).not.toBe(key);
    expect(
      rateLimitWarningKey("chat-1", {
        utilization: 91,
        resetsAt: 1_790_000_000_001,
      }),
    ).not.toBe(key);
    expect(rateLimitWarningKey("chat-1", undefined)).toBeNull();
  });
});
