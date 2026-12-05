import { beforeEach, describe, expect, it } from "vitest";
import { IS_MAC } from "../../../platform/tauri/platform";
import {
  APPSNAP_AUDIO_LEVELS_DEFAULT,
  APPSNAP_DEFAULT_SHORTCUT,
  APPSNAP_ENABLED_DEFAULT,
  loadAppSnapAudioLevels,
  loadAppSnapEnabled,
  loadAppSnapExclusions,
  loadAppSnapShortcut,
  parseAppSnapExclusions,
  saveAppSnapAudioLevels,
  saveAppSnapEnabled,
  saveAppSnapExclusions,
  saveAppSnapShortcut,
  saveQuickComposerShortcut,
  validateKeybindingShortcut,
} from "./settings";

const ENABLED_KEY = "vibegrid.appsnapEnabled";
const SHORTCUT_KEY = "vibegrid.appsnapShortcut";
const AUDIO_KEY = "vibegrid.appsnapAudioLevels";
const EXCLUSIONS_KEY = "vibegrid.appsnapExclusions";

function mockLocalStorage() {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
    clear: () => {
      data.clear();
    },
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
  });
}

beforeEach(mockLocalStorage);

describe("appsnap settings", () => {
  it("starts off with the system-level shortcut and no exclusions", () => {
    expect(APPSNAP_ENABLED_DEFAULT).toBe(false);
    expect(APPSNAP_AUDIO_LEVELS_DEFAULT).toBe(false);
    expect(loadAppSnapEnabled()).toBe(false);
    expect(loadAppSnapAudioLevels()).toBe(false);
    expect(loadAppSnapShortcut()).toBe(APPSNAP_DEFAULT_SHORTCUT);
    expect(APPSNAP_DEFAULT_SHORTCUT).toBe("Command+Option+Digit6");
    expect(loadAppSnapExclusions()).toEqual([]);
  });

  it("persists the switches and the shortcut", () => {
    saveAppSnapEnabled(true);
    saveAppSnapAudioLevels(true);
    saveAppSnapShortcut("Command+Option+KeyL");
    expect(localStorage.getItem(ENABLED_KEY)).toBe("1");
    expect(localStorage.getItem(AUDIO_KEY)).toBe("1");
    expect(localStorage.getItem(SHORTCUT_KEY)).toBe("Command+Option+KeyL");
    expect(loadAppSnapEnabled()).toBe(true);
    expect(loadAppSnapAudioLevels()).toBe(true);
    expect(loadAppSnapShortcut()).toBe("Command+Option+KeyL");
  });

  it("ignores a stored chord that cannot be a global shortcut", () => {
    localStorage.setItem(SHORTCUT_KEY, "KeyL");
    expect(loadAppSnapShortcut()).toBe(APPSNAP_DEFAULT_SHORTCUT);
    localStorage.removeItem(SHORTCUT_KEY);
    saveAppSnapShortcut("KeyL");
    expect(localStorage.getItem(SHORTCUT_KEY)).toBeNull();
  });

  it("keeps the two composer shortcuts from claiming one chord", () => {
    const mod = IS_MAC ? "Command" : "Control";
    const alt = "Option";
    const quickComposer = `${mod}+Shift+Space`;
    saveQuickComposerShortcut(quickComposer);
    expect(() =>
      validateKeybindingShortcut("App: Capture App Window", quickComposer),
    ).toThrow("Already used by App: Quick Composer");
    const capture = `${mod}+${alt}+KeyL`;
    saveAppSnapShortcut(capture);
    expect(() =>
      validateKeybindingShortcut("App: Quick Composer", capture),
    ).toThrow("Already used by App: Capture App Window");
  });

  it("reads a pasted exclusion list and persists a clean one", () => {
    expect(
      parseAppSnapExclusions(
        " com.a.example \ncom.b.example, com.a.example\n\n",
      ),
    ).toEqual(["com.a.example", "com.b.example"]);
    saveAppSnapExclusions([" com.a.example ", "", "com.b.example"]);
    expect(localStorage.getItem(EXCLUSIONS_KEY)).toBe(
      JSON.stringify(["com.a.example", "com.b.example"]),
    );
    expect(loadAppSnapExclusions()).toEqual(["com.a.example", "com.b.example"]);
  });

  it("survives a malformed exclusion list", () => {
    localStorage.setItem(EXCLUSIONS_KEY, "not-json");
    expect(loadAppSnapExclusions()).toEqual([]);
    localStorage.setItem(EXCLUSIONS_KEY, JSON.stringify(["", 4, "com.c"]));
    expect(loadAppSnapExclusions()).toEqual(["com.c"]);
  });
});
