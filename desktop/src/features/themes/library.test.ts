// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { buildTheme, starter } from "./theme";
import { clearActiveSelection, refresh } from "./library";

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
});
