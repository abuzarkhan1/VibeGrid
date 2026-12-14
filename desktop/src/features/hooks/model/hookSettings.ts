import { useSyncExternalStore } from "react";
import {
  DEFAULT_HOOK_SETTINGS,
  HOOK_SETTINGS_STORAGE_KEY,
  parseHookSettings,
} from "./hookConfig";
import type { HookDefinition, HookSettings } from "./types";

function readStorage(): string | null {
  try {
    return typeof localStorage === "undefined"
      ? null
      : localStorage.getItem(HOOK_SETTINGS_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function loadHookSettings(): HookSettings {
  const raw = readStorage();
  if (raw == null) return DEFAULT_HOOK_SETTINGS;
  return parseHookSettings(raw);
}

let current = loadHookSettings();
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function apply(next: HookSettings) {
  current = next;
  notify();
}

export function getHookSettings(): HookSettings {
  return current;
}

export function updateHookSettings(patch: Partial<HookSettings>) {
  const next: HookSettings = {
    ...current,
    ...patch,
    hooks: patch.hooks ?? current.hooks,
  };
  try {
    localStorage.setItem(HOOK_SETTINGS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage may be unavailable in isolated tests; runtime state still updates.
  }
  apply(next);
}

/** Replace the app-level hook list while keeping the master toggles. */
export function replaceAppHooks(hooks: HookDefinition[]) {
  updateHookSettings({ hooks });
}

export function subscribeHookSettings(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useHookSettings(): HookSettings {
  return useSyncExternalStore(
    subscribeHookSettings,
    getHookSettings,
    () => DEFAULT_HOOK_SETTINGS,
  );
}

/** Re-read localStorage, e.g. after a storage event from another window. */
export function reloadHookSettings() {
  apply(loadHookSettings());
}
