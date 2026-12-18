import { describe, expect, it } from "vitest";
import {
  aggregateValues,
  aggregatedText,
  applyNumericEdit,
  boxShorthand,
  boxSideChanges,
  evaluateNumericExpression,
  expandBoxShorthand,
  formatCssNumber,
  formatNumber,
  insetExpansion,
  numericLimitsFor,
  parseCssNumber,
  parsePinNumber,
  pinGeometry,
  pinPatch,
  pinnedPositionPatch,
  readPin,
  scrubNumericValue,
} from "./inspectorValues";

describe("parseCssNumber / format", () => {
  it("parses numbers with units", () => {
    expect(parseCssNumber("12px")).toEqual({ value: 12, unit: "px" });
    expect(parseCssNumber(" -0.5em ")).toEqual({ value: -0.5, unit: "em" });
    expect(parseCssNumber("50%")).toEqual({ value: 50, unit: "%" });
    expect(parseCssNumber("1.5")).toEqual({ value: 1.5, unit: "" });
    expect(parseCssNumber("auto")).toBeNull();
    expect(parseCssNumber("")).toBeNull();
    expect(parseCssNumber(null)).toBeNull();
  });

  it("formats numbers without trailing zeros", () => {
    expect(formatNumber(12)).toBe("12");
    expect(formatNumber(12.5)).toBe("12.5");
    expect(formatNumber(1.005, 2)).toBe("1.01");
    expect(formatNumber(0.1 + 0.2, 2)).toBe("0.3");
    expect(formatCssNumber(8, "px")).toBe("8px");
    expect(formatNumber(Number.NaN)).toBe("0");
  });
});

describe("evaluateNumericExpression", () => {
  it("evaluates arithmetic with precedence and parentheses", () => {
    expect(evaluateNumericExpression("12 + 4")).toBe(16);
    expect(evaluateNumericExpression("2 + 3 * 4")).toBe(14);
    expect(evaluateNumericExpression("(8 + 2) * 3")).toBe(30);
    expect(evaluateNumericExpression("100/2")).toBe(50);
    expect(evaluateNumericExpression("= 10 - 2.5")).toBe(7.5);
    expect(evaluateNumericExpression("-4 + 1")).toBe(-3);
    expect(evaluateNumericExpression("1 + -2")).toBe(-1);
  });

  it("rejects invalid input and division by zero", () => {
    expect(evaluateNumericExpression("")).toBeNull();
    expect(evaluateNumericExpression("abc")).toBeNull();
    expect(evaluateNumericExpression("4 / 0")).toBeNull();
    expect(evaluateNumericExpression("(1 + 2")).toBeNull();
    expect(evaluateNumericExpression("1 +")).toBeNull();
    expect(evaluateNumericExpression("2px + 1")).toBeNull();
    expect(evaluateNumericExpression("alert(1)")).toBeNull();
  });
});

describe("applyNumericEdit", () => {
  it("keeps the existing unit and accepts arithmetic", () => {
    expect(applyNumericEdit("12px", "20")).toEqual({
      value: "20px",
      number: 20,
      unit: "px",
    });
    expect(applyNumericEdit("12px", "10 + 2").value).toBe("12px");
    expect(applyNumericEdit("50%", "25").value).toBe("25%");
    expect(applyNumericEdit("12px", "2rem")).toEqual({
      value: "2rem",
      number: 2,
      unit: "rem",
    });
    expect(applyNumericEdit(null, "8", { unit: "px" }).value).toBe("8px");
  });

  it("clamps to min/max and rejects garbage", () => {
    expect(applyNumericEdit("0.5", "2", { min: 0, max: 1 }).value).toBe("1");
    expect(applyNumericEdit("4px", "-3", { min: 0 }).value).toBe("0px");
    expect(applyNumericEdit("4px", "hello")).toBeNull();
    expect(applyNumericEdit("4px", "")).toBeNull();
  });

  it("respects precision", () => {
    expect(applyNumericEdit("0", "1/3", { precision: 3 }).value).toBe("0.333");
  });
});

