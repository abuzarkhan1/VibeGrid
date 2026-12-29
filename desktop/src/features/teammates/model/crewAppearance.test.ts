// @vitest-environment happy-dom
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { contrastRatio } from "./bubbleInk";
import {
  CREW_APPLIED_PALETTE_CACHE_KEY,
  PALETTE_CSS_MAPPING,
  applyCachedCustomThemePaletteSync,
  applyCustomThemePalette,
  hydrateCustomThemePalette,
  reconcileCoreThemeForPalette,
  resetCrewAppearanceRuntimeForTests,
  resolveCrewBubblePresentation,
  saveCrewAppearance,
  type CustomThemePaletteRecord,
} from "./crewAppearance";
import { computeSweepCircle, runThemeSweep } from "../../../shared/lib/themeSweep";
import { CrewBackdropLayer } from "../ui/CrewBackdropLayer";
import { TeammatesSettingsPage } from "../ui/TeammatesSettingsPage";
import { saveCrewLocale } from "./crewI18n";

const invokeMock = vi.fn();
const isTauriMock = vi.fn(() => false);

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  isTauri: () => isTauriMock(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

const FULL_PALETTE: CustomThemePaletteRecord = {
  id: "nordic-light",
  name: "Nordic Light",
  appearance: "light",
  colors: {
    canvas: "#f7f8fb",
    surface: "#ffffff",
    sidebar: "#eef1f6",
    text: "#111827",
    textMuted: "#4b5563",
    border: "#d1d5db",
    accent: "#2563eb",
    success: "#15803d",
    warning: "#b45309",
    danger: "#b91c1c",
  },
};

const SEVEN_KEY_PALETTE: CustomThemePaletteRecord = {
  id: "obsidian-dark",
  name: "Obsidian Dark",
  appearance: "dark",
  colors: {
    canvas: "#101218",
    surface: "#181c24",
    sidebar: "#0c0e13",
    text: "#f1f5f9",
    textMuted: "#94a3b8",
    border: "#2a3140",
    accent: "#60a5fa",
  },
};

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  invokeMock.mockReset();
  isTauriMock.mockReturnValue(false);
  resetCrewAppearanceRuntimeForTests();
  document.documentElement.removeAttribute("style");
  document.documentElement.className = "";
  delete document.documentElement.dataset.crewCustomPalette;
  delete document.documentElement.dataset.motion;
  saveCrewLocale("en");
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  container?.remove();
  container = null;
  document.documentElement.removeAttribute("style");
  document.documentElement.className = "";
  delete document.documentElement.dataset.crewCustomPalette;
  delete document.documentElement.dataset.motion;
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("crewAppearance & themeSweep", () => {
  it("strips fill in flat bubble style while keeping >= 4.5:1 text contrast on light and dark canvases", () => {
    const lightFlat = resolveCrewBubblePresentation("flat", {
      accentHex: "#1a80fa",
      surfaceBgHex: "#f1eee7",
      inkHex: "#111827",
    });
    expect(lightFlat.strippedFill).toBe(true);
    expect(lightFlat.background).toBe("transparent");
    expect(contrastRatio(lightFlat.ink, "#f1eee7")).toBeGreaterThanOrEqual(4.5);

    const lightFlatPoorInk = resolveCrewBubblePresentation("flat", {
      accentHex: "#1a80fa",
      surfaceBgHex: "#ffffff",
      inkHex: "#ffffff",
    });
    expect(lightFlatPoorInk.strippedFill).toBe(true);
    expect(contrastRatio(lightFlatPoorInk.ink, "#ffffff")).toBeGreaterThanOrEqual(4.5);

    const darkFlat = resolveCrewBubblePresentation("flat", {
      accentHex: "#7aa2f7",
      surfaceBgHex: "#191c20",
      inkHex: "#f1f5f9",
    });
    expect(darkFlat.strippedFill).toBe(true);
    expect(darkFlat.background).toBe("transparent");
    expect(contrastRatio(darkFlat.ink, "#191c20")).toBeGreaterThanOrEqual(4.5);

    const css = fs.readFileSync(
      path.resolve(process.cwd(), "src/features/teammates/styles/teammates.css"),
      "utf8",
    );
    const flatRule = css.match(
      /\.tm-shell\[data-bubble-style="flat"\]\s+\.tm-bubble--mate,\s*\.tm-shell\[data-bubble-style="flat"\]\s+\.tm-bubble--tinted\s*\{([^}]+)\}/,
    );
    expect(flatRule).not.toBeNull();
    expect(flatRule![1]).toContain("background: transparent");
    expect(flatRule![1]).toContain("color: var(--tm-ink)");
  });

  it("maps all 10 palette keys to verified index.css variables, maps optionals only when present, and removes every property on clear", () => {
    const indexCss = fs.readFileSync(
      path.resolve(process.cwd(), "src/styles/index.css"),
      "utf8",
    );
    for (const [, cssVar] of PALETTE_CSS_MAPPING) {
      expect(indexCss).toContain(`${cssVar}:`);
    }

    const mappedKeys = new Set(PALETTE_CSS_MAPPING.map(([k]) => k));
    for (const key of [
      "canvas",
      "surface",
      "sidebar",
      "text",
      "textMuted",
      "border",
      "accent",
      "success",
      "warning",
      "danger",
    ]) {
      expect(mappedKeys.has(key)).toBe(true);
    }

    applyCustomThemePalette(FULL_PALETTE, { animate: false, reconcileCoreTheme: false });
    const rootStyle = document.documentElement.style;
    expect(rootStyle.getPropertyValue("--color-background-base")).toBe("#f7f8fb");
    expect(rootStyle.getPropertyValue("--color-editor")).toBe("#f7f8fb");
    expect(rootStyle.getPropertyValue("--color-surface")).toBe("#ffffff");
    expect(rootStyle.getPropertyValue("--color-rail")).toBe("#eef1f6");
    expect(rootStyle.getPropertyValue("--color-chrome")).toBe("#eef1f6");
    expect(rootStyle.getPropertyValue("--color-content")).toBe("#111827");
    expect(rootStyle.getPropertyValue("--color-content-muted")).toBe("#4b5563");
    expect(rootStyle.getPropertyValue("--color-stroke")).toBe("#d1d5db");
    expect(rootStyle.getPropertyValue("--color-border")).toBe("#d1d5db");
    expect(rootStyle.getPropertyValue("--color-accent")).toBe("#2563eb");
    expect(rootStyle.getPropertyValue("--color-state-done")).toBe("#15803d");
    expect(rootStyle.getPropertyValue("--color-state-waiting")).toBe("#b45309");
    expect(rootStyle.getPropertyValue("--color-warn-fg")).toBe("#b45309");
    expect(rootStyle.getPropertyValue("--color-state-danger")).toBe("#b91c1c");
    expect(rootStyle.getPropertyValue("--color-danger-fg")).toBe("#b91c1c");
    expect(document.documentElement.dataset.crewCustomPalette).toBe("nordic-light");

    applyCustomThemePalette(SEVEN_KEY_PALETTE, { animate: false, reconcileCoreTheme: false });
    expect(rootStyle.getPropertyValue("--color-accent")).toBe("#60a5fa");
    expect(rootStyle.getPropertyValue("--color-state-done")).toBe("");
    expect(rootStyle.getPropertyValue("--color-state-waiting")).toBe("");
    expect(rootStyle.getPropertyValue("--color-warn-fg")).toBe("");
    expect(rootStyle.getPropertyValue("--color-state-danger")).toBe("");
    expect(rootStyle.getPropertyValue("--color-danger-fg")).toBe("");

    applyCustomThemePalette(null, { animate: false, reconcileCoreTheme: false });
    for (const [, cssVar] of PALETTE_CSS_MAPPING) {
      expect(rootStyle.getPropertyValue(cssVar)).toBe("");
    }
    expect(document.documentElement.dataset.crewCustomPalette).toBeUndefined();
  });

  it("reconciles core theme on light/dark mismatch, restores previous on Default, and returns a localized hint instead of leaving Glass", () => {
    const darkToLight = reconcileCoreThemeForPalette("light", "dark", null);
    expect(darkToLight.nextCoreTheme).toBe("light");
    expect(darkToLight.nextPreviousCoreTheme).toBe("dark");
    expect(darkToLight.hint).toBeNull();

    const lightToDark = reconcileCoreThemeForPalette("dark", "light", null);
    expect(lightToDark.nextCoreTheme).toBe("dark");
    expect(lightToDark.nextPreviousCoreTheme).toBe("light");
    expect(lightToDark.hint).toBeNull();

    const restoreDefault = reconcileCoreThemeForPalette(null, "light", "dark");
    expect(restoreDefault.nextCoreTheme).toBe("dark");
    expect(restoreDefault.nextPreviousCoreTheme).toBeNull();
    expect(restoreDefault.hint).toBeNull();

    const glassLight = reconcileCoreThemeForPalette("light", "glass", null);
    expect(glassLight.nextCoreTheme).toBeNull();
    expect(glassLight.nextPreviousCoreTheme).toBeNull();
    expect(glassLight.hintKey).toBe("crew.appearance.glassPaletteHint");
    expect(glassLight.hint).toBeTruthy();

    saveCrewLocale("es");
    const glassEs = reconcileCoreThemeForPalette("dark", "glass", null);
    expect(glassEs.nextCoreTheme).toBeNull();
    expect(glassEs.hint).toBeTruthy();
    expect(glassEs.hint).not.toBe(glassLight.hint);

    localStorage.setItem("vibegrid.colorScheme", "dark");
    const result1 = applyCustomThemePalette(FULL_PALETTE, {
      animate: false,
      reconcileCoreTheme: true,
    });
    expect(result1.hint).toBeNull();
    expect(localStorage.getItem("vibegrid.colorScheme")).toBe("light");
    expect(document.documentElement.classList.contains("theme-light")).toBe(true);

    applyCustomThemePalette(null, { animate: false, reconcileCoreTheme: true });
    expect(localStorage.getItem("vibegrid.colorScheme")).toBe("dark");
    expect(document.documentElement.classList.contains("theme-light")).toBe(false);
  });

  it("applies cached palette synchronously before mount without startViewTransition and skips animation on initial hydration", async () => {
    const startViewTransition = vi.fn((cb: () => void) => {
      cb();
      return { ready: Promise.resolve(), finished: Promise.resolve() };
    });
    Object.defineProperty(document, "startViewTransition", {
      value: startViewTransition,
      configurable: true,
      writable: true,
    });

    saveCrewAppearance({ customPaletteId: FULL_PALETTE.id });
    localStorage.setItem(CREW_APPLIED_PALETTE_CACHE_KEY, JSON.stringify(FULL_PALETTE));

    const applied = applyCachedCustomThemePaletteSync();
    expect(applied?.id).toBe(FULL_PALETTE.id);
    expect(document.documentElement.style.getPropertyValue("--color-accent")).toBe("#2563eb");
    expect(startViewTransition).not.toHaveBeenCalled();

    isTauriMock.mockReturnValue(true);
    invokeMock.mockResolvedValueOnce([FULL_PALETTE]);
    await hydrateCustomThemePalette();
    expect(startViewTransition).not.toHaveBeenCalled();
    expect(document.documentElement.dataset.crewCustomPalette).toBe(FULL_PALETTE.id);
  });

  it("runs circular clip-path sweep through startViewTransition and falls back cleanly when unavailable or reduced motion", async () => {
    const applied = vi.fn();
    Object.defineProperty(document, "startViewTransition", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    runThemeSweep(applied);
    expect(applied).toHaveBeenCalledTimes(1);

    const animateSpy = vi.fn();
    Object.defineProperty(document.documentElement, "animate", {
      value: animateSpy,
      configurable: true,
      writable: true,
    });
    const startViewTransition = vi.fn((cb: () => void) => {
      cb();
      return { ready: Promise.resolve(), finished: Promise.resolve() };
    });
    Object.defineProperty(document, "startViewTransition", {
      value: startViewTransition,
      configurable: true,
      writable: true,
    });

    const toggleEl = document.createElement("button");
    toggleEl.getBoundingClientRect = () =>
      ({
        left: 100,
        top: 60,
        width: 40,
        height: 20,
        right: 140,
        bottom: 80,
        x: 100,
        y: 60,
        toJSON: () => ({}),
      }) as DOMRect;

    const geom = computeSweepCircle(toggleEl, { width: 1000, height: 800 });
    expect(geom.x).toBe(120);
    expect(geom.y).toBe(70);
    expect(geom.startClipPath).toBe("circle(0px at 120px 70px)");
    expect(geom.endClipPath).toContain("at 120px 70px)");

    runThemeSweep(applied, { origin: toggleEl });
    await Promise.resolve();
    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(animateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        clipPath: [
          expect.stringMatching(/^circle\(0px at 120px 70px\)$/),
          expect.stringMatching(/^circle\(.+px at 120px 70px\)$/),
        ],
      }),
      expect.objectContaining({ pseudoElement: "::view-transition-new(root)" }),
    );

    startViewTransition.mockClear();
    document.documentElement.dataset.motion = "reduced";
    runThemeSweep(applied, { origin: toggleEl });
    expect(startViewTransition).not.toHaveBeenCalled();
    expect(applied).toHaveBeenCalledTimes(3);
  });

  it("renders CrewBackdropLayer only for safe backdrop URLs or non-empty texture kinds", () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root!.render(createElement(CrewBackdropLayer, { backdrop: "none", backdropImageUrl: null }));
    });
    expect(container.innerHTML).toBe("");

    act(() => {
      root!.render(
        createElement(CrewBackdropLayer, {
          backdrop: "none",
          backdropImageUrl: "javascript:alert(1)",
        }),
      );
    });
    expect(container.querySelector('[data-crew-custom-backdrop="true"]')).toBeNull();

    act(() => {
      root!.render(
        createElement(CrewBackdropLayer, {
          backdrop: "ambient-mesh",
          backdropImageUrl: "data:image/png;base64,iVBORw0KGgo=",
        }),
      );
    });
    expect(container.querySelector('[data-crew-custom-backdrop="true"]')).not.toBeNull();
  });

  it("auto-loads themes in Settings, shows folder path, supports open/create example, and shows Glass hint", async () => {
    isTauriMock.mockReturnValue(true);
    localStorage.setItem("vibegrid.colorScheme", "glass");
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "theme_palettes_list") return [FULL_PALETTE];
      if (cmd === "theme_palettes_dir_path") return "/Users/tester/Library/Application Support/VibeGrid/themes";
      if (cmd === "theme_palettes_open_dir") return "/Users/tester/Library/Application Support/VibeGrid/themes";
      if (cmd === "theme_palettes_create_example") return SEVEN_KEY_PALETTE;
      if (cmd === "theme_palettes_watch_start" || cmd === "theme_palettes_watch_stop") return null;
      return null;
    });

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(createElement(TeammatesSettingsPage, { recents: [], autoLoadThemes: true }));
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(invokeMock).toHaveBeenCalledWith("theme_palettes_list");
    expect(invokeMock).toHaveBeenCalledWith("theme_palettes_dir_path");
    expect(invokeMock).toHaveBeenCalledWith("theme_palettes_watch_start");
    expect(container.querySelector("[data-themes-dir-path]")?.textContent).toContain(
      "/Users/tester/Library/Application Support/VibeGrid/themes",
    );

    const openBtn = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent === "Open themes folder",
    )!;
    expect(openBtn).toBeTruthy();
    await act(async () => {
      openBtn.click();
    });
    expect(invokeMock).toHaveBeenCalledWith("theme_palettes_open_dir");

    const exampleBtn = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent === "Create example palette",
    )!;
    expect(exampleBtn).toBeTruthy();
    await act(async () => {
      exampleBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(invokeMock).toHaveBeenCalledWith("theme_palettes_create_example");
    expect(container.textContent).toContain("Obsidian Dark");

    const select = container.querySelector<HTMLSelectElement>(
      'select[aria-label="Custom JSON theme palette"]',
    )!;
    expect(select).not.toBeNull();
    await act(async () => {
      select.value = FULL_PALETTE.id;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(localStorage.getItem("vibegrid.colorScheme")).toBe("glass");
    expect(container.querySelector('[data-crew-glass-palette-hint="true"]')?.textContent).toContain(
      "Liquid Glass",
    );

    await act(async () => {
      root!.unmount();
      root = null;
    });
    expect(invokeMock).toHaveBeenCalledWith("theme_palettes_watch_stop");
  });
});
