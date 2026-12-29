import { wallpapers } from "../../features/settings/model/wallpapers";
import { sampleGlassImage } from "../../features/settings/model/glassPalette";
import { useEffect, useSyncExternalStore } from "react";
import {
  isGlassTheme,
  chatBackgroundSrc,
  loadChatBackgroundPath,
  subscribeChatBackgroundPath,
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
  const path = useSyncExternalStore(subscribeChatBackgroundPath, loadChatBackgroundPath, () => null);
  const src = active ? chatBackgroundSrc(path) ?? wallpapers[0].src : null;
  useEffect(() => {
    if (!src) return;
    const root = document.documentElement;
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      try {
        const palette = sampleGlassImage(image);
        if (!palette) return;
        root.dataset.glassTone = palette.bright ? "light" : "dark";
        root.style.setProperty("--glass-hue", String(palette.hue));
      } catch {
        // EXTERNAL(WebView): Local image permissions can prevent canvas sampling. Keep neutral glass.
      }
    };
    image.src = src;
    return () => {
      image.onload = null;
      delete root.dataset.glassTone;
      root.style.removeProperty("--glass-hue");
    };
  }, [src]);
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
