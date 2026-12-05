import { describe, expect, it } from "vitest";
import {
  DEFAULT_RUNTIME_MODE,
  RUNTIME_MODES,
  nextRuntimeMode,
} from "./session";

describe("nextRuntimeMode", () => {
  it("walks the picker's order", () => {
    expect(nextRuntimeMode("supervised")).toBe("auto-accept-edits");
    expect(nextRuntimeMode("auto-accept-edits")).toBe("auto");
    expect(nextRuntimeMode("auto")).toBe("full-access");
  });

  it("wraps back to the first mode after the last", () => {
    expect(nextRuntimeMode(RUNTIME_MODES[RUNTIME_MODES.length - 1]!)).toBe(
      DEFAULT_RUNTIME_MODE,
    );
    expect(nextRuntimeMode("full-access")).toBe(DEFAULT_RUNTIME_MODE);
  });
});
