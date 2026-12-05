import { describe, expect, it } from "vitest";
import type { AppSnapWindow } from "../../../platform/tauri/appsnap";
import {
  filterAppSnapWindows,
  LEVEL_STRIP_SAMPLES,
  levelToPercent,
  pushAppSnapLevel,
} from "./appsnapWindow";

function windowRow(
  id: number,
  appName: string,
  title: string,
  bundleId: string | null = null,
): AppSnapWindow {
  return {
    id,
    appName,
    bundleId,
    title,
    bounds: { x: 0, y: 0, width: 100, height: 100 },
    frontmost: id === 1,
  };
}

const rows = [
  windowRow(1, "Notes", "Groceries", "com.apple.Notes"),
  windowRow(2, "Safari", "VibeGrid — Docs", "com.apple.Safari"),
  windowRow(3, "Terminal", "zsh"),
];

describe("filterAppSnapWindows", () => {
  it("keeps the host order when nothing is typed", () => {
    expect(filterAppSnapWindows(rows, "  ")).toEqual(rows);
  });

  it("matches app name, title, and bundle id without case", () => {
    expect(filterAppSnapWindows(rows, "not").map((row) => row.id)).toEqual([1]);
    expect(filterAppSnapWindows(rows, "VIBEGRID").map((row) => row.id)).toEqual(
      [2],
    );
    expect(
      filterAppSnapWindows(rows, "com.apple.safari").map((row) => row.id),
    ).toEqual([2]);
  });

  it("returns nothing when no window matches", () => {
    expect(filterAppSnapWindows(rows, "spotify")).toEqual([]);
  });
});

describe("level trail math", () => {
  it("maps the dB floor, middle, and ceiling onto strip heights", () => {
    expect(levelToPercent(-60)).toBe(4);
    expect(levelToPercent(-30)).toBe(50);
    expect(levelToPercent(0)).toBe(100);
    expect(levelToPercent(-90)).toBe(4);
    expect(levelToPercent(6)).toBe(100);
  });

  it("keeps only the most recent samples", () => {
    let levels: number[] = [];
    for (let index = 0; index < LEVEL_STRIP_SAMPLES + 12; index += 1) {
      levels = pushAppSnapLevel(levels, -60);
    }
    expect(levels).toHaveLength(LEVEL_STRIP_SAMPLES);
  });
});
