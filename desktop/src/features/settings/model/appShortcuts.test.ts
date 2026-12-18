import { beforeEach, describe, expect, it } from "vitest";
import { isCanvasEditorFocused, resolveAppShortcut } from "./appShortcuts";
import { saveKeybindingOverride } from "./settings";

function key(partial: Partial<Parameters<typeof resolveAppShortcut>[0]>) {
  return {
    code: "",
    key: "",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    ...partial,
  };
}

describe("resolveAppShortcut", () => {
  beforeEach(() => {
    const data = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => data.get(k) ?? null,
        setItem: (k: string, v: string) => void data.set(k, v),
        removeItem: (k: string) => void data.delete(k),
      },
    });
  });

  it("toggles the mono with Mod+I", () => {
    expect(resolveAppShortcut(key({ key: "i", metaKey: true }))).toBe(
      "App: Toggle Mono",
    );
    // Shift modifies the chord rather than repeating it: Mod+Shift+I opens the
    // inbox and must never toggle the mono.
    expect(
      resolveAppShortcut(key({ key: "I", metaKey: true, shiftKey: true })),
    ).not.toBe("App: Toggle Mono");
  });

  it("opens the inbox and notes with Mod+Shift+I and Mod+Shift+O", () => {
    expect(
      resolveAppShortcut(key({ key: "i", metaKey: true, shiftKey: true })),
    ).toBe("App: Inbox");
    expect(
      resolveAppShortcut(key({ key: "o", metaKey: true, shiftKey: true })),
    ).toBe("App: Notes");
  });

  it("resolves the Canvas toggle with Mod+Shift+E", () => {
    expect(
      resolveAppShortcut(key({ key: "e", metaKey: true, shiftKey: true })),
    ).toBe("App: Canvas");
    // Plain Mod+E must not toggle the Canvas view.
    expect(resolveAppShortcut(key({ key: "e", metaKey: true }))).toBeNull();
  });

  it("yields workspace shortcuts while the Design Canvas editor is focused", () => {
    const editorNode = {
      closest: (selector: string) =>
        selector === "[data-canvas-editor]" ? editorNode : null,
    };
    const elsewhere = { closest: () => null };
    expect(isCanvasEditorFocused(editorNode, null)).toBe(true);
    expect(isCanvasEditorFocused(elsewhere, editorNode)).toBe(true);
    expect(isCanvasEditorFocused(elsewhere, elsewhere)).toBe(false);
    expect(isCanvasEditorFocused(null, null)).toBe(false);
  });

  it("honours a disabled Canvas shortcut", () => {
    saveKeybindingOverride("App: Canvas", { disabled: true });
    expect(
      resolveAppShortcut(key({ key: "e", metaKey: true, shiftKey: true })),
    ).toBeNull();
  });

  it("resolves the default app chords", () => {
    expect(resolveAppShortcut(key({ key: "k", metaKey: true }))).toBe(
      "App: Search",
    );
    expect(
      resolveAppShortcut(key({ key: "P", metaKey: true, shiftKey: true })),
    ).toBe("App: Command Palette");
    expect(resolveAppShortcut(key({ key: ",", ctrlKey: true }))).toBe(
      "App: Settings",
    );
    expect(
      resolveAppShortcut(key({ key: "b", metaKey: true, shiftKey: true })),
    ).toBe("App: Toggle Session Sidebar");
  });

  it("ignores a chord while an IME is composing", () => {
    // The maintainer's blocker: these used to fire mid-composition.
    for (const chord of [
      { key: "k", metaKey: true },
      { key: "P", metaKey: true, shiftKey: true },
      { key: ",", ctrlKey: true },
      { key: "b", metaKey: true, shiftKey: true },
      { key: "f", metaKey: true, shiftKey: true },
    ]) {
      expect(
        resolveAppShortcut(key({ ...chord, isComposing: true })),
      ).toBeNull();
    }
  });

  it("ignores a rebound chord while composing", () => {
    saveKeybindingOverride("App: Search", { shortcut: "Command+Shift+KeyM" });
    expect(
      resolveAppShortcut(
        key({
          key: "M",
          code: "KeyM",
          metaKey: true,
          shiftKey: true,
          isComposing: true,
        }),
      ),
    ).toBeNull();
  });

  it("fires a rebound chord and drops the default it replaced", () => {
    saveKeybindingOverride("App: Search", { shortcut: "Command+Shift+KeyM" });
    expect(
      resolveAppShortcut(
        key({ key: "M", code: "KeyM", metaKey: true, shiftKey: true }),
      ),
    ).toBe("App: Search");
    expect(resolveAppShortcut(key({ key: "k", metaKey: true }))).toBeNull();
  });

  it("requires a primary modifier and refuses Alt", () => {
    expect(resolveAppShortcut(key({ key: "k" }))).toBeNull();
    expect(
      resolveAppShortcut(key({ key: "k", metaKey: true, altKey: true })),
    ).toBeNull();
  });

  it("honours a disabled command", () => {
    saveKeybindingOverride("App: Search", { disabled: true });
    expect(resolveAppShortcut(key({ key: "k", metaKey: true }))).toBeNull();
  });
});
