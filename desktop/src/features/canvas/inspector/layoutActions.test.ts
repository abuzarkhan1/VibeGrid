import { describe, expect, it } from "vitest";
import {
  alignmentChanges,
  distributionChanges,
  resolveLayoutLength,
  selectionBounds,
} from "./layoutActions";

describe("selectionBounds", () => {
  it("returns null for an empty selection", () => {
    expect(selectionBounds([])).toBeNull();
  });

  it("returns the union of rectangles", () => {
    expect(
      selectionBounds([
        { x: 10, y: 20, width: 30, height: 40 },
        { x: 60, y: 5, width: 20, height: 10 },
      ]),
    ).toEqual({ x: 10, y: 5, width: 70, height: 55 });
  });
});

describe("alignmentChanges", () => {
  const entries = [
    { id: "a", rect: { x: 10, y: 20, width: 40, height: 20 } },
    { id: "b", rect: { x: 100, y: 80, width: 20, height: 40 } },
  ];

  it("aligns to the selection bounds edges", () => {
    expect(alignmentChanges(entries, { width: 300, height: 200 }, "left")).toEqual({
      a: { left: "10px" },
      b: { left: "10px" },
    });
    expect(alignmentChanges(entries, { width: 300, height: 200 }, "right")).toEqual({
      a: { left: "80px" },
      b: { left: "100px" },
    });
    expect(alignmentChanges(entries, { width: 300, height: 200 }, "hcenter")).toEqual({
      a: { left: "45px" },
      b: { left: "55px" },
    });
    expect(alignmentChanges(entries, { width: 300, height: 200 }, "top")).toEqual({
      a: { top: "20px" },
      b: { top: "20px" },
    });
    expect(alignmentChanges(entries, { width: 300, height: 200 }, "bottom")).toEqual({
      a: { top: "100px" },
      b: { top: "80px" },
    });
    expect(alignmentChanges(entries, { width: 300, height: 200 }, "vcenter")).toEqual({
      a: { top: "60px" },
      b: { top: "50px" },
    });
  });

  it("returns no changes for an empty selection", () => {
    expect(alignmentChanges([], { width: 100, height: 100 }, "left")).toEqual({});
  });
});

describe("distributionChanges", () => {
  it("spaces three or more layers evenly", () => {
    const entries = [
      { id: "a", rect: { x: 0, y: 0, width: 20, height: 10 } },
      { id: "b", rect: { x: 30, y: 20, width: 20, height: 10 } },
      { id: "c", rect: { x: 90, y: 40, width: 20, height: 10 } },
    ];
    const horizontal = distributionChanges(entries, "horizontal");
    // Span 110px, total widths 60px, gap 25px → x = 0, 45, 90.
    expect(horizontal).toEqual({
      a: { left: "0px" },
      b: { left: "45px" },
      c: { left: "90px" },
    });
    const vertical = distributionChanges(entries, "vertical");
    // Span 50px, total heights 30px, gap 10px → y = 0, 20, 40.
    expect(vertical).toEqual({
      a: { top: "0px" },
      b: { top: "20px" },
      c: { top: "40px" },
    });
  });

  it("needs at least three layers", () => {
    expect(
      distributionChanges(
        [
          { id: "a", rect: { x: 0, y: 0, width: 10, height: 10 } },
          { id: "b", rect: { x: 50, y: 0, width: 10, height: 10 } },
        ],
        "horizontal",
      ),
    ).toEqual({});
  });
});

describe("resolveLayoutLength", () => {
  it("resolves px and percentage lengths", () => {
    expect(resolveLayoutLength("20px", 200)).toBe(20);
    expect(resolveLayoutLength("50%", 200)).toBe(100);
    expect(resolveLayoutLength("10", 200)).toBe(10);
    expect(resolveLayoutLength("auto", 200)).toBeNull();
    expect(resolveLayoutLength(null, 200)).toBeNull();
  });
});
