// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsQuickMenu, updateMenuItem } from "./SettingsQuickMenu";
import { dismissUpdateDialog, useUpdater } from "../model/updater";

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe.each([false, true])("settings menu (compact: %s)", (compact) => {
  it("opens a section and opens settings", async () => {
    const open = vi.fn();
    const select = vi.fn();
    await act(async () => root.render(createElement(SettingsQuickMenu, { compact, onOpenSettings: open, onSelectSection: select })));
    await act(async () => host.querySelector("button")!.click());
    const menu = document.querySelector('[role="menu"][aria-label="Settings and shortcuts"]')!;
    expect(menu).toBeTruthy();
    expect(host.querySelector("button")?.getAttribute("aria-expanded")).toBe("true");
    const appearance = Array.from(menu.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes("Appearance"))!;
    await act(async () => appearance.click());
    const submenu = document.querySelector('[role="menu"][aria-label="Appearance"]')!;
    const settings = Array.from(submenu.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes("Appearance settings"))!;
    await act(async () => settings.click());
    expect(select).toHaveBeenCalledWith("appearance");
    expect(open).toHaveBeenCalledOnce();
    expect(document.querySelector('[role="menu"][aria-label="Settings and shortcuts"]')).toBeNull();
  });
  it("navigates by keyboard and returns focus on Escape", async () => {
    await act(async () => root.render(createElement(SettingsQuickMenu, { compact, onOpenSettings: vi.fn(), onSelectSection: vi.fn() })));
    const trigger = host.querySelector("button")!;
    await act(async () => trigger.click());
    const menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="Settings and shortcuts"]')!;
    const items = menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
    await act(async () => menu.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true })));
    expect(document.activeElement).toBe(items[items.length - 1]);
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(document.querySelector('[role="menu"][aria-label="Settings and shortcuts"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});


describe("appearance submenu", () => {
  it("supports keyboard navigation and closing the flyout", async () => {
    await act(async () => root.render(createElement(SettingsQuickMenu, { onOpenSettings: vi.fn(), onSelectSection: vi.fn() })));
    await act(async () => host.querySelector("button")!.click());
    const appearance = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find((button) => button.textContent === "Appearance")!;
    appearance.focus();
    await act(async () => appearance.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })));
    expect(document.querySelector('[role="menu"][aria-label="Appearance"]')).toBeTruthy();
    const flyout = document.querySelector<HTMLElement>('[role="menu"][aria-label="Appearance"]')!;
    await act(async () => flyout.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true })));
    expect(document.querySelector('[role="menu"][aria-label="Appearance"]')).toBeNull();
    expect(document.activeElement).toBe(appearance);
  });
  it("opens on hover and changes the saved theme without opening settings", async () => {
    localStorage.setItem("vibegrid.colorScheme", "dark");
    const open = vi.fn();
    await act(async () => root.render(createElement(SettingsQuickMenu, { onOpenSettings: open, onSelectSection: vi.fn() })));
    await act(async () => host.querySelector("button")!.click());
    const appearance = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find((button) => button.textContent === "Appearance")!;
    await act(async () => appearance.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    const submenu = document.querySelector('[role="menu"][aria-label="Appearance"]')!;
    expect(submenu).toBeTruthy();
    expect(submenu.querySelector('[aria-checked="true"]')?.textContent).toBe("Dark");
    const light = Array.from(submenu.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === "Light")!;
    await act(async () => light.click());
    expect(localStorage.getItem("vibegrid.colorScheme")).toBe("light");
    expect(document.documentElement.classList.contains("theme-light")).toBe(true);
    expect(open).not.toHaveBeenCalled();
    expect(document.querySelector('[role="menu"][aria-label="Appearance"]')).toBeNull();
    document.documentElement.classList.remove("theme-light");
    localStorage.removeItem("vibegrid.colorScheme");
  });
  it("applies and clears the Liquid Glass theme from the submenu", async () => {
    localStorage.setItem("vibegrid.colorScheme", "dark");
    await act(async () => root.render(createElement(SettingsQuickMenu, { onOpenSettings: vi.fn(), onSelectSection: vi.fn() })));
    await act(async () => host.querySelector("button")!.click());
    const appearance = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find((button) => button.textContent === "Appearance")!;
    await act(async () => appearance.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    const submenu = document.querySelector('[role="menu"][aria-label="Appearance"]')!;
    const glass = Array.from(submenu.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === "Liquid Glass")!;
    expect(glass).toBeTruthy();
    await act(async () => glass.click());
    expect(localStorage.getItem("vibegrid.colorScheme")).toBe("glass");
    expect(document.documentElement.classList.contains("theme-glass")).toBe(true);
    expect(document.documentElement.classList.contains("theme-light")).toBe(false);
    document.documentElement.classList.remove("theme-glass");
    localStorage.removeItem("vibegrid.colorScheme");
  });
});

describe("update item", () => {
  const base = { currentVersion: "0.20.0" };

  it("names what the click will do in each update state", () => {
    expect(updateMenuItem({ ...base, phase: "idle" })).toEqual({
      label: "Check for updates", detail: "0.20.0", attention: false,
    });
    expect(updateMenuItem({ ...base, phase: "current" }).detail).toBe("Up to date");
    expect(updateMenuItem({ ...base, phase: "checking" }).label).toBe("Checking for updates…");
    expect(updateMenuItem({ ...base, phase: "available", availableVersion: "0.21.0" })).toEqual({
      label: "Update to 0.21.0", attention: true,
    });
    expect(updateMenuItem({ ...base, phase: "downloading", availableVersion: "0.21.0", progress: 40 }).detail).toBe("40%");
    expect(updateMenuItem({ ...base, phase: "available", availableVersion: "0.21.0", restartRequired: true }).label).toBe("Restart to update");
    expect(updateMenuItem({ ...base, phase: "error", error: "offline" }).label).toBe("Check for updates");
  });

  it("closes the menu and opens the update dialog", async () => {
    let dialogOpen = false;
    const Probe = () => { dialogOpen = useUpdater().dialogOpen; return null; };
    await act(async () => root.render(createElement("div", null,
      createElement(Probe), createElement(SettingsQuickMenu, { onOpenSettings: vi.fn() }))));
    await act(async () => host.querySelector("button")!.click());
    const item = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find((button) => button.textContent?.includes("Check for updates"))!;
    await act(async () => item.click());
    expect(dialogOpen).toBe(true);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    await act(async () => dismissUpdateDialog());
  });
});
