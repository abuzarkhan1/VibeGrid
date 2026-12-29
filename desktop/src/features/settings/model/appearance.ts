import { presetWallpaper } from "./wallpapers";
import { initWorkspaceStyle } from "./workspaceStyle";
import { convertFileSrc } from "@tauri-apps/api/core";
import { isHexColor } from "../../../shared/lib/colorUtils";
import { IS_MAC } from "../../../platform/tauri/platform";
import { readFlag, writeFlag } from "./storageFlags";
import { applyUiScale, loadUiScale } from "./uiScale";
import {
  applyPreparedNewThreadBackground,
  clearPreparedNewThreadBackground,
} from "./newThreadBackgroundEffects";

const ACCENT_COLOR_KEY = "vibegrid.accentColor";
const THEME_HUE_KEY = "vibegrid.themeHue";
const THEME_SATURATION_KEY = "vibegrid.themeSaturation";
const THEME_DARK_LIGHTNESS_KEY = "vibegrid.themeDarkLightness";
const PROJECT_RAIL_OPEN_KEY = "vibegrid.projectRailOpen";
const SESSION_SIDEBAR_OPEN_KEY = "vibegrid.sessionSidebarOpen";
const SCHEME_KEY = "vibegrid.colorScheme";
const SIDEBAR_TAB_ORDER_KEY = "vibegrid.sidebarTabOrder";
const ENVIRONMENT_PANEL_OPEN_KEY = "vibegrid.environmentPanelOpen";
const PROJECT_RAIL_WIDTH_KEY = "vibegrid.projectRailWidth";
const WORKSPACE_SIDEBAR_WIDTH_KEY = "vibegrid.workspaceSidebarWidth";
const TRANSCRIPT_LAYOUT_KEY = "vibegrid.transcriptLayout";
const TRANSCRIPT_ANCHOR_KEY = "vibegrid.transcriptAnchor";
const GLASS_BACKGROUND_KEY = "vibegrid.glassBackgroundPath";
const DARK_BACKGROUND_KEY = "vibegrid.darkBackgroundPath";
const CHAT_BACKGROUND_PATH_KEY = "vibegrid.chatBackgroundPath";
const CHAT_BACKGROUND_OPACITY_KEY = "vibegrid.chatBackgroundOpacity";
const CHAT_BACKGROUND_EMPTY_OPACITY_KEY = "vibegrid.chatBackgroundEmptyOpacity";
const CHAT_BACKGROUND_SESSION_OPACITY_KEY =
  "vibegrid.chatBackgroundSessionOpacity";
const CHAT_BACKGROUND_SCOPE_KEY = "vibegrid.chatBackgroundScope";
const NEW_THREAD_BACKGROUND_EFFECT_KEY = "vibegrid.newThreadBackgroundEffect";
const CHANGES_VIEW_KEY = "vibegrid.changesView";
const DIFF_PALETTE_KEY = "vibegrid.diffPalette";
const SHOW_EXCLUDED_FILES_KEY = "vibegrid.showExcludedFiles";
const COMPOSER_FROST_KEY = "vibegrid.composerFrost";
const COMPOSER_WINTER_KEY = "vibegrid.composerWinter";
const COMPANION_PET_KEY = "vibegrid.companionPet";
let chatBackgroundRevision = Date.now();

export const CHAT_BACKGROUND_PATH_CHANGE_EVENT =
  "vibegrid:chat-background-path-change";

export type ColorScheme = "dark" | "light";
export type ThemePreference = ColorScheme | "system" | "glass";
export const THEME_PREFERENCE_CHANGE_EVENT = "vibegrid:theme-preference-change";
export type TranscriptLayout = "full" | "chat";
export type ChatBackgroundScope = "empty" | "all";
export type NewThreadBackgroundEffect =
  "none" | "dither" | "ascii" | "halftone" | "scanlines" | "gradient-blur";
export type ChangesView = "list" | "tree";
export type DiffPalette = "default" | "colorblind" | "high-contrast";

export const NEW_THREAD_BACKGROUND_EFFECTS: readonly NewThreadBackgroundEffect[] =
  ["none", "dither", "ascii", "halftone", "scanlines", "gradient-blur"];

export const NEW_THREAD_BACKGROUND_EFFECT_DEFAULT: NewThreadBackgroundEffect =
  "none";

