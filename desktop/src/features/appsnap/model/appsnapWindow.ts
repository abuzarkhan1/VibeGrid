import type { AppSnapWindow } from "../../../platform/tauri/appsnap";

export function filterAppSnapWindows(
  windows: AppSnapWindow[],
  query: string,
): AppSnapWindow[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return windows;
  return windows.filter((window) =>
    [window.appName, window.title, window.bundleId ?? ""]
      .join(" ")
      .toLowerCase()
      .includes(needle),
  );
}

export const LEVEL_STRIP_SAMPLES = 80;

export function levelToPercent(db: number): number {
  const percent = ((Math.max(db, -60) + 60) / 60) * 100;
  return Math.min(100, Math.max(4, percent));
}

export function pushAppSnapLevel(levels: number[], db: number): number[] {
  return [...levels, levelToPercent(db)].slice(-LEVEL_STRIP_SAMPLES);
}
