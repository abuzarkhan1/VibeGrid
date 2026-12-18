import { describe, expect, it } from "vitest";
import {
  colorToCss,
  colorsEqual,
  contrastRatio,
  formatHex,
  formatHsl,
  formatOklch,
  formatRgb,
  hslToRgb,
  hueSliderGradient,
  maxChromaFor,
  oklchToRgb,
  okhsvToRgb,
  parseColor,
  relativeLuminance,
  rgbToHsl,
  rgbToOkhsv,
  rgbToOklch,
  withAlpha,
} from "./inspectorColor";

function expectColorClose(
  actual: { r: number; g: number; b: number; a?: number },
  expected: { r: number; g: number; b: number; a?: number },
  tolerance = 0.01,
) {
  expect(Math.abs(actual.r - expected.r)).toBeLessThan(tolerance);
  expect(Math.abs(actual.g - expected.g)).toBeLessThan(tolerance);
  expect(Math.abs(actual.b - expected.b)).toBeLessThan(tolerance);
  if (expected.a !== undefined) {
    expect(Math.abs((actual.a ?? 1) - expected.a)).toBeLessThan(tolerance);
  }
}

describe("parseColor", () => {
  it("parses hex colors in all lengths", () => {
    expect(parseColor("#fff")).toEqual({ r: 1, g: 1, b: 1, a: 1 });
    expect(parseColor("#f008")).toMatchObject({ r: 1, g: 0, b: 0 });
    expect(parseColor("#f008")?.a).toBeCloseTo(0x88 / 255, 4);
    expect(parseColor("#102030")).toEqual({
      r: 0x10 / 255,
      g: 0x20 / 255,
      b: 0x30 / 255,
      a: 1,
    });
    expect(parseColor("#10203080")?.a).toBeCloseTo(0x80 / 255, 4);
  });

  it("parses rgb/rgba in comma and space syntax", () => {
    expectColorClose(parseColor("rgb(255, 0, 128)")!, { r: 1, g: 0, b: 128 / 255 });
    expect(parseColor("rgba(0, 0, 0, 0.5)")?.a).toBe(0.5);
    expect(parseColor("rgb(100% 50% 0% / 25%)")?.a).toBe(0.25);
    expectColorClose(parseColor("rgb(100% 0 0)")!, { r: 1, g: 0, b: 0 });
  });

  it("parses hsl/hsla with units", () => {
    expectColorClose(parseColor("hsl(0, 100%, 50%)")!, { r: 1, g: 0, b: 0 });
    expectColorClose(parseColor("hsl(120deg 100% 50%)")!, { r: 0, g: 1, b: 0 });
    expectColorClose(parseColor("hsl(0.5turn, 100%, 50%)")!, { r: 0, g: 1, b: 1 });
    expect(parseColor("hsla(0, 100%, 50%, 0.3)")?.a).toBe(0.3);
  });

  it("parses named colors and rejects unknown input", () => {
    expect(parseColor("red")).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(parseColor("transparent")).toEqual({ r: 0, g: 0, b: 0, a: 0 });
    expect(parseColor("not-a-color")).toBeNull();
    expect(parseColor("")).toBeNull();
    expect(parseColor(null)).toBeNull();
    expect(parseColor("#12")).toBeNull();
    expect(parseColor("rgb(1, 2)")).toBeNull();
  });
});

describe("formatting", () => {
  const red = { r: 1, g: 0, b: 0, a: 1 };
  const translucent = { r: 0, g: 0, b: 1, a: 0.5 };

  it("formats hex with optional alpha", () => {
    expect(formatHex(red)).toBe("#ff0000");
    expect(formatHex(translucent)).toBe("#0000ff80");
    expect(formatHex(translucent, false)).toBe("#0000ff");
  });

  it("formats rgb/hsl/oklch and css", () => {
    expect(formatRgb(red)).toBe("rgb(255, 0, 0)");
    expect(formatRgb(translucent)).toBe("rgba(0, 0, 255, 0.5)");
    expect(formatHsl(red)).toBe("hsl(0, 100%, 50%)");
    expect(formatOklch(red)).toMatch(/^oklch\([\d.]+% [\d.]+ [\d.]+\)$/);
    expect(colorToCss(red)).toBe("#ff0000");
    expect(colorToCss(translucent)).toBe("rgba(0, 0, 255, 0.5)");
  });

  it("applies alpha and compares colors", () => {
    expect(withAlpha(red, 0.25).a).toBe(0.25);
    expect(withAlpha(red, 4).a).toBe(1);
    expect(colorsEqual(red, { ...red })).toBe(true);
    expect(colorsEqual(red, translucent)).toBe(false);
    expect(colorsEqual(null, null)).toBe(true);
    expect(colorsEqual(red, null)).toBe(false);
  });
});

describe("color space conversions", () => {
  const samples = [
    { r: 1, g: 0, b: 0, a: 1 },
    { r: 0, g: 1, b: 0, a: 1 },
    { r: 0.2, g: 0.4, b: 0.8, a: 1 },
    { r: 0.9, g: 0.7, b: 0.1, a: 1 },
    { r: 0.5, g: 0.5, b: 0.5, a: 1 },
    { r: 0, g: 0, b: 0, a: 1 },
    { r: 1, g: 1, b: 1, a: 1 },
  ];

  it("round-trips through OKLCH", () => {
    for (const sample of samples) {
      const oklch = rgbToOklch(sample);
      expectColorClose(oklchToRgb(oklch), sample, 0.005);
    }
  });

  it("round-trips through OKHSV", () => {
    for (const sample of samples) {
      const okhsv = rgbToOkhsv(sample);
      expect(okhsv.s).toBeGreaterThanOrEqual(0);
      expect(okhsv.s).toBeLessThanOrEqual(1);
      expectColorClose(okhsvToRgb(okhsv), sample, 0.01);
    }
  });

  it("round-trips through HSL", () => {
    for (const sample of samples) {
      const hsl = rgbToHsl(sample);
      expectColorClose(hslToRgb(hsl), sample, 0.005);
    }
    expect(rgbToHsl({ r: 1, g: 0, b: 0, a: 1 })).toMatchObject({ h: 0, s: 1, l: 0.5 });
  });

  it("computes gamut chroma bounds", () => {
    expect(maxChromaFor(0, 20)).toBe(0);
    expect(maxChromaFor(1, 20)).toBe(0);
    expect(maxChromaFor(0.6, 30)).toBeGreaterThan(0.05);
    expect(maxChromaFor(0.6, 30)).toBeLessThan(0.4);
  });

  it("computes contrast ratios and slider gradients", () => {
    const black = { r: 0, g: 0, b: 0, a: 1 };
    const white = { r: 1, g: 1, b: 1, a: 1 };
    expect(relativeLuminance(black)).toBe(0);
    expect(relativeLuminance(white)).toBeCloseTo(1, 5);
    expect(contrastRatio(black, white)).toBeCloseTo(21, 1);
    expect(contrastRatio(white, white)).toBeCloseTo(1, 5);
    const gradient = hueSliderGradient();
    expect(gradient.startsWith("linear-gradient(to right, ")).toBe(true);
    expect(gradient).toContain("100%");
  });
});