export const NEW_THREAD_BACKGROUND_EFFECT_LABELS: Record<
  NewThreadBackgroundEffect,
  string
> = {
  none: "None",
  dither: "Dither",
  ascii: "ASCII",
  halftone: "Halftone",
  scanlines: "Scanlines",
  "gradient-blur": "Haze",
};

export const NEW_THREAD_BACKGROUND_EFFECT_DESCRIPTIONS: Record<
  NewThreadBackgroundEffect,
  string
> = {
  none: "Shows the original artwork.",
  dither: "Rebuilds the artwork with a dithered color palette.",
  ascii: "Recreates the artwork with colored characters on black.",
  halftone: "Renders the artwork as a detailed pattern of colored dots.",
  scanlines: "Adds a pronounced horizontal display-line texture.",
  "gradient-blur": "Blurs and fades the artwork into the background below.",
};

export const THEME_PREFERENCE_DEFAULT: ThemePreference = "glass";

export const ACCENT_COLOR_DEFAULT = null;

export const SCHEME_CHANGE_EVENT = "vibegrid:schemechange";

export const ACCENT_COLOR_CHANGE_EVENT = "vibegrid:accentcolorchange";

export const TRANSCRIPT_LAYOUT_DEFAULT: TranscriptLayout = "chat";

export const CHANGES_VIEW_DEFAULT: ChangesView = "list";

export const DIFF_PALETTE_DEFAULT: DiffPalette = "default";

export const TRANSCRIPT_ANCHOR_DEFAULT = true;

export const TRANSCRIPT_ANCHOR_CHANGE_EVENT = "vibegrid:transcriptanchorchange";

export const TRANSCRIPT_LAYOUT_CHANGE_EVENT = "vibegrid:transcriptlayoutchange";

export const SHOW_EXCLUDED_FILES_DEFAULT = false;

export const SHOW_EXCLUDED_FILES_CHANGE_EVENT =
  "vibegrid:showexcludedfileschange";

export const COMPOSER_FROST_DEFAULT = true;

export const COMPOSER_FROST_CHANGE_EVENT = "vibegrid:composerfrostchange";

export type SidebarTabId =
  | "review"
  | "terminal"
  | "browser"
  | "files"
  | "changes"
  | "sidechats"
  | "background";

const DEFAULT_SIDEBAR_TAB_ORDER: SidebarTabId[] = [];

export const THEME_HUE_MIN = 0;
export const THEME_HUE_MAX = 360;
export const THEME_HUE_DEFAULT = 240;

export const THEME_SATURATION_MIN = 0;
export const THEME_SATURATION_MAX = 100;
export const THEME_SATURATION_DEFAULT = 0;

export const THEME_DARK_LIGHTNESS_MIN = 0;
export const THEME_DARK_LIGHTNESS_MAX = 30;
export const THEME_DARK_LIGHTNESS_DEFAULT = 9;

export const PROJECT_RAIL_WIDTH_MIN = 220;
export const PROJECT_RAIL_WIDTH_MAX = 360;
export const PROJECT_RAIL_WIDTH_DEFAULT = 302;

export const WORKSPACE_SIDEBAR_WIDTH_MIN = 260;
export const WORKSPACE_SIDEBAR_WIDTH_DEFAULT = 380;

export const CHAT_BACKGROUND_OPACITY_MIN = 0.05;
export const CHAT_BACKGROUND_OPACITY_MAX = 0.65;
export const CHAT_BACKGROUND_OPACITY_DEFAULT = 0.24;
export const CHAT_BACKGROUND_EMPTY_OPACITY_DEFAULT = 1;
export const CHAT_BACKGROUND_SESSION_OPACITY_DEFAULT =
  CHAT_BACKGROUND_OPACITY_DEFAULT;
export const CHAT_BACKGROUND_SCOPE_DEFAULT: ChatBackgroundScope = "all";

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function readNumber(key: string): number | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeNumber(key: string, value: number) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
  }
}

function normalizeAccentColor(value: unknown): string | null {
  return typeof value === "string" && isHexColor(value)
    ? value.toLowerCase()
    : ACCENT_COLOR_DEFAULT;
}

