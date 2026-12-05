// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  KEEP_RESPONSIVE_DEFAULT,
  loadKeepResponsive,
  saveKeepResponsive,
} from "./keepResponsive";

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("keep responsive", () => {
  it("stays on until the user turns it off", () => {
    expect(KEEP_RESPONSIVE_DEFAULT).toBe(true);
    expect(loadKeepResponsive()).toBe(true);

    saveKeepResponsive(false);
    expect(localStorage.getItem("vibegrid.keepResponsive")).toBe("0");
    expect(loadKeepResponsive()).toBe(false);

    saveKeepResponsive(true);
    expect(loadKeepResponsive()).toBe(true);
  });
});
