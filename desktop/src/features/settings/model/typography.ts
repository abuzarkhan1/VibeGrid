import { useSyncExternalStore } from "react";

const CHAT_WIDTH_KEY = "vibegrid.chatWidth";
const UI_FONT_KEY = "vibegrid.uiFont";
const BASE_FONT_SIZE_KEY = "vibegrid.baseFontSize";
const TERMINAL_FONT_SIZE_KEY = "vibegrid.terminalFontSize";
const TERMINAL_FONT_FAMILY_KEY = "vibegrid.terminalFontFamily";

export const CHAT_WIDTH_MODES = ["standard", "wide", "full"] as const;
export type ChatWidth = (typeof CHAT_WIDTH_MODES)[number];
/** Standard is the reference app's 46rem column. */
export const CHAT_WIDTH_DEFAULT: ChatWidth = "standard";

export const UI_FONTS = ["geist", "system"] as const;
export type UiFont = (typeof UI_FONTS)[number];
export const UI_FONT_DEFAULT: UiFont = "system";

export const BASE_FONT_SIZE_MIN = 11;
export const BASE_FONT_SIZE_MAX = 18;
export const BASE_FONT_SIZE_DEFAULT = 13;

/* Derived ratios keep today's look at the 13px default: the mono transcript
   was 13/20 and rendered prose was 14/24. */
const TRANSCRIPT_LINE_HEIGHT_RATIO = 1.54;
const MARKDOWN_FONT_SCALE = 1.08;
const MARKDOWN_LINE_HEIGHT_RATIO = 1.71;

export const TERMINAL_FONT_SIZE_MIN = 11;
export const TERMINAL_FONT_SIZE_MAX = 20;
export const TERMINAL_FONT_SIZE_DEFAULT = 12;
export const TERMINAL_FONT_FAMILY_MAX = 200;

export const SYSTEM_UI_FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';

/** The bundled face, opt-in through the Appearance toggle. */
export const GEIST_UI_FONT_STACK =
  '"Geist", ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Oxygen, Ubuntu, Cantarell, "Fira Sans", "Droid Sans", "Helvetica Neue", sans-serif';

/** Fired on `window` whenever the chat column width changes (detail: ChatWidth). */
export const CHAT_WIDTH_CHANGE_EVENT = "vibegrid:chatwidthchange";
/** Fired on `window` whenever the interface face changes (detail: UiFont). */
export const UI_FONT_CHANGE_EVENT = "vibegrid:uifontchange";
/** Fired on `window` whenever conversation text changes (detail: number). */
export const BASE_FONT_SIZE_CHANGE_EVENT = "vibegrid:basefontsizechange";
/** Fired on `window` whenever terminal text changes (detail: none). */
export const TERMINAL_TYPOGRAPHY_CHANGE_EVENT =
  "vibegrid:terminaltypographychange";

const CHAT_MAX_WIDTH: Record<ChatWidth, string> = {
  standard: "46rem",
  wide: "56rem",
  full: "100%",
};

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // private mode / quota
  }
}

function dispatch<T>(event: string, detail: T) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<T>(event, { detail }));
}

function subscribeTo(event: string, onChange: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(event, onChange);
  return () => window.removeEventListener(event, onChange);
}

export function isChatWidth(value: unknown): value is ChatWidth {
  return (
    typeof value === "string" &&
    (CHAT_WIDTH_MODES as readonly string[]).includes(value)
  );
}

export function normalizeChatWidth(
  value: unknown,
  fallback: ChatWidth = CHAT_WIDTH_DEFAULT,
): ChatWidth {
  return isChatWidth(value) ? value : fallback;
}

export function chatWidthCssVariables(mode: ChatWidth = CHAT_WIDTH_DEFAULT) {
  return {
    "--chat-column-max-width": CHAT_MAX_WIDTH[mode],
  } as const;
}

export function applyChatWidth(value: ChatWidth): ChatWidth {
  const next = normalizeChatWidth(value);
  if (typeof document !== "undefined") {
    for (const [name, value] of Object.entries(chatWidthCssVariables(next))) {
      document.documentElement.style.setProperty(name, value);
    }
  }
  dispatch<ChatWidth>(CHAT_WIDTH_CHANGE_EVENT, next);
  return next;
}

export function loadChatWidth(): ChatWidth {
  return normalizeChatWidth(read(CHAT_WIDTH_KEY));
}