function accentForeground(color: string): "#000000" | "#ffffff" {
  const channels = [1, 3, 5].map((offset) => {
    const value = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045
      ? value / 12.92
      : Math.pow((value + 0.055) / 1.055, 2.4);
  });
  const luminance =
    0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  return luminance > 0.179 ? "#000000" : "#ffffff";
}

export function resolveAccentColor(): string {
  return loadAccentColor() ?? (isLightScheme() ? "#0d0d0d" : "#fcfcfc");
}

export function loadAccentColor(): string | null {
  try {
    return normalizeAccentColor(localStorage.getItem(ACCENT_COLOR_KEY));
  } catch {
    return ACCENT_COLOR_DEFAULT;
  }
}

export function saveAccentColor(value: string | null) {
  try {
    const next = normalizeAccentColor(value);
    if (next == null) localStorage.removeItem(ACCENT_COLOR_KEY);
    else localStorage.setItem(ACCENT_COLOR_KEY, next);
  } catch {
  }
}

export function restoreAccentColorVariables() {
  const root = document.documentElement;
  const next = root.classList.contains("has-user-accent")
    ? loadAccentColor()
    : null;
  if (next == null) {
    root.style.removeProperty("--user-accent-color");
    root.style.removeProperty("--user-accent-foreground");
  } else {
    root.style.setProperty("--user-accent-color", next);
    root.style.setProperty("--user-accent-foreground", accentForeground(next));
  }
}

export function applyAccentColor(value: string | null) {
  const next = normalizeAccentColor(value);
  const root = document.documentElement;
  root.classList.toggle("has-user-accent", next != null);
  if (root.dataset.customTheme) {
    window.dispatchEvent(
      new CustomEvent<string | null>(ACCENT_COLOR_CHANGE_EVENT, {
        detail: next,
      }),
    );
    return next;
  }
  if (next == null) {
    root.style.removeProperty("--user-accent-color");
    root.style.removeProperty("--user-accent-foreground");
  } else {
    root.style.setProperty("--user-accent-color", next);
    root.style.setProperty("--user-accent-foreground", accentForeground(next));
  }
  window.dispatchEvent(
    new CustomEvent<string | null>(ACCENT_COLOR_CHANGE_EVENT, {
      detail: next,
    }),
  );
  return next;
}

export function loadThemeHue(): number {
  return Math.round(
    clamp(
      readNumber(THEME_HUE_KEY) ?? THEME_HUE_DEFAULT,
      THEME_HUE_MIN,
      THEME_HUE_MAX,
    ),
  );
}

export function saveThemeHue(value: number) {
  writeNumber(
    THEME_HUE_KEY,
    Math.round(clamp(value, THEME_HUE_MIN, THEME_HUE_MAX)),
  );
}

export function loadThemeSaturation(): number {
  return Math.round(
    clamp(
      readNumber(THEME_SATURATION_KEY) ?? THEME_SATURATION_DEFAULT,
      THEME_SATURATION_MIN,
      THEME_SATURATION_MAX,
    ),
  );
}

export function saveThemeSaturation(value: number) {
  writeNumber(
    THEME_SATURATION_KEY,
    Math.round(clamp(value, THEME_SATURATION_MIN, THEME_SATURATION_MAX)),
  );
}

export function loadThemeDarkLightness(): number {
  return Math.round(
    clamp(
      readNumber(THEME_DARK_LIGHTNESS_KEY) ?? THEME_DARK_LIGHTNESS_DEFAULT,
      THEME_DARK_LIGHTNESS_MIN,
      THEME_DARK_LIGHTNESS_MAX,
    ),
  );
}

export function saveThemeDarkLightness(value: number) {
  writeNumber(
    THEME_DARK_LIGHTNESS_KEY,
    Math.round(
      clamp(value, THEME_DARK_LIGHTNESS_MIN, THEME_DARK_LIGHTNESS_MAX),
    ),
  );
}

export function applyThemeDarkLightness(value: number) {
  const next = Math.round(
    clamp(value, THEME_DARK_LIGHTNESS_MIN, THEME_DARK_LIGHTNESS_MAX),
  );
  document.documentElement.style.setProperty(
    "--theme-dark-lightness",
    `${next}%`,
  );
  return next;
}

