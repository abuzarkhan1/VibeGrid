// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  APP_ICONS,
  APP_ICON_DEFAULT,
  loadAppIcon,
  saveAppIcon,
} from "./appIcon";

const data = new Map<string, string>();

beforeEach(() => {
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
});

afterEach(() => {
  data.clear();
  vi.unstubAllGlobals();
});

describe("app icon", () => {
  it("defaults to the Monochrome mark", () => {
    expect(APP_ICON_DEFAULT).toBe("mono");
    expect(loadAppIcon()).toBe("mono");
  });

  it("offers three professional colorways", () => {
    expect(APP_ICONS.map((icon) => icon.id)).toEqual([
      "midnight",
      "frost",
      "mono",
    ]);
    expect(APP_ICONS.map((icon) => icon.src)).toEqual([
      "/app-icons/midnight.png",
      "/app-icons/frost.png",
      "/app-icons/mono.png",
    ]);
  });

  it("remembers the chosen variant and ignores unknown values", () => {
    data.set("vibegrid.appIcon", "stitch");
    expect(loadAppIcon()).toBe(APP_ICON_DEFAULT);
    saveAppIcon("frost");
    expect(loadAppIcon()).toBe("frost");
    data.set("vibegrid.appIcon", "beta");
    expect(loadAppIcon()).toBe("mono");
  });
});