export function saveChatWidth(value: ChatWidth): ChatWidth {
  const next = normalizeChatWidth(value);
  write(CHAT_WIDTH_KEY, next);
  return applyChatWidth(next);
}

export function subscribeChatWidth(onChange: () => void) {
  return subscribeTo(CHAT_WIDTH_CHANGE_EVENT, onChange);
}

export function useChatWidth(): ChatWidth {
  return useSyncExternalStore(
    subscribeChatWidth,
    loadChatWidth,
    () => CHAT_WIDTH_DEFAULT,
  );
}

export function normalizeBaseFontSize(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return BASE_FONT_SIZE_DEFAULT;
  return Math.min(
    BASE_FONT_SIZE_MAX,
    Math.max(BASE_FONT_SIZE_MIN, Math.round(parsed)),
  );
}

/**
 * Sets the conversation text size: the transcript uses the base directly and
 * rendered prose one step up, each with a proportional line height.
 */
export function baseFontSizeCssVariables(
  value: number = BASE_FONT_SIZE_DEFAULT,
) {
  const base = normalizeBaseFontSize(value);
  const markdown = Math.round(base * MARKDOWN_FONT_SCALE);
  return {
    "--base-font-size": `${base}px`,
    "--base-line-height": `${Math.round(base * TRANSCRIPT_LINE_HEIGHT_RATIO)}px`,
    "--markdown-font-size": `${markdown}px`,
    "--markdown-line-height": `${Math.round(markdown * MARKDOWN_LINE_HEIGHT_RATIO)}px`,
  } as const;
}

/* VibeGrid's derived scale (getAppTypographyScale): one base px value drives
   every UI and chat step, with a per-step floor. */
const APP_TYPE_MAX = BASE_FONT_SIZE_MAX + 2;

function clampType(value: number, min: number, max = APP_TYPE_MAX): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function appTypographyScale(baseFontSize = BASE_FONT_SIZE_DEFAULT) {
  const base = normalizeBaseFontSize(baseFontSize);
  return {
    uiPx: base,
    uiLgPx: clampType(base * 1.08, base),
    uiSmPx: clampType(base * 0.92, 10),
    uiXsPx: clampType(base * 0.84, 10),
    ui2XsPx: clampType(base * 0.76, 9),
    uiMetaPx: clampType(base * 0.84, 10),
    uiTimestampPx: clampType(base * 0.72, 8),
    chatPx: base,
    chatCodePx: clampType(base * 0.95, 10),
    chatMetaPx: clampType(base * 0.72, 8),
    chatTinyPx: clampType(base * 0.66, 8),
  } as const;
}

export function appFontSizeCssVariables(
  value: number = BASE_FONT_SIZE_DEFAULT,
) {
  const scale = appTypographyScale(value);
  return {
    "--app-font-size-ui": `${scale.uiPx}px`,
    "--app-font-size-ui-lg": `${scale.uiLgPx}px`,
    "--app-font-size-ui-sm": `${scale.uiSmPx}px`,
    "--app-font-size-ui-xs": `${scale.uiXsPx}px`,
    "--app-font-size-ui-2xs": `${scale.ui2XsPx}px`,
    "--app-font-size-ui-meta": `${scale.uiMetaPx}px`,
    "--app-font-size-ui-timestamp": `${scale.uiTimestampPx}px`,
    "--app-font-size-chat": `${scale.chatPx}px`,
    "--app-font-size-chat-code": `${scale.chatCodePx}px`,
    "--app-font-size-chat-meta": `${scale.chatMetaPx}px`,
    "--app-font-size-chat-tiny": `${scale.chatTinyPx}px`,
  } as const;
}

export function applyBaseFontSize(value: number): number {
  const next = normalizeBaseFontSize(value);
  if (typeof document !== "undefined") {
    const variables = {
      ...baseFontSizeCssVariables(next),
      ...appFontSizeCssVariables(next),
    };
    for (const [name, cssValue] of Object.entries(variables)) {
      document.documentElement.style.setProperty(name, cssValue);
    }
  }
  dispatch<number>(BASE_FONT_SIZE_CHANGE_EVENT, next);
  return next;
}

export function loadBaseFontSize(): number {
  const raw = read(BASE_FONT_SIZE_KEY);
  return raw == null
    ? BASE_FONT_SIZE_DEFAULT
    : normalizeBaseFontSize(raw);
}

export function saveBaseFontSize(value: number): number {
  const next = normalizeBaseFontSize(value);
  write(BASE_FONT_SIZE_KEY, String(next));
  return applyBaseFontSize(next);
}

