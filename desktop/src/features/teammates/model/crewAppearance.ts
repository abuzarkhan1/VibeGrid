import { SIGNATURE_CHANGE, SIGNATURE_ID } from "../../themes/signature/definition";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import {
  applyThemePreference,
  loadThemePreference,
  resolveColorScheme,
  saveThemePreference,
  type ColorScheme,
  type ThemePreference,
} from "../../settings/model/appearance";
import {
  runThemeSweep,
  type ThemeSweepOptions,
  type ThemeSweepOrigin,
} from "../../../shared/lib/themeSweep";
import {
  BUBBLE_TEXT_CONTRAST,
  bubbleColors,
  contrastRatio,
} from "./bubbleInk";
import { translateCrew, type CrewMessageKey } from "./crewI18n";

export type CrewBubbleStyle = "tinted" | "flat";
export type CrewBackdropKind = "none" | "subtle-grid" | "ambient-mesh";

export type CrewAppearancePrefs = {
  readonly bubbleStyle: CrewBubbleStyle;
  readonly backdrop: CrewBackdropKind;
  readonly customPaletteId: string | null;
  readonly backdropImageUrl?: string | null;
};

export function isSafeBackdropImageUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  return (
    trimmed.startsWith("asset:") ||
    trimmed.startsWith("http://asset.localhost") ||
    trimmed.startsWith("https://asset.localhost") ||
    trimmed.startsWith("data:image/")
  );
}

export const CREW_APPEARANCE_STORAGE_KEY = "vibegrid:crew-appearance";
export const CREW_APPEARANCE_CHANGED_EVENT = "vibegrid:crew-appearance-changed";
export const CREW_APPLIED_PALETTE_CACHE_KEY = "vibegrid:crew-applied-palette-cache:v1";
export const CREW_PREVIOUS_CORE_THEME_KEY = "vibegrid:crew-previous-core-theme:v1";
export const CREW_THEME_PALETTES_CHANGED_EVENT = "crew-theme-palettes-changed";

export const PALETTE_CSS_MAPPING: ReadonlyArray<readonly [string, string]> = [
  ["canvas", "--color-background-base"],
  ["canvas", "--color-editor"],
  ["surface", "--color-surface"],
  ["sidebar", "--color-rail"],
  ["sidebar", "--color-chrome"],
  ["text", "--color-content"],
  ["textMuted", "--color-content-muted"],
  ["border", "--color-stroke"],
  ["border", "--color-border"],
  ["accent", "--color-accent"],
  ["success", "--color-state-done"],
  ["warning", "--color-state-waiting"],
  ["warning", "--color-warn-fg"],
  ["danger", "--color-state-danger"],
  ["danger", "--color-danger-fg"],
];

export type CustomThemePaletteRecord = {
  readonly id: string;
  readonly name: string;
  readonly appearance: "dark" | "light";
  readonly colors: Readonly<Record<string, string>>;
};

export type CoreThemeReconcileDecision = {
  readonly nextCoreTheme: ThemePreference | null;
  readonly nextPreviousCoreTheme: ThemePreference | null;
  readonly hint: string | null;
  readonly hintKey: CrewMessageKey | null;
};

export type ApplyCustomThemePaletteOptions = {
  readonly animate?: boolean;
  readonly origin?: ThemeSweepOrigin;
  readonly reconcileCoreTheme?: boolean;
};

export type CrewBubblePresentation = {
  readonly strippedFill: boolean;
  readonly background: string;
  readonly ink: string;
};

const DARK_INK = "#111111";
const LIGHT_INK = "#ffffff";

export function resolveCrewBubblePresentation(
  bubbleStyle: CrewBubbleStyle,
  options: {
    readonly accentHex?: string | null;
    readonly surfaceBgHex: string;
    readonly inkHex: string;
  },
): CrewBubblePresentation {
  const { accentHex, surfaceBgHex, inkHex } = options;
  if (bubbleStyle === "flat") {
    const providedContrast = contrastRatio(inkHex, surfaceBgHex);
    let ink = inkHex;
    if (providedContrast === null || providedContrast < BUBBLE_TEXT_CONTRAST) {
      const darkContrast = contrastRatio(DARK_INK, surfaceBgHex) ?? 0;
      const lightContrast = contrastRatio(LIGHT_INK, surfaceBgHex) ?? 0;
      ink = darkContrast >= lightContrast ? DARK_INK : LIGHT_INK;
    }
    return {
      strippedFill: true,
      background: "transparent",
      ink,
    };
  }
  if (accentHex) {
    const tinted = bubbleColors(accentHex);
    return {
      strippedFill: false,
      background: tinted.fill,
      ink: tinted.ink,
    };
  }
  return {
    strippedFill: false,
    background: surfaceBgHex,
    ink: inkHex,
  };
}

