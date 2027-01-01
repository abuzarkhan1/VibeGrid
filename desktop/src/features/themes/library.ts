import { startSignatureMotion } from "./signature/runtime";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useSyncExternalStore } from "react";
import {
  applyThemePreference,
  loadThemePreference,
  restoreAccentColorVariables,
  saveThemePreference,
  SCHEME_CHANGE_EVENT,
  THEME_PREFERENCE_CHANGE_EVENT,
  type ThemePreference,
} from "../settings/model/appearance";
import {
  buildTheme,
  parseTheme,
  sameTheme,
  variables,
  type Theme,
} from "./theme";

import { SIGNATURE_CHANGE, SIGNATURE_ID, signature, signatureOverrides } from "./signature/definition";

const key = "vibegrid.myThemes",
  activeKey = "vibegrid.activeTheme",
  activeVarsKey = "vibegrid.activeThemeVars",
  modeKey = "vibegrid.lastSolidMode";
type Selection = { id: string | null; mode: ThemePreference };
type State = {
  themes: Theme[];
  active: Theme | null;
  undo: Selection | null;
  error: string;
};
let state: State = { themes: [], active: null, undo: null, error: "" };
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export const useLibrary = () =>
  useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
export const getActive = () => state.active;
export const useActiveTheme = () =>
  useSyncExternalStore(subscribe, getActive, getActive);
