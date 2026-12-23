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
  } catch {
    return;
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
    "--user-accent-color": base["--color-accent"]!,
    "--user-accent-foreground": base["--color-accent-foreground"]!,
  };
}
function paint() {
  const root = document.documentElement;
  let theme = root.classList.contains("theme-glass")
    ? null
    : (state.themes.find((t) => t.id === readStorage(activeKey)) ?? null);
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
  writeStorage(activeKey, next.id);
  if (previous.mode !== next.mode) {
    saveThemePreference(next.mode);
    applyThemePreference(next.mode);
  }
  paint();
  return previous;
}
export function activate(id: string | null) {
  if (id && !state.themes.some((t) => t.id === id))
    throw Error("This theme is no longer available.");
  const previous = select({
    id,
    mode: id ? effectiveMode() : loadThemePreference(),
  });
  update({ undo: previous });
}
export function clearActiveSelection() {
  writeStorage(activeKey, null);
  update({ undo: null });
  paint();
}
export function undoTheme() {
  if (state.undo) select(state.undo);
  update({ undo: null });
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
      state.undo && themes.some((theme) => theme.id === state.undo?.id)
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
  };
  rememberMode();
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