export function reconcileCoreThemeForPalette(
  paletteAppearance: "dark" | "light" | null,
  currentCoreTheme: ThemePreference,
  previousCoreTheme: ThemePreference | null,
  resolvedSystemScheme?: ColorScheme,
): CoreThemeReconcileDecision {
  if (paletteAppearance === null) {
    if (previousCoreTheme !== null && currentCoreTheme !== "glass") {
      return {
        nextCoreTheme: previousCoreTheme !== currentCoreTheme ? previousCoreTheme : null,
        nextPreviousCoreTheme: null,
        hint: null,
        hintKey: null,
      };
    }
    return {
      nextCoreTheme: null,
      nextPreviousCoreTheme: null,
      hint: null,
      hintKey: null,
    };
  }

  if (currentCoreTheme === "glass") {
    const hintKey: CrewMessageKey = "crew.appearance.glassPaletteHint";
    return {
      nextCoreTheme: null,
      nextPreviousCoreTheme: previousCoreTheme,
      hint: translateCrew(hintKey),
      hintKey,
    };
  }

  const effectiveCurrent: ColorScheme =
    currentCoreTheme === "system"
      ? (resolvedSystemScheme ?? resolveColorScheme("system"))
      : currentCoreTheme;

  if (effectiveCurrent !== paletteAppearance) {
    return {
      nextCoreTheme: paletteAppearance,
      nextPreviousCoreTheme: previousCoreTheme ?? currentCoreTheme,
      hint: null,
      hintKey: null,
    };
  }

  return {
    nextCoreTheme: null,
    nextPreviousCoreTheme: previousCoreTheme,
    hint: null,
    hintKey: null,
  };
}

let storageSyncBound = false;
let paletteHydrationSeq = 0;
let hasHydratedPalette = false;

export function resetCrewAppearanceRuntimeForTests(): void {
  paletteHydrationSeq = 0;
  hasHydratedPalette = false;
}

function isValidThemePreference(value: unknown): value is ThemePreference {
  return value === "dark" || value === "light" || value === "system" || value === "glass";
}

function loadPreviousCoreTheme(): ThemePreference | null {
  try {
    const raw = localStorage.getItem(CREW_PREVIOUS_CORE_THEME_KEY);
    return isValidThemePreference(raw) ? raw : null;
  } catch {
    return null;
  }
}

function savePreviousCoreTheme(value: ThemePreference | null): void {
  try {
    if (value === null) {
      localStorage.removeItem(CREW_PREVIOUS_CORE_THEME_KEY);
    } else {
      localStorage.setItem(CREW_PREVIOUS_CORE_THEME_KEY, value);
    }
  } catch {
  }
}

function isValidHexString(value: unknown): value is string {
  return typeof value === "string" && /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(value.trim());
}

function parseCachedPalette(raw: string | null): CustomThemePaletteRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CustomThemePaletteRecord>;
    if (
      typeof parsed.id !== "string" ||
      !parsed.id.trim() ||
      typeof parsed.name !== "string" ||
      (parsed.appearance !== "dark" && parsed.appearance !== "light") ||
      !parsed.colors ||
      typeof parsed.colors !== "object"
    ) {
      return null;
    }
    const colors: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed.colors)) {
      if (!isValidHexString(value)) return null;
      colors[key] = value.trim();
    }
    return {
      id: parsed.id,
      name: parsed.name,
      appearance: parsed.appearance,
      colors,
    };
  } catch {
    return null;
  }
}

