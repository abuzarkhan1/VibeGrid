import { useSyncExternalStore } from "react";
import {
  isGlassTheme,
  SCHEME_CHANGE_EVENT,
  THEME_PREFERENCE_CHANGE_EVENT,
} from "../../features/settings/model/appearance";

function subscribeGlassTheme(callback: () => void): () => void {
  window.addEventListener(THEME_PREFERENCE_CHANGE_EVENT, callback);
  window.addEventListener(SCHEME_CHANGE_EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(THEME_PREFERENCE_CHANGE_EVENT, callback);
    window.removeEventListener(SCHEME_CHANGE_EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}

function getGlassSnapshot(): boolean {
  if (typeof document === "undefined") return false;
  return isGlassTheme();
}

export function LiquidGlassWallpaper() {
  const active = useSyncExternalStore(
    subscribeGlassTheme,
    getGlassSnapshot,
    () => false,
  );
  if (!active) return null;

  return (
    <div
      aria-hidden="true"
      data-liquid-glass-wallpaper
      className="liquid-glass-wallpaper pointer-events-none absolute inset-0 z-0 overflow-hidden select-none"
    >
      <div className="liquid-glass-wallpaper-img size-full" />
      <div className="liquid-glass-wallpaper-veil absolute inset-0" />
    </div>
  );
}
