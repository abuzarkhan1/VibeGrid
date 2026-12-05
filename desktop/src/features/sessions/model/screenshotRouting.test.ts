import { beforeEach, describe, expect, it } from "vitest";
import {
  SCREENSHOT_RECENT_WINDOW_MS,
  forgetSessionInteraction,
  resolveScreenshotTarget,
  resetScreenshotRouting,
  touchSessionInteraction,
} from "./screenshotRouting";

beforeEach(() => {
  resetScreenshotRouting();
});

describe("screenshotRouting", () => {
  it("routes to the most recent interaction inside the window", () => {
    touchSessionInteraction("a", "send", 10_000);
    touchSessionInteraction("b", "composer", 20_000);
    expect(resolveScreenshotTarget(30_000)).toEqual({
      target: "session",
      sessionId: "b",
      reason: "composer",
    });
  });

  it("falls to a fresh chat when nothing recent fits", () => {
    expect(resolveScreenshotTarget(1_000)).toEqual({ target: "fresh" });
    touchSessionInteraction("a", "send", 1_000);
    expect(resolveScreenshotTarget(90_000)).toEqual({ target: "fresh" });
  });

  it("honours the sixty-second window boundary", () => {
    touchSessionInteraction("a", "send", 0);
    const at = SCREENSHOT_RECENT_WINDOW_MS;
    // Exactly at the window edge the interaction is still recent.
    expect(resolveScreenshotTarget(at).target).toBe("session");
    expect(resolveScreenshotTarget(at + 1).target).toBe("fresh");
  });

  it("keeps consecutive captures glued to one chat", () => {
    touchSessionInteraction("a", "composer", 5_000);
    touchSessionInteraction("a", "screenshot", 6_000);
    // A later capture with no interaction lands on the same chat.
    expect(resolveScreenshotTarget(50_000)).toEqual({
      target: "session",
      sessionId: "a",
      reason: "screenshot",
    });
  });

  it("an explicit interaction outranks an older capture affinity", () => {
    touchSessionInteraction("a", "screenshot", 10_000);
    touchSessionInteraction("b", "composer", 20_000);
    expect(resolveScreenshotTarget(40_000)).toEqual({
      target: "session",
      sessionId: "b",
      reason: "composer",
    });
  });

  it("a send never demotes to a later composer focus", () => {
    touchSessionInteraction("a", "send", 10_000);
    touchSessionInteraction("a", "composer", 11_000);
    expect(resolveScreenshotTarget(15_000)).toEqual({
      target: "session",
      sessionId: "a",
      reason: "send",
    });
  });

  it("forgets a closed session", () => {
    touchSessionInteraction("a", "send", 10_000);
    forgetSessionInteraction("a");
    expect(resolveScreenshotTarget(11_000)).toEqual({ target: "fresh" });
  });
});
