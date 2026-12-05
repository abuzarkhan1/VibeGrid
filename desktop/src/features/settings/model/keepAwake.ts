import { useSyncExternalStore } from "react";

const KEEP_AWAKE_KEY = "vibegrid.keepAwake";

/** Off, only while a turn runs, or for the whole session. */
export const KEEP_AWAKE_MODES = ["off", "agent", "always"] as const;
export type KeepAwakeMode = (typeof KEEP_AWAKE_MODES)[number];
export const KEEP_AWAKE_DEFAULT: KeepAwakeMode = "off";
/** Fired on `window` whenever the mode changes (detail: KeepAwakeMode). */
export const KEEP_AWAKE_CHANGE_EVENT = "vibegrid:keepawakechange";

// Holds a picked value only while storage failed to keep it, so a setting
// still applies to this window when localStorage is unavailable.
let unsaved: KeepAwakeMode | null = null;

function read(): KeepAwakeMode | null {
  try {
    const raw = localStorage.getItem(KEEP_AWAKE_KEY);
    return KEEP_AWAKE_MODES.find((mode) => mode === raw) ?? null;
  } catch {
    return null;
  }
}

export function loadKeepAwake(): KeepAwakeMode {
  return unsaved ?? read() ?? KEEP_AWAKE_DEFAULT;
}

export function saveKeepAwake(mode: KeepAwakeMode) {
  try {
    localStorage.setItem(KEEP_AWAKE_KEY, mode);
  } catch {
    // private mode / quota
  }
  unsaved = read() === mode ? null : mode;
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<KeepAwakeMode>(KEEP_AWAKE_CHANGE_EVENT, { detail: mode }));
}

export function subscribeKeepAwake(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  const onStorage = (storage: StorageEvent) => {
    if (storage.key !== KEEP_AWAKE_KEY && storage.key !== null) return;
    unsaved = null;
    onStoreChange();
  };
  window.addEventListener(KEEP_AWAKE_CHANGE_EVENT, onStoreChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(KEEP_AWAKE_CHANGE_EVENT, onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}

export const useKeepAwake = () =>
  useSyncExternalStore(subscribeKeepAwake, loadKeepAwake, () => KEEP_AWAKE_DEFAULT);

/** Whether the operating system should be held out of idle sleep right now. */
export function keepAwakeHolds(mode: KeepAwakeMode, busy: boolean): boolean {
  return mode === "always" || (mode === "agent" && busy);
}