function saveCachedCustomThemePalette(palette: CustomThemePaletteRecord | null): void {
  try {
    if (palette) {
      localStorage.setItem(CREW_APPLIED_PALETTE_CACHE_KEY, JSON.stringify(palette));
    } else {
      localStorage.removeItem(CREW_APPLIED_PALETTE_CACHE_KEY);
    }
  } catch {
  }
}

export function loadCachedCustomThemePalette(): CustomThemePaletteRecord | null {
  try {
    return parseCachedPalette(localStorage.getItem(CREW_APPLIED_PALETTE_CACHE_KEY));
  } catch {
    return null;
  }
}

function handleAppearanceStorageEvent(event: StorageEvent): void {
  if (event.key !== null && event.key !== CREW_APPEARANCE_STORAGE_KEY) return;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(CREW_APPEARANCE_CHANGED_EVENT));
  }
  void hydrateCustomThemePalette({ animate: false });
}

function ensureAppearanceStorageSync(): void {
  if (storageSyncBound || typeof window === "undefined") return;
  storageSyncBound = true;
  window.addEventListener("storage", handleAppearanceStorageEvent);
  window.addEventListener(SIGNATURE_CHANGE, () => {
    if (!document.documentElement.dataset.customTheme)
      applyCachedCustomThemePaletteSync();
  });
}

export function subscribeCrewAppearance(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  ensureAppearanceStorageSync();
  const onEvent = () => onChange();
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === CREW_APPEARANCE_STORAGE_KEY) {
      onChange();
    }
  };
  window.addEventListener(CREW_APPEARANCE_CHANGED_EVENT, onEvent);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CREW_APPEARANCE_CHANGED_EVENT, onEvent);
    window.removeEventListener("storage", onStorage);
  };
}

export function loadCrewAppearance(): CrewAppearancePrefs {
  try {
    const raw = localStorage.getItem(CREW_APPEARANCE_STORAGE_KEY);
    if (!raw) {
      return {
        bubbleStyle: "tinted",
        backdrop: "none",
        customPaletteId: null,
        backdropImageUrl: null,
      };
    }
    const parsed = JSON.parse(raw) as Partial<CrewAppearancePrefs>;
    return {
      bubbleStyle: parsed.bubbleStyle === "flat" ? "flat" : "tinted",
      backdrop:
        parsed.backdrop === "subtle-grid" || parsed.backdrop === "ambient-mesh"
          ? parsed.backdrop
          : "none",
      customPaletteId: typeof parsed.customPaletteId === "string" ? parsed.customPaletteId : null,
      backdropImageUrl: isSafeBackdropImageUrl(parsed.backdropImageUrl)
        ? parsed.backdropImageUrl!.trim()
        : null,
    };
  } catch {
    return {
      bubbleStyle: "tinted",
      backdrop: "none",
      customPaletteId: null,
      backdropImageUrl: null,
    };
  }
}

export function saveCrewAppearance(patch: Partial<CrewAppearancePrefs>): CrewAppearancePrefs {
  const next: CrewAppearancePrefs = { ...loadCrewAppearance(), ...patch };
  try {
    localStorage.setItem(CREW_APPEARANCE_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(CREW_APPEARANCE_CHANGED_EVENT));
  } catch {
  }
  return next;
}

function writePalettePropertiesToRoot(palette: CustomThemePaletteRecord | null): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (root.dataset.design === SIGNATURE_ID) return;
  for (const [key, cssVar] of PALETTE_CSS_MAPPING) {
    const value = palette?.colors[key];
    if (value) {
      root.style.setProperty(cssVar, value);
    } else {
      root.style.removeProperty(cssVar);
    }
  }
  if (palette) {
    root.dataset.crewCustomPalette = palette.id;
  } else {
    delete root.dataset.crewCustomPalette;
  }
}

