import { describe, expect, it } from "vitest";
import { measureDistances, sizeBadgeText, sizingModeFromStyle } from "./canvasMeasure";
import { spacingValue } from "./canvasGestures";

describe("measureDistances", () => {
  it("measures the four insets when the target holds the selection", () => {
    const lines = measureDistances(
      { x: 20, y: 30, width: 40, height: 20 },
      { x: 0, y: 0, width: 100, height: 100 },
    );
    expect(lines).toEqual([
      { axis: "y", x: 40, y: 0, from: 0, to: 30, value: 30 },
      { axis: "y", x: 40, y: 0, from: 50, to: 100, value: 50 },
      { axis: "x", y: 40, x: 0, from: 0, to: 20, value: 20 },
      { axis: "x", y: 40, x: 0, from: 60, to: 100, value: 40 },
    ]);
  });

  it("measures the gaps between separate boxes", () => {
    const lines = measureDistances(
      { x: 0, y: 10, width: 40, height: 20 },
      { x: 60, y: 5, width: 40, height: 30 },
    );
    expect(lines).toEqual([
      { axis: "x", y: 20, x: 0, from: 40, to: 60, value: 20 },
    ]);
  });

  it("drops lines shorter than half a screen pixel", () => {
    expect(
      measureDistances(
        { x: 0, y: 0, width: 10, height: 10 },
        { x: 10, y: 0, width: 10, height: 10 },
      ),
    ).toEqual([]);
  });
});

describe("sizeBadgeText", () => {
  it("prefixes non-fixed sizing modes", () => {
    expect(sizeBadgeText({ width: 320, height: 48 })).toBe("320 × 48");
    expect(
      sizeBadgeText(
        { width: 320, height: 48 },
        { width: "fit", height: "fill" },
      ),
    ).toBe("Fit 320 × Fill 48");
    expect(sizeBadgeText({ width: 100, height: 20 }, { width: "relative", height: "fixed" })).toBe(
      "Relative 100 × 20",
    );
  });

  it("reads the sizing mode from a declared value", () => {
    expect(sizingModeFromStyle("fit-content")).toBe("fit");
    expect(sizingModeFromStyle("100%")).toBe("fill");
    expect(sizingModeFromStyle("50%")).toBe("relative");
    expect(sizingModeFromStyle("120px")).toBeNull();
    expect(sizingModeFromStyle(undefined)).toBeNull();
  });
});

describe("spacingValue", () => {
  it("grows padding inward and the gap along the main axis", () => {
    expect(spacingValue(16, "padding-left", { x: 8, y: 0 }, true)).toBe(24);
    expect(spacingValue(16, "padding-right", { x: 8, y: 0 }, true)).toBe(8);
    expect(spacingValue(16, "padding-top", { x: 0, y: 6 }, true)).toBe(22);
    expect(spacingValue(16, "padding-bottom", { x: 0, y: 6 }, true)).toBe(10);
    expect(spacingValue(12, "gap", { x: 10, y: 0 }, true)).toBe(22);
    expect(spacingValue(12, "gap", { x: 0, y: 10 }, false)).toBe(22);
    expect(spacingValue(4, "padding-left", { x: -40, y: 0 }, true)).toBe(0);
  });
});
