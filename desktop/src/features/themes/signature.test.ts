// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import {
  activate,
  clearActiveSelection,
  getActive,
  refresh,
  undoTheme,
} from "./library";
import { buildTheme, contrast, starter } from "./theme";

const root = document.documentElement;
afterEach(() => {
  clearActiveSelection();
  localStorage.clear();
  root.className = "";
  root.removeAttribute("style");
});

it("activates without creating a library row and undoes to Glass even after refresh", async () => {
  root.className = "theme-glass";
  await refresh();
  activate("signature");
  await refresh();
  expect(root.dataset.design).toBe("signature");
  expect(root.classList.contains("theme-glass")).toBe(false);
  expect(localStorage.getItem("vibegrid.myThemes")).toBeNull();
  const theme = getActive()!;
  for (const p of Object.values(theme.variants)) {
    for (const bg of [p.bg, p.surface, p.raised, p.selection])
      for (const fg of [
        p.text,
        p.muted,
        p.accent,
        p.danger,
        p.warning,
        p.success,
        ...Object.values(p.syntax),
      ])
        expect(contrast(fg, bg), fg + " on " + bg).toBeGreaterThanOrEqual(4.5);
    expect(contrast(p.accent, p.onAccent)).toBeGreaterThanOrEqual(4.5);
  }
  undoTheme();
  expect(root.classList.contains("theme-glass")).toBe(true);
  expect(root.dataset.design).toBeUndefined();
  expect(root.style.getPropertyValue("--color-rail")).toBe("");
});

it("round trips a saved user palette and the exact stored library", async () => {
  const t = buildTheme(starter);
  const rows = JSON.stringify([JSON.stringify(t)]);
  localStorage.setItem("vibegrid.myThemes", rows);
  localStorage.setItem("vibegrid.colorScheme", "dark");
  await refresh();
  activate(t.id);
  const original = root.style.cssText;
  activate("signature");
  expect(root.style.cssText).not.toBe(original);
  undoTheme();
  expect(root.dataset.design).toBeUndefined();
  expect(root.dataset.customTheme).toBe(t.id);
  expect(root.style.cssText).toBe(original);
  expect(localStorage.getItem("vibegrid.myThemes")).toBe(rows);
});

it("does not switch away from Glass when selection storage is blocked", async () => {
  root.className = "theme-glass";
  await refresh();
  const blocked = vi.fn(() => { throw new Error("full"); });
  vi.stubGlobal("localStorage", {getItem: () => null, setItem: blocked});
  try {
    activate("signature");
    expect(blocked).toHaveBeenCalled();
    expect(root.dataset.design).toBeUndefined();
    expect(root.classList.contains("theme-glass")).toBe(true);
    expect(getActive()).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});