export function applyThemeTint(hue: number, saturation: number) {
  const nextHue = Math.round(clamp(hue, THEME_HUE_MIN, THEME_HUE_MAX));
  const nextSaturation = Math.round(
    clamp(saturation, THEME_SATURATION_MIN, THEME_SATURATION_MAX),
  );
  document.documentElement.style.setProperty("--theme-hue", String(nextHue));
  document.documentElement.style.setProperty(
    "--theme-saturation",
    `${nextSaturation}%`,
  );
  return { hue: nextHue, saturation: nextSaturation };
}

const THEME_KEYS = new Set([
  ACCENT_COLOR_KEY,
  THEME_HUE_KEY,
  THEME_SATURATION_KEY,
  THEME_DARK_LIGHTNESS_KEY,
  SCHEME_KEY,
]);

function applyStoredTheme() {
  applyAccentColor(loadAccentColor());
  applyThemeTint(loadThemeHue(), loadThemeSaturation());
  applyThemeDarkLightness(loadThemeDarkLightness());
  applyThemePreference(loadThemePreference());
}

export function initAppearance() {
  initWorkspaceStyle();
  document.documentElement.classList.toggle("is-mac", IS_MAC);
  applyStoredTheme();
  watchSystemColorScheme();
  window.addEventListener("storage", (event) => {
    if (event.key === null || THEME_KEYS.has(event.key)) applyStoredTheme();
  });
  applyChatBackground(loadChatBackgroundPath());
  applyChatBackgroundEmptyOpacity(loadChatBackgroundEmptyOpacity());
  applyChatBackgroundSessionOpacity(loadChatBackgroundSessionOpacity());
  applyChatBackgroundScope(loadChatBackgroundScope());
  applyDiffPalette(loadDiffPalette());
  void applyUiScale(loadUiScale());
}

function isThemePreference(value: unknown): value is ThemePreference {
  return (
    value === "dark" ||
    value === "light" ||
    value === "system" ||
    value === "glass"
  );
}

export function loadThemePreference(): ThemePreference {
  try {
    const raw = localStorage.getItem(SCHEME_KEY);
    return isThemePreference(raw) ? raw : THEME_PREFERENCE_DEFAULT;
  } catch {
    return THEME_PREFERENCE_DEFAULT;
  }
}

export function saveThemePreference(value: ThemePreference) {
  try {
    localStorage.setItem(SCHEME_KEY, value);
    window.dispatchEvent(new CustomEvent(THEME_PREFERENCE_CHANGE_EVENT, { detail: value }));
  } catch {
  }
}

function systemQuery(): MediaQueryList | null {
  if (typeof window === "undefined" || !window.matchMedia) return null;
  return window.matchMedia("(prefers-color-scheme: light)");
}

function systemColorScheme(): ColorScheme {
  return systemQuery()?.matches ? "light" : "dark";
}

export function resolveColorScheme(value: ThemePreference): ColorScheme {
  if (value === "system") return systemColorScheme();
  if (value === "glass") return "dark";
  return value;
}

export function isLightScheme(): boolean {
  return document.documentElement.classList.contains("theme-light");
}

export function isGlassTheme(): boolean {
  return document.documentElement.classList.contains("theme-glass");
}

export function applyThemePreference(value: ThemePreference): ColorScheme {
  const previousPath = loadChatBackgroundPath();
  const next = resolveColorScheme(value);
  const isGlass = value === "glass";
  document.documentElement.classList.toggle("theme-light", next === "light");
  document.documentElement.classList.toggle("theme-glass", isGlass);
  window.dispatchEvent(
    new CustomEvent<ColorScheme>(SCHEME_CHANGE_EVENT, { detail: next }),
  );
  const backgroundPath = loadChatBackgroundPath();
  if (previousPath !== backgroundPath) {
    applyChatBackground(backgroundPath);
    window.dispatchEvent(new Event(CHAT_BACKGROUND_PATH_CHANGE_EVENT));
  } else if (backgroundPath && document.documentElement.classList.contains("has-chat-background")) {
    renderChatBackground(backgroundPath);
  }
  return next;
}

export function watchSystemColorScheme() {
  const query = systemQuery();
  if (!query) return;
  query.addEventListener("change", () => {
    const preference = loadThemePreference();
    if (preference === "system") applyThemePreference(preference);
  });
}