describe("scrubNumericValue", () => {
  it("applies step, shift and alt modifiers", () => {
    expect(scrubNumericValue(10, 5, 1)).toBe(15);
    expect(scrubNumericValue(10, 5, 1, { shift: true })).toBe(60);
    expect(scrubNumericValue(10, 5, 1, { alt: true })).toBe(10.5);
    expect(scrubNumericValue(0.5, 3, 0.01, { min: 0, max: 1 })).toBe(0.53);
    expect(scrubNumericValue(1, 10, 0.1, { max: 1.5 })).toBe(1.5);
  });
});

describe("aggregateValues", () => {
  it("collapses values across layers", () => {
    expect(aggregateValues([null, undefined, ""])).toEqual({ kind: "empty" });
    expect(aggregateValues(["12px", " 12px ", null])).toEqual({
      kind: "single",
      value: "12px",
    });
    expect(aggregateValues(["12px", "14px"])).toEqual({ kind: "mixed" });
    expect(aggregatedText({ kind: "single", value: "12px" })).toBe("12px");
    expect(aggregatedText({ kind: "mixed" })).toBe("Mixed");
    expect(aggregatedText({ kind: "empty" })).toBe("");
  });
});

describe("box shorthand helpers", () => {
  it("expands and collapses padding/margin shorthands", () => {
    expect(expandBoxShorthand("8px")).toEqual({
      top: "8px",
      right: "8px",
      bottom: "8px",
      left: "8px",
    });
    expect(expandBoxShorthand("4px 8px")).toEqual({
      top: "4px",
      right: "8px",
      bottom: "4px",
      left: "8px",
    });
    expect(expandBoxShorthand("1px 2px 3px")).toEqual({
      top: "1px",
      right: "2px",
      bottom: "3px",
      left: "2px",
    });
    expect(expandBoxShorthand("1px 2px 3px 4px").left).toBe("4px");
    expect(expandBoxShorthand("")).toEqual({ top: "", right: "", bottom: "", left: "" });
    expect(boxShorthand({ top: "4px", right: "4px", bottom: "4px", left: "4px" })).toBe("4px");
    expect(boxShorthand({ top: "4px", right: "8px", bottom: "4px", left: "8px" })).toBe("4px 8px");
    expect(boxShorthand({ top: "1px", right: "2px", bottom: "3px", left: "2px" })).toBe(
      "1px 2px 3px",
    );
    expect(boxShorthand({ top: "1px", right: "2px", bottom: "3px", left: "4px" })).toBe(
      "1px 2px 3px 4px",
    );
    expect(boxShorthand({ top: "", right: "", bottom: "", left: "" })).toBe("");
  });

  it("expands a shorthand into longhands when setting one side", () => {
    const changes = boxSideChanges({ padding: "8px" }, "padding", "left", "16px");
    expect(changes).toEqual({
      padding: null,
      "padding-top": "8px",
      "padding-right": "8px",
      "padding-bottom": "8px",
      "padding-left": "16px",
    });
  });

  it("sets and clears longhands without a shorthand", () => {
    expect(boxSideChanges({}, "margin", "top", "4px")).toEqual({
      "margin-top": "4px",
    });
    expect(
      boxSideChanges({ "margin-top": "4px" }, "margin", "top", null),
    ).toEqual({ "margin-top": null });
  });

  it("clears a side of a shorthand without leaving empty declarations", () => {
    const changes = boxSideChanges(
      { padding: "8px 12px" },
      "padding",
      "right",
      "",
    );
    expect(changes).toEqual({
      padding: null,
      "padding-top": "8px",
      "padding-bottom": "8px",
      "padding-left": "12px",
    });
  });
});

