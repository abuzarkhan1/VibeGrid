// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import {
  defaultStyle,
  followSignatureUtilityStyle,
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
    darkGradient: "iris",
    gradientIntensity: 65,
    fieldDensity: 70,
  } as const;
  updateWorkspaceStyle(style);
  const root = document.documentElement;
  expect(root.dataset.motion).toBe("reduced");
  expect(root.style.getPropertyValue("--dark-home")).toBe("var(--sky-iris)");
  expect(root.style.getPropertyValue("--gradient-intensity")).toBe("0.65");
  expect(root.hasAttribute("data-home-gradient")).toBe(true);
  expect(root.style.getPropertyValue("--sky-center")).toBe("#bd94ff");
  expect(root.dataset.density).toBe("roomy");
  expect(root.classList.contains("workspace-texture")).toBe(true);
  expect(root.style.getPropertyValue("--wallpaper-strength")).toBe("0.55");
  expect(root.style.getPropertyValue("--secondary-ink")).toBe("85%");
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


it("disables gradient accents when the home gradient is off", () => {
  updateWorkspaceStyle({ gradientIntensity: 0 });
  expect(document.documentElement.hasAttribute("data-home-gradient")).toBe(false);
});

it("restores utility window layout after Signature and tracks live preferences", () => {
  const root = document.documentElement;
  root.dataset.motion = "system";
  root.dataset.density = "standard";
  root.dataset.design = "signature";
  localStorage.setItem("vibegrid.workspaceStyle", JSON.stringify({
    density: "roomy", signatureOpaque: true, motion: "reduced",
  }));
  const stop = followSignatureUtilityStyle();
  try {
    expect(root.dataset.density).toBe("roomy");
    expect(root.dataset.motion).toBe("reduced");
    expect(root.hasAttribute("data-signature-opaque")).toBe(true);
    localStorage.setItem("vibegrid.workspaceStyle", '{"density":"compact"}');
    window.dispatchEvent(new StorageEvent("storage", { key: "vibegrid.workspaceStyle" }));
    expect(root.dataset.density).toBe("compact");
    expect(root.hasAttribute("data-signature-opaque")).toBe(false);
  } finally {
    stop();
    delete root.dataset.design;
  }
  expect(root.dataset.density).toBe("standard");
  expect(root.dataset.motion).toBe("system");
});