export function subscribeBaseFontSize(onChange: () => void) {
  return subscribeTo(BASE_FONT_SIZE_CHANGE_EVENT, onChange);
}

export function useBaseFontSize(): number {
  return useSyncExternalStore(
    subscribeBaseFontSize,
    loadBaseFontSize,
    () => BASE_FONT_SIZE_DEFAULT,
  );
}

export function isUiFont(value: unknown): value is UiFont {
  return (
    typeof value === "string" && (UI_FONTS as readonly string[]).includes(value)
  );
}

export function normalizeUiFont(value: unknown): UiFont {
  return isUiFont(value) ? value : UI_FONT_DEFAULT;
}

export function applyUiFont(value: UiFont): UiFont {
  const next = normalizeUiFont(value);
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    if (next === "geist") {
      root.style.setProperty("--font-sans", GEIST_UI_FONT_STACK);
    } else {
      root.style.removeProperty("--font-sans");
    }
  }
  dispatch<UiFont>(UI_FONT_CHANGE_EVENT, next);
  return next;
}

export function loadUiFont(): UiFont {
  return normalizeUiFont(read(UI_FONT_KEY));
}

export function saveUiFont(value: UiFont): UiFont {
  const next = normalizeUiFont(value);
  write(UI_FONT_KEY, next);
  return applyUiFont(next);
}

export function subscribeUiFont(onChange: () => void) {
  return subscribeTo(UI_FONT_CHANGE_EVENT, onChange);
}

export function useUiFont(): UiFont {
  return useSyncExternalStore(subscribeUiFont, loadUiFont, () => UI_FONT_DEFAULT);
}

export function normalizeTerminalFontSize(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return TERMINAL_FONT_SIZE_DEFAULT;
  return Math.min(
    TERMINAL_FONT_SIZE_MAX,
    Math.max(TERMINAL_FONT_SIZE_MIN, Math.round(parsed)),
  );
}

export function loadTerminalFontSize(): number {
  const raw = read(TERMINAL_FONT_SIZE_KEY);
  return raw == null
    ? TERMINAL_FONT_SIZE_DEFAULT
    : normalizeTerminalFontSize(raw);
}

export function saveTerminalFontSize(value: number): number {
  const next = normalizeTerminalFontSize(value);
  write(TERMINAL_FONT_SIZE_KEY, String(next));
  dispatch(TERMINAL_TYPOGRAPHY_CHANGE_EVENT, next);
  return next;
}

export function normalizeTerminalFontFamily(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, TERMINAL_FONT_FAMILY_MAX);
}

export function loadTerminalFontFamily(): string {
  return normalizeTerminalFontFamily(read(TERMINAL_FONT_FAMILY_KEY));
}

export function saveTerminalFontFamily(value: string): string {
  const next = normalizeTerminalFontFamily(value);
  write(TERMINAL_FONT_FAMILY_KEY, next);
  dispatch(TERMINAL_TYPOGRAPHY_CHANGE_EVENT, next);
  return next;
}

export function subscribeTerminalTypography(onChange: () => void) {
  return subscribeTo(TERMINAL_TYPOGRAPHY_CHANGE_EVENT, onChange);
}

export function useTerminalFontSize(): number {
  return useSyncExternalStore(
    subscribeTerminalTypography,
    loadTerminalFontSize,
    () => TERMINAL_FONT_SIZE_DEFAULT,
  );
}

export function useTerminalFontFamily(): string {
  return useSyncExternalStore(
    subscribeTerminalTypography,
    loadTerminalFontFamily,
    () => "",
  );
}

const TYPOGRAPHY_KEYS = new Set([
  CHAT_WIDTH_KEY,
  UI_FONT_KEY,
  BASE_FONT_SIZE_KEY,
  TERMINAL_FONT_SIZE_KEY,
  TERMINAL_FONT_FAMILY_KEY,
]);

function applyStoredTypography() {
  applyChatWidth(loadChatWidth());
  applyUiFont(loadUiFont());
  applyBaseFontSize(loadBaseFontSize());
}

/** Applies the saved knobs on boot and mirrors other windows' saves. */
export function initTypography() {
  applyStoredTypography();
  if (typeof window === "undefined") return;
  window.addEventListener("storage", (event) => {
    if (event.key === null || TYPOGRAPHY_KEYS.has(event.key)) {
      applyStoredTypography();
    }
  });
}