describe("numericLimitsFor", () => {
  it("returns property limits with a default", () => {
    expect(numericLimitsFor("opacity")).toEqual({ min: 0, max: 1, step: 0.01 });
    expect(numericLimitsFor("unknown-prop")).toEqual({ step: 1 });
  });
});

describe("constraints", () => {
  it("reads the pinned edge from the specified insets", () => {
    expect(readPin({ start: "10px", end: "", size: "40px" })).toBe("start");
    expect(readPin({ start: "auto", end: "8px", size: "40px" })).toBe("end");
    expect(readPin({ start: "0px", end: "0px", size: "" })).toBe("stretch");
    expect(readPin({ start: "0px", end: "0px", size: "40px" })).toBe("start");
    expect(readPin({ start: "calc(50% - 20px)", end: "" })).toBe("center");
  });

  it("re-pins without moving the layer", () => {
    const at = { axis: "x" as const, start: 30, end: 50, size: 120, container: 200 };
    expect(pinPatch({ ...at, pin: "end", current: "start" })).toEqual({
      left: null,
      right: "50px",
    });
    expect(pinPatch({ ...at, pin: "center", current: "start" })).toEqual({
      left: "calc(50% - 70px)",
      right: null,
    });
    expect(pinPatch({ ...at, pin: "stretch", current: "start" })).toEqual({
      left: "30px",
      right: "50px",
      width: null,
    });
    expect(pinPatch({ ...at, axis: "y", pin: "start", current: "stretch" })).toEqual({
      top: "30px",
      bottom: null,
      height: "120px",
    });
  });

  it("moves through the pinned inset so X/Y edits keep the pin", () => {
    const at = { axis: "x" as const, start: 30, end: 50, container: 200 };
    expect(pinnedPositionPatch({ ...at, pin: "end", next: 40 })).toEqual({
      right: "40px",
    });
    expect(pinnedPositionPatch({ ...at, pin: "center", next: 100 })).toEqual({
      left: "50%",
    });
    expect(pinnedPositionPatch({ ...at, pin: "stretch", next: 20 })).toEqual({
      left: "20px",
      right: "60px",
    });
    expect(pinnedPositionPatch({ ...at, pin: "start", next: 20 })).toEqual({
      left: "20px",
    });
  });

  it("resolves pin geometry from declared styles and measurements", () => {
    expect(parsePinNumber("calc(50% - 20px)", 200)).toBe(80);
    expect(parsePinNumber("25%", 200)).toBe(50);
    expect(parsePinNumber("auto", 200)).toBeNull();
    expect(
      pinGeometry({
        axis: "x",
        style: { position: "absolute", left: "30px", width: "120px" },
        container: 200,
      }),
    ).toEqual({ pin: "start", start: 30, end: 50, size: 120, container: 200 });
    expect(
      pinGeometry({
        axis: "x",
        style: { right: "20px", width: "120px" },
        container: 200,
      }),
    ).toEqual({ pin: "end", start: 60, end: 20, size: 120, container: 200 });
    expect(
      pinGeometry({
        axis: "x",
        style: { left: "10px", right: "10px" },
        container: 200,
      }),
    ).toEqual({ pin: "stretch", start: 10, end: 10, size: 180, container: 200 });
    expect(
      pinGeometry({
        axis: "y",
        style: { left: "0px" },
        container: 100,
        measured: { start: 12, size: 40 },
      }),
    ).toEqual({ pin: "start", start: 12, end: 48, size: 40, container: 100 });
  });

  it("expands an inset shorthand into longhands before an inset edit", () => {
    expect(insetExpansion({ position: "absolute" })).toEqual({});
    expect(insetExpansion({ inset: "10px 20px" })).toEqual({
      inset: null,
      top: "10px",
      right: "20px",
      bottom: "10px",
      left: "20px",
    });
    expect(insetExpansion({ inset: "0px", left: "5px" })).toEqual({
      inset: null,
      top: "0px",
      right: "0px",
      bottom: "0px",
    });
  });
});
