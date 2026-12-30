import { describe, expect, it } from "vitest";
import { formatFillLayers, parseFillLayers, stopColor } from "./FillSection";

describe("fill layers", () => {
  it.each([
    "linear-gradient(90deg, #f00 0%, rgb(0, 255, 0) 40%, blue 100%)",
    "linear-gradient(to right, red, 30%, lime, blue)",
    "linear-gradient(0.25turn, red, blue)",
    "linear-gradient(in oklch 45deg, red, color-mix(in srgb, red 50%, blue) 20%, var(--vc-accent))",
    "radial-gradient(circle at 20% 30%, #fff, #888 50%, #000)",
    "radial-gradient(#fff, #888, #000)",
    "radial-gradient(in oklab circle, #fff, #000)",
    "linear-gradient(in hsl longer hue 90deg, red, blue)",
    "linear-gradient(to right in oklab, red, blue)",
    "conic-gradient(red, lime, blue)",
    'linear-gradient(90deg, red, lime, blue), url("vg-asset:hero")',
  ])("keeps %s intact", (css) => {
    expect(formatFillLayers(parseFillLayers(css))).toBe(css);
  });

  it("reads stop colours without their positions", () => {
    expect(stopColor("rgb(0, 0, 0) 10% 20%")).toBe("rgb(0, 0, 0)");
    expect(stopColor("calc(10% + 4px)")).toBeNull();
  });
});
