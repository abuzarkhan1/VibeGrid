// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({ invoke: vi.fn(), setTheme: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke, isTauri: () => false }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ setTheme: native.setTheme }),
}));
vi.mock("../../platform/tauri/platform", () => ({
  IS_MAC: true,
  IS_LINUX: false,
}));
vi.mock("../../platform/tauri/fs", () => ({ homeDir: async () => "/tmp" }));
vi.mock("react-dom/client", () => ({
  default: { createRoot: () => ({ render() {} }) },
}));
vi.mock("./ui/FloatingVibeChat", () => ({ FloatingVibeChat: () => null }));

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.className = "";
  document.documentElement.style.cssText = "";
  localStorage.clear();
  vi.restoreAllMocks();
});

it("applies the stored theme tokens without asking the host for any glass", async () => {
  vi.resetModules();
  document.body.innerHTML = '<div id="root"></div>';
  localStorage.setItem("vibegrid.accentColor", "#ff0000");
  localStorage.setItem("vibegrid.themeHue", "120");
  localStorage.setItem("vibegrid.themeSaturation", "100");
  localStorage.setItem("vibegrid.themeDarkLightness", "10");
  localStorage.setItem("vibegrid.colorScheme", "dark");
  native.setTheme.mockResolvedValue(undefined);
  const listen = vi.spyOn(window, "addEventListener");

  await import("./floatingMain");

  const root = document.documentElement;
  expect(root.classList.contains("is-mac")).toBe(true);
  expect(root.classList.contains("theme-light")).toBe(false);
  expect(root.style.getPropertyValue("--user-accent-color")).toBe("#ff0000");
  expect(root.style.getPropertyValue("--theme-hue")).toBe("120");
  expect(root.style.getPropertyValue("--theme-saturation")).toBe("100%");
  expect(root.style.getPropertyValue("--theme-dark-lightness")).toBe("10%");
  expect(native.setTheme).toHaveBeenLastCalledWith("dark");
  expect(native.invoke).not.toHaveBeenCalled();
  expect(root.classList.contains("has-native-glass")).toBe(false);
  expect(root.classList.contains("has-native-glass-tint")).toBe(false);
  expect(root.classList.contains("glass-body")).toBe(false);

  localStorage.setItem("vibegrid.colorScheme", "light");
  window.dispatchEvent(
    new StorageEvent("storage", { key: "vibegrid.colorScheme" }),
  );
  expect(root.classList.contains("theme-light")).toBe(true);
  expect(native.setTheme).toHaveBeenLastCalledWith("light");
  expect(native.invoke).not.toHaveBeenCalled();

  for (const [event, handler] of listen.mock.calls) {
    if (event === "storage") window.removeEventListener(event, handler);
  }
});
