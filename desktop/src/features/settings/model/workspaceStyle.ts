import { useSyncExternalStore } from "react";

export type WorkspaceStyle = {
  density: "compact" | "standard" | "roomy";
  contrast: number;
  wallpaper: number;
  homeLandscape: number;
  glassOpacity: number;
  fieldDensity: number;
  texture: boolean;
  motion: "system" | "reduced";
};

const key = "vibegrid.workspaceStyle";
export const defaultStyle: WorkspaceStyle = {
  density: "standard",
  contrast: 0,
  wallpaper: 80,
  homeLandscape: 80,
  glassOpacity: 76,
  fieldDensity: 50,
  texture: false,
  motion: "system",
};

function bounded(value: unknown, fallback: number, min = 0) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(100, Math.max(min, value))
    : fallback;
}

export function loadWorkspaceStyle(): WorkspaceStyle {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? "{}");
    return {
      density:
        data.density === "compact" || data.density === "roomy"
          ? data.density
          : "standard",
      contrast: bounded(data.contrast, 0),
      homeLandscape: bounded(data.homeLandscape, defaultStyle.homeLandscape),
      wallpaper: bounded(data.wallpaper, defaultStyle.wallpaper),
      glassOpacity: bounded(data.glassOpacity, defaultStyle.glassOpacity, 40),
      fieldDensity: bounded(data.fieldDensity, defaultStyle.fieldDensity),
      texture: data.texture === true,
      motion: data.motion === "reduced" ? "reduced" : "system",
    };
  } catch {
    return defaultStyle;
  }
}

let current = loadWorkspaceStyle();
let saveFailed = false;
const listeners = new Set<() => void>();

function apply(next: WorkspaceStyle) {
  current = next;
  const root = document.documentElement;
  root.dataset.density = next.density;
  root.dataset.motion = next.motion;
  root.classList.toggle("workspace-texture", next.texture);
  root.style.setProperty("--home-landscape", String(next.homeLandscape / 100));
  root.style.setProperty("--wallpaper-strength", String(next.wallpaper / 100));
  root.style.setProperty("--rail-opacity", next.glassOpacity + "%");
  root.style.setProperty("--secondary-ink", 76 + next.contrast * 0.18 + "%");
  root.style.setProperty("--separator-ink", 10 + next.contrast * 0.18 + "%");
  for (const notify of listeners) notify();
}

export function initWorkspaceStyle() {
  apply(loadWorkspaceStyle());
  window.addEventListener("storage", (event) => {
    if (!event.key || event.key === key) apply(loadWorkspaceStyle());
  });
}

export function updateWorkspaceStyle(patch: Partial<WorkspaceStyle>) {
  const next = { ...current, ...patch };
  try {
    localStorage.setItem(key, JSON.stringify(next));
    saveFailed = false;
  } catch {
    saveFailed = true;
  }
  apply(next);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useWorkspaceSaveError() {
  return useSyncExternalStore(
    subscribe,
    () => saveFailed,
    () => false,
  );
}

export function useWorkspaceStyle() {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => defaultStyle,
  );
}
