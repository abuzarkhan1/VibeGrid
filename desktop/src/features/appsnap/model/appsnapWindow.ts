import type { AppSnapWindow } from "../../../platform/tauri/appsnap";

/** Case-insensitive match on app name, window title, or bundle id. */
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

/** Room for a whole capture at the host's 33 ms cadence. */
export const LEVEL_STRIP_SAMPLES = 80;

/** −60 dB floor to a visible sliver; 0 dB is full height. */
export function levelToPercent(db: number): number {
  const percent = ((Math.max(db, -60) + 60) / 60) * 100;
  return Math.min(100, Math.max(4, percent));
}

export function pushAppSnapLevel(levels: number[], db: number): number[] {
  return [...levels, levelToPercent(db)].slice(-LEVEL_STRIP_SAMPLES);
}