function readStorage(name: string): string | null {
  try {
    return localStorage.getItem(name);
  } catch {
    return null;
  }
}
function writeStorage(name: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(name);
    else localStorage.setItem(name, value);
    return true;
  } catch {
    return false;
  }
}
function update(patch: Partial<State>) {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
}
let properties: string[] = [];
function themeProps(theme: Theme, mode: "light" | "dark") {
  const base = variables(theme.variants[mode]);
  return {
    ...base,
    ...(theme === signature ? signatureOverrides(mode) : {}),
    "--user-accent-color": base["--color-accent"]!,
    "--user-accent-foreground": base["--color-accent-foreground"]!,
  };
}
let stopMotion: (() => void) | undefined;
function paint() {
  const root = document.documentElement;
  const wasSignature = root.dataset.design === SIGNATURE_ID;
  const id = root.classList.contains("theme-glass") ? null : readStorage(activeKey);
  let theme = id === SIGNATURE_ID ? signature : state.themes.find((t) => t.id === id) ?? null;
  if (theme === signature) root.dataset.design = SIGNATURE_ID;
  else if (wasSignature) delete root.dataset.design;
  if (
    theme &&
    state.active &&
    state.active.id === theme.id &&
    state.active.revision === theme.revision
  ) {
    theme = state.active;
  }
  if (theme) {
    const props = themeProps(
      theme,
      root.classList.contains("theme-light") ? "light" : "dark",
    );
    properties = Object.keys(props);
    for (const [name, value] of Object.entries(props))
      root.style.setProperty(name, value);
    root.dataset.customTheme = theme.id;
    writeStorage(
      activeVarsKey,
      JSON.stringify({
        light: themeProps(theme, "light"),
        dark: themeProps(theme, "dark"),
      }),
    );
  } else {
    for (const name of properties) root.style.removeProperty(name);
    properties = [];
    delete root.dataset.customTheme;
    writeStorage(activeVarsKey, null);
    restoreAccentColorVariables();
  }
  if (state.active !== theme) update({ active: theme });
  if (theme === signature && typeof window.matchMedia === "function") stopMotion ??= startSignatureMotion();
  else {
    stopMotion?.();
    stopMotion = undefined;
  }
  if (wasSignature || theme === signature)
    window.dispatchEvent(new Event(SIGNATURE_CHANGE));
}
export function paintActiveTheme() {
  paint();
}
export function effectiveMode() {
  const current = loadThemePreference();
  if (current !== "glass") return current;
  const last = readStorage(modeKey);
  return last === "light" || last === "dark" ? last : "system";
}
function select(next: Selection) {
  const previous = {
    id: readStorage(activeKey),
    mode: loadThemePreference(),
  };
  if (!writeStorage(activeKey, next.id)) {
    update({ error: "Could not save the theme selection. Your current theme is still active." });
    return null;
  }
  if (previous.mode !== next.mode) {
    saveThemePreference(next.mode);
    if (loadThemePreference() !== next.mode) {
      writeStorage(activeKey, previous.id);
      update({ error: "Could not save the appearance. Your current theme is still active." });
      return null;
    }
    applyThemePreference(next.mode);
  }
  paint();
  return previous;
}
export const subscribeThemes = subscribe;
export function activate(id: string | null, mode?: "light" | "dark") {
  const theme = state.themes.find((t) => t.id === id);
  if (id && id !== SIGNATURE_ID && !theme)
    throw Error("This theme is no longer available.");
  const wanted =
    mode ??
    (theme && theme.appearance !== "auto" && readStorage(activeKey) !== id
      ? theme.appearance
      : undefined);
  const previous = select({
    id,
    mode: id === SIGNATURE_ID && loadThemePreference() === "glass"
      ? "light"
      : id ? (wanted ?? effectiveMode()) : loadThemePreference(),
  });
  if (!previous) return;
  const unchanged = previous.id === id && previous.mode === loadThemePreference();
  update({ undo: unchanged ? state.undo : previous, error: "" });
}
export function clearActiveSelection() {
  writeStorage(activeKey, null);
  update({ undo: null });
  paint();
}
export function restoreDefaultTheme() {
  writeStorage(activeKey, SIGNATURE_ID);
  update({ undo: null, error: "" });
  paint();
}
export function showMode(mode: "light" | "dark") {
  if (!state.active) return;
  const { undo } = state;
  if (select({ id: state.active.id, mode })) update({ undo, error: "" });
}
export function undoTheme() {
  if (state.undo && select(state.undo)) update({ undo: null, error: "" });
}
let epoch = 0;
export async function refresh() {
  const run = ++epoch;
  try {
    let rows: string[] = [];
    if (isTauri()) {
      rows = await invoke<string[]>("list_themes");
    } else {
      try {
        const parsed: unknown = JSON.parse(readStorage(key) ?? "[]");
        rows = Array.isArray(parsed)
          ? parsed.filter((row): row is string => typeof row === "string")
          : [];
      } catch {
        rows = [];
      }
    }
    if (run !== epoch) return;
    const themes: Theme[] = [];
    for (const row of rows) {
      try {
        themes.push(parseTheme(row));
      } catch {
        continue;
      }
    }
    const undo =
      state.undo && (!state.undo.id || state.undo.id === SIGNATURE_ID || themes.some((theme) => theme.id === state.undo?.id))
        ? state.undo
        : null;
    update({
      themes,
      undo,
      error:
        themes.length === rows.length ? "" : "Some themes could not be loaded.",
    });
    paint();
  } catch {
    if (run === epoch) update({ error: "Could not open your theme library." });
  }
}
export function startLibrary() {
  const rememberMode = () => {
    const pref = loadThemePreference();
    if (pref !== "glass") writeStorage(modeKey, pref);
    else if (readStorage(activeKey) === SIGNATURE_ID) writeStorage(activeKey, null);
  };
  rememberMode();
  if (readStorage(activeKey) === SIGNATURE_ID) paint();
  const storage = (e: StorageEvent) => {
    if (e.key === key || e.key === null) void refresh();
    if (e.key === activeKey) {
      update({ undo: null });
      paint();
    }
  };
  window.addEventListener("storage", storage);
  window.addEventListener(SCHEME_CHANGE_EVENT, paint);
  window.addEventListener(THEME_PREFERENCE_CHANGE_EVENT, rememberMode);
  const unlisten = isTauri()
    ? listen("theme-library-changed", () => void refresh())
    : null;
  void refresh();
  return () => {
    stopMotion?.();
    stopMotion = undefined;
    window.removeEventListener("storage", storage);
    window.removeEventListener(SCHEME_CHANGE_EVENT, paint);
    window.removeEventListener(THEME_PREFERENCE_CHANGE_EVENT, rememberMode);
    void unlisten?.then((stop) => stop());
  };
}
function parseRow(raw: string): Theme | null {
  try {
    return JSON.parse(raw) as Theme;
  } catch {
    return null;
  }
}
async function write(id: string, expected: number, theme: Theme | null) {
  const body = theme ? JSON.stringify(theme) : null;
  if (body) parseTheme(body);
  if (isTauri()) await invoke("change_theme", { id, expected, body });
  else {
    let rows: string[] = [];
    try {
      const parsed: unknown = JSON.parse(readStorage(key) ?? "[]");
      rows = Array.isArray(parsed)
        ? parsed.filter((row): row is string => typeof row === "string")
        : [];
    } catch {
      rows = [];
    }
    const records = rows.map(parseRow);
    if ((records.find((t) => t?.id === id)?.revision ?? 0) !== expected)
      throw Error("Theme changed. Reopen and retry.");
    const next = rows.filter((_, i) => records[i]?.id !== id);
    if (body) next.unshift(body);
    writeStorage(key, JSON.stringify(next));
  }
  ++epoch;
  const rest = state.themes.filter((t) => t.id !== id);
  update({ themes: theme ? [theme, ...rest] : rest });
  paint();
}
export async function saveTheme(t: Theme, edit = false, duplicate = false) {
  if (!edit && !duplicate) {
    const match = state.themes.find((item) => sameTheme(item, t));
    if (match) return match;
  }
  const item = edit
    ? buildTheme(t, t.id, t.revision + 1, t.seed)
    : buildTheme(t, crypto.randomUUID(), 1, t.seed);
  await write(item.id, item.revision - 1, item);
  return item;
}
export async function deleteTheme(t: Theme) {
  await write(t.id, t.revision, null);
  if (readStorage(activeKey) === t.id) writeStorage(activeKey, null);
  if (state.undo?.id === t.id) update({ undo: null });
}