function usesDarkBackground() {
  return typeof document !== "undefined" && !isGlassTheme() && !isLightScheme()
    && !document.documentElement.hasAttribute("data-custom-theme");
}

export function loadChatBackgroundPath(): string | null {
  try {
    if (typeof document !== "undefined" && isLightScheme() &&
        !document.documentElement.hasAttribute("data-custom-theme")) return null;
    if (typeof document !== "undefined" && isGlassTheme()) {
      const glass = localStorage.getItem(GLASS_BACKGROUND_KEY);
      if (glass !== null) return glass || null;
      const prior = localStorage.getItem(CHAT_BACKGROUND_PATH_KEY);
      return prior?.startsWith("builtin:") ? null : prior || null;
    }
    if (usesDarkBackground()) {
      const path = localStorage.getItem(DARK_BACKGROUND_KEY);
      if (path !== null) return path || null;
    }
    return localStorage.getItem(CHAT_BACKGROUND_PATH_KEY)?.trim() || null;
  } catch {
    return null;
  }
}

export function saveChatBackgroundPath(value: string | null) {
  try {
    if (usesDarkBackground()) localStorage.setItem(DARK_BACKGROUND_KEY, value ?? "");
    else if (typeof document !== "undefined" && isGlassTheme()) localStorage.setItem(GLASS_BACKGROUND_KEY, value ?? "");
    else if (value) localStorage.setItem(CHAT_BACKGROUND_PATH_KEY, value);
    else localStorage.removeItem(CHAT_BACKGROUND_PATH_KEY);
  } catch {
  }
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(CHAT_BACKGROUND_PATH_CHANGE_EVENT));
}

export function clearBackgroundReferences(path?: string) {
  try {
    for (const key of [CHAT_BACKGROUND_PATH_KEY, DARK_BACKGROUND_KEY, GLASS_BACKGROUND_KEY]) {
      if (!path || localStorage.getItem(key) === path) localStorage.removeItem(key);
    }
  } catch {
  }
  applyChatBackground(loadChatBackgroundPath());
  window.dispatchEvent(new Event(CHAT_BACKGROUND_PATH_CHANGE_EVENT));
}

export function subscribeChatBackgroundPath(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(CHAT_BACKGROUND_PATH_CHANGE_EVENT, onStoreChange);
  return () =>
    window.removeEventListener(
      CHAT_BACKGROUND_PATH_CHANGE_EVENT,
      onStoreChange,
    );
}

export function applyChatBackground(path: string | null) {
  const root = document.documentElement;
  root.classList.toggle("has-chat-background", !!path);
  root.classList.toggle("has-landscape", !!presetWallpaper(path));
  if (!path) {
    clearPreparedNewThreadBackground();
    return null;
  }
  chatBackgroundRevision += 1;
  renderChatBackground(path);
  return path;
}

export function chatBackgroundSrc(path: string | null): string | null {
  if (!path) return null;
  return presetWallpaper(path)?.src ?? `${convertFileSrc(path)}?v=${chatBackgroundRevision}`;
}

function isNewThreadBackgroundEffect(
  value: unknown,
): value is NewThreadBackgroundEffect {
  return NEW_THREAD_BACKGROUND_EFFECTS.includes(
    value as NewThreadBackgroundEffect,
  );
}

export function loadNewThreadBackgroundEffect(): NewThreadBackgroundEffect {
  try {
    const raw = localStorage.getItem(NEW_THREAD_BACKGROUND_EFFECT_KEY);
    return isNewThreadBackgroundEffect(raw)
      ? raw
      : NEW_THREAD_BACKGROUND_EFFECT_DEFAULT;
  } catch {
    return NEW_THREAD_BACKGROUND_EFFECT_DEFAULT;
  }
}

export function saveNewThreadBackgroundEffect(
  effect: NewThreadBackgroundEffect,
) {
  try {
    localStorage.setItem(NEW_THREAD_BACKGROUND_EFFECT_KEY, effect);
  } catch {
  }
}

function renderChatBackground(
  path: string,
  effect = loadNewThreadBackgroundEffect(),
) {
  const src = chatBackgroundSrc(path);
  if (!src) return;
  void applyPreparedNewThreadBackground(
    `${path}?v=${chatBackgroundRevision}`,
    src,
    isGlassTheme() && effect === "ascii" ? "none" : effect,
    isLightScheme(),
    effect === "ascii" ? resolveAccentColor() : undefined,
  );
}

