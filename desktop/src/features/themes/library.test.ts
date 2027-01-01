// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { buildTheme, starter } from "./theme";
import { activate, clearActiveSelection, getActive, refresh, undoTheme } from "./library";

afterEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("data-custom-theme");
  document.documentElement.removeAttribute("style");
  document.documentElement.className = "";
});

describe("theme library paint", () => {
  it("mirrors the active theme variables for both modes before first paint", async () => {
    const theme = buildTheme(starter);
    localStorage.setItem("vibegrid.myThemes", JSON.stringify([JSON.stringify(theme)]));
    localStorage.setItem("vibegrid.activeTheme", theme.id);

    await refresh();

    expect(document.documentElement.dataset.customTheme).toBe(theme.id);
    const mirror = JSON.parse(
      localStorage.getItem("vibegrid.activeThemeVars") ?? "null",
    ) as Record<string, Record<string, string>> | null;
    expect(mirror?.light["--color-background-base"]).toBe(theme.variants.light.bg);
    expect(mirror?.dark["--color-background-base"]).toBe(theme.variants.dark.bg);
    expect(mirror?.light["--user-accent-color"]).toBe(theme.variants.light.accent);

    clearActiveSelection();
    expect(localStorage.getItem("vibegrid.activeThemeVars")).toBeNull();
    expect(document.documentElement.dataset.customTheme).toBeUndefined();
  });

  it("keeps undo useful when the same theme is applied twice", async () => {
    const first = buildTheme(starter);
    const second = buildTheme({ ...starter, name: "Second" });
    localStorage.setItem(
      "vibegrid.myThemes",
      JSON.stringify([first, second].map((theme) => JSON.stringify(theme))),
    );
    await refresh();
    activate(first.id);
    activate(second.id);
    activate(second.id);
    undoTheme();
    expect(getActive()?.id).toBe(first.id);
  });
});
