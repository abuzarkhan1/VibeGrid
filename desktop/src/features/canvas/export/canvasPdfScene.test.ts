import { describe, expect, it } from "vitest";
import { parseSvgPathData } from "./canvasPdfScene";

describe("parseSvgPathData", () => {
  it("parses absolute move, line, horizontal, vertical and close commands", () => {
    expect(parseSvgPathData("M 0 0 L 10 0 H 20 V 10 Z")).toEqual([
      { op: "M", x: 0, y: 0 },
      { op: "L", x: 10, y: 0 },
      { op: "L", x: 20, y: 0 },
      { op: "L", x: 20, y: 10 },
      { op: "Z" },
    ]);
  });

  it("handles relative commands and repeated coordinate sets", () => {
    expect(parseSvgPathData("m10 10 l5 5 5 -5 h10 v-10 z")).toEqual([
      { op: "M", x: 10, y: 10 },
      { op: "L", x: 15, y: 15 },
      { op: "L", x: 20, y: 10 },
      { op: "L", x: 30, y: 10 },
      { op: "L", x: 30, y: 0 },
      { op: "Z" },
    ]);
  });

  it("converts quadratic curves to cubics and smooth curves to reflections", () => {
    const quad = parseSvgPathData("M0 0 Q3 0 6 0 T12 0");
    expect(quad).toEqual([
      { op: "M", x: 0, y: 0 },
      { op: "C", x1: 2, y1: 0, x2: 4, y2: 0, x: 6, y: 0 },
      { op: "C", x1: 8, y1: 0, x2: 10, y2: 0, x: 12, y: 0 },
    ]);

    const smooth = parseSvgPathData("M0 0 C1 1 2 2 3 3 S4 4 5 5");
    expect(smooth).toEqual([
      { op: "M", x: 0, y: 0 },
      { op: "C", x1: 1, y1: 1, x2: 2, y2: 2, x: 3, y: 3 },
      { op: "C", x1: 4, y1: 4, x2: 4, y2: 4, x: 5, y: 5 },
    ]);
  });

  it("supports scientific notation and comma separators", () => {
    expect(parseSvgPathData("M1e1,2e0L1.5.5")).toEqual([
      { op: "M", x: 10, y: 2 },
      { op: "L", x: 1.5, y: 0.5 },
    ]);
  });

  it("rejects arcs and unknown commands so the SVG falls back to raster", () => {
    expect(() => parseSvgPathData("M0 0 A5 5 0 0 1 10 10")).toThrow();
    expect(() => parseSvgPathData("M0 0 X 1 1")).toThrow();
    expect(() => parseSvgPathData("M0 0 L10")).toThrow();
  });
});