export function applyNewThreadBackgroundEffect(
  effect: NewThreadBackgroundEffect,
) {
  const path = loadChatBackgroundPath();
  if (path) renderChatBackground(path, effect);
  return effect;
}

export function setNewThreadBackgroundEffect(
  effect: NewThreadBackgroundEffect,
) {
  saveNewThreadBackgroundEffect(effect);
  applyNewThreadBackgroundEffect(effect);
  window.dispatchEvent(new Event(CHAT_BACKGROUND_PATH_CHANGE_EVENT));
}

export function loadChatBackgroundOpacity(): number {
  return loadChatBackgroundOpacityValue(CHAT_BACKGROUND_EMPTY_OPACITY_KEY);
}

export function saveChatBackgroundOpacity(value: number) {
  const next = clamp(
    value,
    CHAT_BACKGROUND_OPACITY_MIN,
    CHAT_BACKGROUND_OPACITY_MAX,
  );
  saveChatBackgroundEmptyOpacity(next);
  saveChatBackgroundSessionOpacity(next);
  writeNumber(CHAT_BACKGROUND_OPACITY_KEY, next);
}

export function applyChatBackgroundOpacity(value: number) {
  const next = clamp(
    value,
    CHAT_BACKGROUND_OPACITY_MIN,
    CHAT_BACKGROUND_OPACITY_MAX,
  );
  applyChatBackgroundEmptyOpacity(next);
  applyChatBackgroundSessionOpacity(next);
  return next;
}

function loadChatBackgroundOpacityValue(
  key: string,
  fallback = CHAT_BACKGROUND_OPACITY_DEFAULT,
  max = CHAT_BACKGROUND_OPACITY_MAX,
): number {
  const next = clamp(
    readNumber(key) ?? readNumber(CHAT_BACKGROUND_OPACITY_KEY) ?? fallback,
    CHAT_BACKGROUND_OPACITY_MIN,
    max,
  );
  return next;
}

function saveChatBackgroundOpacityValue(
  key: string,
  value: number,
  max = CHAT_BACKGROUND_OPACITY_MAX,
) {
  writeNumber(key, clamp(value, CHAT_BACKGROUND_OPACITY_MIN, max));
}

function applyChatBackgroundOpacityValue(
  variable: string,
  value: number,
  max = CHAT_BACKGROUND_OPACITY_MAX,
) {
  const next = clamp(value, CHAT_BACKGROUND_OPACITY_MIN, max);
  document.documentElement.style.setProperty(variable, String(next));
  return next;
}

export function loadChatBackgroundEmptyOpacity(): number {
  return loadChatBackgroundOpacityValue(
    CHAT_BACKGROUND_EMPTY_OPACITY_KEY,
    CHAT_BACKGROUND_EMPTY_OPACITY_DEFAULT,
    1,
  );
}

export function saveChatBackgroundEmptyOpacity(value: number) {
  saveChatBackgroundOpacityValue(CHAT_BACKGROUND_EMPTY_OPACITY_KEY, value, 1);
}

export function applyChatBackgroundEmptyOpacity(value: number) {
  return applyChatBackgroundOpacityValue(
    "--chat-background-empty-opacity",
    value,
    1,
  );
}

export function loadChatBackgroundSessionOpacity(): number {
  return loadChatBackgroundOpacityValue(CHAT_BACKGROUND_SESSION_OPACITY_KEY);
}

export function saveChatBackgroundSessionOpacity(value: number) {
  saveChatBackgroundOpacityValue(CHAT_BACKGROUND_SESSION_OPACITY_KEY, value);
}

export function applyChatBackgroundSessionOpacity(value: number) {
  return applyChatBackgroundOpacityValue(
    "--chat-background-session-opacity",
    value,
  );
}

function isChatBackgroundScope(value: unknown): value is ChatBackgroundScope {
  return value === "empty" || value === "all";
}

export function loadChatBackgroundScope(): ChatBackgroundScope {
  try {
    const raw = localStorage.getItem(CHAT_BACKGROUND_SCOPE_KEY);
    return isChatBackgroundScope(raw) ? raw : CHAT_BACKGROUND_SCOPE_DEFAULT;
  } catch {
    return CHAT_BACKGROUND_SCOPE_DEFAULT;
  }
}

