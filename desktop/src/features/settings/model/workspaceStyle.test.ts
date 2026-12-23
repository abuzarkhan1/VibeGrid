// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import {
  defaultStyle,
  loadWorkspaceStyle,
  updateWorkspaceStyle,
} from "./workspaceStyle";

afterEach(() => {
  updateWorkspaceStyle(defaultStyle);
  localStorage.clear();
});

it("applies workspace preferences immediately and persists them across launches", () => {
  const style = {
    ...defaultStyle,
    density: "roomy",
    motion: "reduced",
    texture: true,
    contrast: 50,
    wallpaper: 55,
    homeLandscape: 30,
    fieldDensity: 70,
  } as const;
  updateWorkspaceStyle(style);
  const root = document.documentElement;
  expect(root.dataset.motion).toBe("reduced");
  expect(root.dataset.density).toBe("roomy");
  expect(root.classList.contains("workspace-texture")).toBe(true);
  expect(root.style.getPropertyValue("--wallpaper-strength")).toBe("0.55");
  expect(root.style.getPropertyValue("--secondary-ink")).toBe("85%");
  expect(root.style.getPropertyValue("--home-landscape")).toBe("0.3");
  expect(loadWorkspaceStyle()).toEqual(style);
});

it("bounds stored values and recovers from corrupt data", () => {
  localStorage.setItem(
    "vibegrid.workspaceStyle",
    '{"contrast":777,"glassOpacity":-1,"density":"invalid","fieldDensity":500}',
  );
  expect(loadWorkspaceStyle()).toEqual({
    ...defaultStyle,
    contrast: 100,
    glassOpacity: 40,
    fieldDensity: 100,
  });
  localStorage.setItem("vibegrid.workspaceStyle", "{");
  expect(loadWorkspaceStyle()).toEqual(defaultStyle);
});
