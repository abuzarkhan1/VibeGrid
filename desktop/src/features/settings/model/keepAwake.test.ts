// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  KEEP_AWAKE_CHANGE_EVENT,
  KEEP_AWAKE_DEFAULT,
  keepAwakeHolds,
  loadKeepAwake,
  saveKeepAwake,
  subscribeKeepAwake,
} from "./keepAwake";

const KEEP_AWAKE_KEY = "vibegrid.keepAwake";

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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("keep awake", () => {
  it("defaults to off and holds nothing", () => {
    expect(loadKeepAwake()).toBe(KEEP_AWAKE_DEFAULT);
    expect(KEEP_AWAKE_DEFAULT).toBe("off");
    expect(keepAwakeHolds(KEEP_AWAKE_DEFAULT, true)).toBe(false);
  });

  it("reads the saved mode and ignores an unknown value", () => {
    localStorage.setItem(KEEP_AWAKE_KEY, "agent");
    expect(loadKeepAwake()).toBe("agent");
    localStorage.setItem(KEEP_AWAKE_KEY, "always");
    expect(loadKeepAwake()).toBe("always");
    localStorage.setItem(KEEP_AWAKE_KEY, "sometimes");
    expect(loadKeepAwake()).toBe(KEEP_AWAKE_DEFAULT);
  });

  it("falls back to off when storage refuses to read", () => {
    vi.spyOn(localStorage, "getItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });
    expect(loadKeepAwake()).toBe(KEEP_AWAKE_DEFAULT);
  });

  it("persists the picked mode before notifying listeners", () => {
    const listener = vi.fn((event: Event) => {
      expect((event as CustomEvent<string>).detail).toBe("always");
      expect(loadKeepAwake()).toBe("always");
    });
    const unsubscribe = subscribeKeepAwake(listener);
    saveKeepAwake("always");
    expect(localStorage.getItem(KEEP_AWAKE_KEY)).toBe("always");
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    saveKeepAwake("agent");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("keeps the picked mode in this window when the write fails", () => {
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("storage quota exceeded");
    });
    const dispatch = vi.spyOn(window, "dispatchEvent");
    expect(() => saveKeepAwake("agent")).not.toThrow();
    expect(loadKeepAwake()).toBe("agent");
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: KEEP_AWAKE_CHANGE_EVENT,
        detail: "agent",
      }),
    );
  });

  it("holds sleep for always and for agent mode only while an agent runs", () => {
    expect(keepAwakeHolds("off", true)).toBe(false);
    expect(keepAwakeHolds("agent", false)).toBe(false);
    expect(keepAwakeHolds("agent", true)).toBe(true);
    expect(keepAwakeHolds("always", false)).toBe(true);
  });
});
