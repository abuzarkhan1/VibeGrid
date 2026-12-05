import { describe, expect, it } from "vitest";
import { placeTourCard, resolveTourSteps } from "./spotlight";

const viewport = { width: 1280, height: 800 };
const card = { width: 340, height: 196 };

describe("resolveTourSteps", () => {
  const steps = [{ anchor: "rail" }, { anchor: "composer" }, { anchor: "changes" }];

  it("keeps only steps whose control is on screen", () => {
    expect(
      resolveTourSteps(steps, (anchor) => anchor !== "composer").map((entry) => entry.step.anchor),
    ).toEqual(["rail", "changes"]);
  });

  it("keeps every step, unanchored, when no control is on screen", () => {
    const resolved = resolveTourSteps(steps, () => false);
    expect(resolved.map((entry) => entry.anchored)).toEqual([false, false, false]);
    expect(resolved).toHaveLength(steps.length);
  });
});

describe("placeTourCard", () => {
  it("centers the card with no anchor", () => {
    expect(placeTourCard({ anchor: null, card, viewport })).toEqual({
      left: (1280 - 340) / 2,
      top: (800 - 196) / 2,
      side: "center",
      caret: null,
    });
  });

  it("sits to the right of a left-hand anchor", () => {
    const placement = placeTourCard({
      anchor: { left: 0, top: 200, width: 64, height: 200 },
      card,
      viewport,
    });
    expect(placement.side).toBe("right");
    expect(placement.left).toBe(64 + 14);
    expect(placement.top).toBe(180);
    // The caret points at the anchor's center, clamped inside the card.
    expect(placement.caret).toBe(200 + 100 - 180);
  });

  it("drops below a wide anchor that leaves no room at the sides", () => {
    const placement = placeTourCard({
      anchor: { left: 200, top: 100, width: 800, height: 40 },
      card,
      viewport,
    });
    expect(placement.side).toBe("bottom");
    expect(placement.top).toBe(100 + 40 + 14);
  });

  it("moves left, then above, when the right and the bottom are full", () => {
    expect(
      placeTourCard({
        anchor: { left: 1200, top: 700, width: 60, height: 60 },
        card,
        viewport,
      }).side,
    ).toBe("left");
    expect(
      placeTourCard({
        anchor: { left: 300, top: 700, width: 700, height: 60 },
        card,
        viewport,
      }).side,
    ).toBe("top");
  });

  it("stays inside the viewport margins", () => {
    const placement = placeTourCard({
      anchor: { left: 0, top: 0, width: 10, height: 10 },
      card,
      viewport,
    });
    expect(placement.left).toBeGreaterThanOrEqual(12);
    expect(placement.top).toBeGreaterThanOrEqual(0);
    expect(placement.left + card.width).toBeLessThanOrEqual(1280);
  });
});