export function applyCustomThemePalette(
  palette: CustomThemePaletteRecord | null,
  options: ApplyCustomThemePaletteOptions = {},
): CoreThemeReconcileDecision {
  ensureAppearanceStorageSync();
  const shouldReconcile = options.reconcileCoreTheme ?? true;
  const previousCoreTheme = loadPreviousCoreTheme();
  const decision: CoreThemeReconcileDecision = shouldReconcile
    ? reconcileCoreThemeForPalette(
        palette?.appearance ?? null,
        loadThemePreference(),
        previousCoreTheme,
      )
    : {
        nextCoreTheme: null,
        nextPreviousCoreTheme: previousCoreTheme,
        hint: null,
        hintKey: null,
      };

  saveCachedCustomThemePalette(palette);
  if (shouldReconcile) {
    savePreviousCoreTheme(decision.nextPreviousCoreTheme);
  }

  if (typeof document === "undefined") {
    return decision;
  }

  runThemeSweep(
    () => {
      if (shouldReconcile && decision.nextCoreTheme) {
        saveThemePreference(decision.nextCoreTheme);
        applyThemePreference(decision.nextCoreTheme);
      }
      writePalettePropertiesToRoot(palette);
    },
    {
      animate: options.animate ?? true,
      origin: options.origin,
    },
  );
  return decision;
}

export function applyCachedCustomThemePaletteSync(): CustomThemePaletteRecord | null {
  ensureAppearanceStorageSync();
  const desiredId = loadCrewAppearance().customPaletteId;
  if (!desiredId) return null;
  const cached = loadCachedCustomThemePalette();
  if (!cached || cached.id !== desiredId) return null;
  writePalettePropertiesToRoot(cached);
  return cached;
}

export async function hydrateCustomThemePalette(
  options: { readonly animate?: boolean; readonly reconcileCoreTheme?: boolean } = {},
): Promise<CustomThemePaletteRecord | null> {
  ensureAppearanceStorageSync();
  const isInitialHydration = !hasHydratedPalette;
  hasHydratedPalette = true;
  const shouldAnimate = isInitialHydration ? false : (options.animate ?? false);
  const shouldReconcile = options.reconcileCoreTheme ?? false;

  const seq = ++paletteHydrationSeq;
  const paletteId = loadCrewAppearance().customPaletteId;
  if (!paletteId) {
    if (
      typeof document !== "undefined" &&
      document.documentElement.dataset.crewCustomPalette
    ) {
      applyCustomThemePalette(null, {
        animate: shouldAnimate,
        reconcileCoreTheme: shouldReconcile,
      });
    } else {
      saveCachedCustomThemePalette(null);
    }
    return null;
  }
  if (!isTauri()) return null;
  try {
    const rows = await invoke<CustomThemePaletteRecord[]>("theme_palettes_list");
    if (seq !== paletteHydrationSeq) return null;
    const found = Array.isArray(rows)
      ? (rows.find((p) => p.id === paletteId) ?? null)
      : null;
    applyCustomThemePalette(found, {
      animate: shouldAnimate,
      reconcileCoreTheme: shouldReconcile,
    });
    return found;
  } catch {
    if (seq === paletteHydrationSeq) {
      applyCustomThemePalette(null, {
        animate: shouldAnimate,
        reconcileCoreTheme: shouldReconcile,
      });
    }
    return null;
  }
}

export function subscribeCustomThemePaletteHotReload(
  onPalettesChanged?: (palettes: CustomThemePaletteRecord[]) => void,
): () => void {
  if (!isTauri()) return () => {};
  let disposed = false;
  let unlisten: UnlistenFn | null = null;

  void invoke("theme_palettes_watch_start").catch(() => {});

  const reload = async () => {
    try {
      const rows = await invoke<CustomThemePaletteRecord[]>("theme_palettes_list");
      if (disposed || !Array.isArray(rows)) return;
      onPalettesChanged?.(rows);
      const activeId = loadCrewAppearance().customPaletteId;
      if (activeId) {
        const found = rows.find((p) => p.id === activeId) ?? null;
        applyCustomThemePalette(found, { animate: false, reconcileCoreTheme: false });
      }
    } catch {
    }
  };

  try {
    void listen(CREW_THEME_PALETTES_CHANGED_EVENT, () => {
      if (!disposed) void reload();
    })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});
  } catch {
  }

  return () => {
    disposed = true;
    unlisten?.();
    unlisten = null;
    void invoke("theme_palettes_watch_stop").catch(() => {});
  };
}

export function runThemeSweepTransition(
  applyTheme: () => void,
  options?: ThemeSweepOptions,
): void {
  runThemeSweep(applyTheme, options);
}
