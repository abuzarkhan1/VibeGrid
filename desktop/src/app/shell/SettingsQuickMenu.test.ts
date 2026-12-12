// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsQuickMenu } from "./SettingsQuickMenu";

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
