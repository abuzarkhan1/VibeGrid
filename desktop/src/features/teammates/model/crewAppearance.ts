import { invoke, isTauri } from "@tauri-apps/api/core";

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

const PALETTE_CSS_MAPPING: ReadonlyArray<readonly [string, string]> = [
  ["canvas", "--color-background-base"],
  ["canvas", "--color-editor"],
  ["surface", "--color-surface"],
  ["sidebar", "--color-rail"],
  ["sidebar", "--color-chrome"],
  ["text", "--color-content"],
  ["textMuted", "--color-content-muted"],
  ["border", "--color-stroke"],
  ["accent", "--color-accent"],
];

let storageSyncBound = false;
let paletteHydrationSeq = 0;

function handleAppearanceStorageEvent(event: StorageEvent): void {
  if (event.key !== null && event.key !== CREW_APPEARANCE_STORAGE_KEY) return;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(CREW_APPEARANCE_CHANGED_EVENT));
  }
  void hydrateCustomThemePalette();
}

function ensureAppearanceStorageSync(): void {
  if (storageSyncBound || typeof window === "undefined") return;
  storageSyncBound = true;
  window.addEventListener("storage", handleAppearanceStorageEvent);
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

export type CustomThemePaletteRecord = {
  readonly id: string;
  readonly name: string;
  readonly appearance: "dark" | "light";
  readonly colors: Readonly<Record<string, string>>;
};

export function applyCustomThemePalette(palette: CustomThemePaletteRecord | null): void {
  ensureAppearanceStorageSync();
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  runThemeSweepTransition(() => {
    for (const [key, cssVar] of PALETTE_CSS_MAPPING) {
      if (palette && palette.colors[key]) {
        root.style.setProperty(cssVar, palette.colors[key]!);
      } else {
        root.style.removeProperty(cssVar);
      }
    }
    if (palette) {
      root.dataset.crewCustomPalette = palette.id;
    } else {
      delete root.dataset.crewCustomPalette;
    }
  });
}

export async function hydrateCustomThemePalette(): Promise<void> {
  ensureAppearanceStorageSync();
  const seq = ++paletteHydrationSeq;
  const paletteId = loadCrewAppearance().customPaletteId;
  if (!paletteId) {
    if (
      typeof document !== "undefined" &&
      document.documentElement.dataset.crewCustomPalette
    ) {
      applyCustomThemePalette(null);
    }
    return;
  }
  if (!isTauri()) return;
  try {
    const rows = await invoke<CustomThemePaletteRecord[]>("theme_palettes_list");
    if (seq !== paletteHydrationSeq) return;
    const found = Array.isArray(rows)
      ? (rows.find((p) => p.id === paletteId) ?? null)
      : null;
    applyCustomThemePalette(found);
  } catch {
    if (seq === paletteHydrationSeq) {
      applyCustomThemePalette(null);
    }
  }
}

export function runThemeSweepTransition(applyTheme: () => void): void {
  const doc = document as Document & {
    startViewTransition?: (cb: () => void) => { finished: Promise<void> };
  };
  const reduced =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduced || typeof doc.startViewTransition !== "function") {
    applyTheme();
    return;
  }
  doc.startViewTransition(() => {
    applyTheme();
  });
}