export function saveChatBackgroundScope(value: ChatBackgroundScope) {
  try {
    localStorage.setItem(CHAT_BACKGROUND_SCOPE_KEY, value);
  } catch {
  }
}

export function applyChatBackgroundScope(value: ChatBackgroundScope) {
  document.documentElement.classList.toggle(
    "chat-background-empty-only",
    value === "empty",
  );
  return value;
}

function isDiffPalette(value: unknown): value is DiffPalette {
  return (
    value === "default" || value === "colorblind" || value === "high-contrast"
  );
}

export function loadDiffPalette(): DiffPalette {
  try {
    const raw = localStorage.getItem(DIFF_PALETTE_KEY);
    return isDiffPalette(raw) ? raw : DIFF_PALETTE_DEFAULT;
  } catch {
    return DIFF_PALETTE_DEFAULT;
  }
}

export function saveDiffPalette(value: DiffPalette) {
  try {
    localStorage.setItem(DIFF_PALETTE_KEY, value);
  } catch {
  }
}

export function applyDiffPalette(value: DiffPalette) {
  const root = document.documentElement.classList;
  root.toggle("diff-palette-colorblind", value === "colorblind");
  root.toggle("diff-palette-high-contrast", value === "high-contrast");
  return value;
}

function isSidebarTabId(value: unknown): value is SidebarTabId {
  return (
    value === "review" ||
    value === "terminal" ||
    value === "browser" ||
    value === "files" ||
    value === "changes" ||
    value === "sidechats" ||
    value === "background"
  );
}

export function loadEnvironmentPanelOpen(): boolean {
  return readFlag(ENVIRONMENT_PANEL_OPEN_KEY) ?? false;
}

export function saveEnvironmentPanelOpen(value: boolean) {
  writeFlag(ENVIRONMENT_PANEL_OPEN_KEY, value);
}

export function loadProjectRailOpen(): boolean {
  return readFlag(PROJECT_RAIL_OPEN_KEY) ?? true;
}

export function saveProjectRailOpen(value: boolean) {
  writeFlag(PROJECT_RAIL_OPEN_KEY, value);
}

export function loadSessionSidebarOpen(): boolean {
  return readFlag(SESSION_SIDEBAR_OPEN_KEY) ?? true;
}

export function saveSessionSidebarOpen(value: boolean) {
  writeFlag(SESSION_SIDEBAR_OPEN_KEY, value);
}

export function loadSidebarTabOrder(): SidebarTabId[] {
  try {
    const raw = localStorage.getItem(SIDEBAR_TAB_ORDER_KEY);
    if (!raw) return [...DEFAULT_SIDEBAR_TAB_ORDER];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_SIDEBAR_TAB_ORDER];
    const seen = new Set<SidebarTabId>();
    const next: SidebarTabId[] = [];
    for (const value of parsed) {
      if (!isSidebarTabId(value) || seen.has(value)) continue;
      seen.add(value);
      next.push(value);
    }
    return next;
  } catch {
    return [...DEFAULT_SIDEBAR_TAB_ORDER];
  }
}

export function saveSidebarTabOrder(order: SidebarTabId[]) {
  try {
    localStorage.setItem(SIDEBAR_TAB_ORDER_KEY, JSON.stringify(order));
  } catch {
  }
}

export function loadProjectRailWidth(): number {
  return Math.round(
    clamp(
      readNumber(PROJECT_RAIL_WIDTH_KEY) ?? PROJECT_RAIL_WIDTH_DEFAULT,
      PROJECT_RAIL_WIDTH_MIN,
      PROJECT_RAIL_WIDTH_MAX,
    ),
  );
}

export function saveProjectRailWidth(value: number) {
  writeNumber(
    PROJECT_RAIL_WIDTH_KEY,
    Math.round(clamp(value, PROJECT_RAIL_WIDTH_MIN, PROJECT_RAIL_WIDTH_MAX)),
  );
}

export function loadWorkspaceSidebarWidth(): number {
  const width = readNumber(WORKSPACE_SIDEBAR_WIDTH_KEY);
  return Math.max(
    WORKSPACE_SIDEBAR_WIDTH_MIN,
    Math.round(width ?? WORKSPACE_SIDEBAR_WIDTH_DEFAULT),
  );
}

