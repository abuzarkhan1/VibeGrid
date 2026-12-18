import { describe, expect, it } from "vitest";
import {
  normalizeRotation,
  pointerAngleDegrees,
  rotatePointAround,
  rotationFromStyle,
  rotationGestureDegrees,
  rotationSource,
  rotationStyleChanges,
  snapRotation,
} from "./canvasGestures";

describe("rotationFromStyle", () => {
  it("reads rotate() out of a transform list", () => {
    expect(rotationFromStyle("transform: translate(4px, 0px) rotate(30deg)")).toBe(30);
    expect(rotationFromStyle("transform: rotate(-45deg); opacity: 1")).toBe(-45);
    expect(rotationFromStyle("transform: scale(1.2) rotate(0.5turn)")).toBe(180);
  });

  it("reads the standalone rotate property and converts units", () => {
    expect(rotationFromStyle("rotate: 45deg")).toBe(45);
    expect(rotationFromStyle("rotate: 0.25turn")).toBe(90);
    expect(rotationFromStyle("rotate: 100grad")).toBe(90);
    expect(rotationFromStyle(`rotate: ${Math.PI}rad`)).toBe(180);
  });

  it("returns 0 for unrotated or missing styles", () => {
    expect(rotationFromStyle(undefined)).toBe(0);
    expect(rotationFromStyle("")).toBe(0);
    expect(rotationFromStyle("color: red")).toBe(0);
    expect(rotationFromStyle("rotate: none")).toBe(0);
    expect(rotationFromStyle("transform: translateX(4px)")).toBe(0);
  });

  it("normalizes into (-180, 180]", () => {
    expect(normalizeRotation(370)).toBe(10);
    expect(normalizeRotation(-370)).toBe(-10);
    expect(normalizeRotation(540)).toBe(180);
    expect(normalizeRotation(0)).toBe(0);
    expect(Object.is(normalizeRotation(-0), -0)).toBe(false);
  });

  it("reports which declaration carries the rotation", () => {
    expect(rotationSource("transform: rotate(10deg)")).toBe("transform");
    expect(rotationSource("rotate: 10deg")).toBe("rotate");
    expect(rotationSource("color: red")).toBeNull();
  });
});

describe("rotationStyleChanges", () => {
  it("folds the angle into transform while keeping other functions", () => {
    expect(
      rotationStyleChanges("transform: translate(4px, 0px)", 30),
    ).toEqual({ transform: "translate(4px, 0px) rotate(30deg)" });
  });

  it("replaces an existing rotate() instead of duplicating it", () => {
    expect(
      rotationStyleChanges("transform: translate(4px, 0px) rotate(15deg)", 45),
    ).toEqual({ transform: "translate(4px, 0px) rotate(45deg)" });
  });

  it("creates transform when the layer has no transform", () => {
    expect(rotationStyleChanges("color: red", 30)).toEqual({
      transform: "rotate(30deg)",
    });
  });

  it("clears rotation at 0 and drops an empty transform", () => {
    expect(rotationStyleChanges("transform: rotate(30deg)", 0)).toEqual({
      transform: null,
    });
    expect(
      rotationStyleChanges("transform: translate(4px, 0px) rotate(30deg)", 0),
    ).toEqual({ transform: "translate(4px, 0px)" });
    expect(rotationStyleChanges("color: red", 0)).toEqual({});
  });

  it("keeps using the standalone rotate property when present", () => {
    expect(rotationStyleChanges("rotate: 20deg", 45)).toEqual({ rotate: "45deg" });
    expect(rotationStyleChanges("rotate: 20deg", 0)).toEqual({ rotate: null });
  });

  it("normalizes angles before writing", () => {
    expect(rotationStyleChanges("color: red", 370)).toEqual({
      transform: "rotate(10deg)",
    });
  });
});

describe("rotation gesture math", () => {
  it("rotates points around a center", () => {
    const rotated = rotatePointAround({ x: 0, y: 0 }, { x: 10, y: 0 }, 90);
    expect(rotated.x).toBeCloseTo(0, 5);
    expect(rotated.y).toBeCloseTo(10, 5);
  });

  it("computes pointer angles", () => {
    expect(pointerAngleDegrees({ x: 0, y: 0 }, { x: 0, y: 10 })).toBeCloseTo(90);
    expect(pointerAngleDegrees({ x: 0, y: 0 }, { x: -10, y: 0 })).toBeCloseTo(180);
  });

  it("adds the pointer delta to the start rotation", () => {
    const next = rotationGestureDegrees(
      10,
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 0, y: 100 },
    );
    expect(next).toBeCloseTo(100, 5);
  });

  it("snaps to 15 degree steps when requested", () => {
    expect(snapRotation(47)).toBe(45);
    expect(snapRotation(52)).toBe(45);
    expect(snapRotation(53)).toBe(60);
    const snapped = rotationGestureDegrees(
      0,
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      true,
    );
    expect(snapped).toBe(45);
  });
});