export function saveWorkspaceSidebarWidth(value: number) {
  writeNumber(
    WORKSPACE_SIDEBAR_WIDTH_KEY,
    Math.max(WORKSPACE_SIDEBAR_WIDTH_MIN, Math.round(value)),
  );
}

function isTranscriptLayout(value: unknown): value is TranscriptLayout {
  return value === "full" || value === "chat";
}

export function loadTranscriptLayout(): TranscriptLayout {
  try {
    const raw = localStorage.getItem(TRANSCRIPT_LAYOUT_KEY);
    return isTranscriptLayout(raw) ? raw : TRANSCRIPT_LAYOUT_DEFAULT;
  } catch {
    return TRANSCRIPT_LAYOUT_DEFAULT;
  }
}

export function saveTranscriptLayout(value: TranscriptLayout) {
  const next = isTranscriptLayout(value) ? value : TRANSCRIPT_LAYOUT_DEFAULT;
  try {
    localStorage.setItem(TRANSCRIPT_LAYOUT_KEY, next);
  } catch {
  }
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<TranscriptLayout>(TRANSCRIPT_LAYOUT_CHANGE_EVENT, {
      detail: next,
    }),
  );
}

function isChangesView(value: unknown): value is ChangesView {
  return value === "list" || value === "tree";
}

export function loadChangesView(): ChangesView {
  try {
    const raw = localStorage.getItem(CHANGES_VIEW_KEY);
    return isChangesView(raw) ? raw : CHANGES_VIEW_DEFAULT;
  } catch {
    return CHANGES_VIEW_DEFAULT;
  }
}

export function saveChangesView(value: ChangesView) {
  try {
    localStorage.setItem(CHANGES_VIEW_KEY, value);
  } catch {
  }
}

export function loadTranscriptAnchor(): boolean {
  return readFlag(TRANSCRIPT_ANCHOR_KEY) ?? TRANSCRIPT_ANCHOR_DEFAULT;
}

export function saveTranscriptAnchor(value: boolean) {
  writeFlag(TRANSCRIPT_ANCHOR_KEY, value);
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<boolean>(TRANSCRIPT_ANCHOR_CHANGE_EVENT, {
      detail: value,
    }),
  );
}

export function loadShowExcludedFiles(): boolean {
  return readFlag(SHOW_EXCLUDED_FILES_KEY) ?? SHOW_EXCLUDED_FILES_DEFAULT;
}

export function saveShowExcludedFiles(value: boolean) {
  writeFlag(SHOW_EXCLUDED_FILES_KEY, value);
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<boolean>(SHOW_EXCLUDED_FILES_CHANGE_EVENT, {
      detail: value,
    }),
  );
}

export function subscribeShowExcludedFiles(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(SHOW_EXCLUDED_FILES_CHANGE_EVENT, onStoreChange);
  return () =>
    window.removeEventListener(SHOW_EXCLUDED_FILES_CHANGE_EVENT, onStoreChange);
}

export function loadComposerFrost(): boolean {
  const winter = readFlag(COMPOSER_WINTER_KEY);
  if (winter !== null) return winter;
  if (readFlag(COMPOSER_FROST_KEY) === false || readFlag(COMPANION_PET_KEY) === false)
    return false;
  try {
    const design = localStorage.getItem("vibegrid.composerDesign.v1");
    if (design && JSON.parse(design)?.frost === "Off") return false;
  } catch {
  }
  return COMPOSER_FROST_DEFAULT;
}

export function saveComposerFrost(value: boolean) {
  writeFlag(COMPOSER_WINTER_KEY, value);
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<boolean>(COMPOSER_FROST_CHANGE_EVENT, {
      detail: value,
    }),
  );
}

export function subscribeComposerFrost(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  const storage = (event: StorageEvent) => {
    if (!event.key || event.key === COMPOSER_WINTER_KEY) onStoreChange();
  };
  window.addEventListener(COMPOSER_FROST_CHANGE_EVENT, onStoreChange);
  window.addEventListener("storage", storage);
  return () => {
    window.removeEventListener(COMPOSER_FROST_CHANGE_EVENT, onStoreChange);
    window.removeEventListener("storage", storage);
  };
}
