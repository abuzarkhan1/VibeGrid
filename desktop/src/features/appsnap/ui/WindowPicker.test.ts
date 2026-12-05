// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppSnapWindow } from "../../../platform/tauri/appsnap";
import { AppSnapWindowPicker } from "./WindowPicker";

function windowRow(
  id: number,
  appName: string,
  title: string,
  iconPng?: string,
): AppSnapWindow {
  return {
    id,
    appName,
    bundleId: `com.example.${appName.toLowerCase()}`,
    title,
    bounds: { x: 0, y: 0, width: 400, height: 300 },
    frontmost: id === 1,
    ...(iconPng ? { iconPng } : {}),
  };
}

const windows = [
  windowRow(1, "Notes", "Groceries", "aB=="),
  windowRow(2, "Safari", "VibeGrid — Docs"),
  windowRow(3, "Terminal", "zsh"),
];

let root: Root;
let container: HTMLDivElement;
const onChoose = vi.fn();
const onClose = vi.fn();

function rows() {
  return [...container.querySelectorAll<HTMLElement>('[role="option"]')];
}

function search() {
  return container.querySelector<HTMLInputElement>(
    'input[aria-label="Search windows"]',
  )!;
}

function type(text: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setter.call(search(), text);
    search().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function press(key: string, target: HTMLElement = search()) {
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });
}

function render(rows: AppSnapWindow[], busy = false) {
  act(() =>
    root.render(
      createElement(AppSnapWindowPicker, {
        windows: rows,
        busy,
        onChoose,
        onClose,
      }),
    ),
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
    callback();
    return 0;
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  render(windows);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("lists every window with its app icon and title", () => {
  expect(rows()).toHaveLength(3);
  const first = rows()[0];
  expect(first.textContent).toContain("Notes");
  expect(first.textContent).toContain("Groceries");
  expect(first.getAttribute("aria-selected")).toBe("true");
  expect(
    container.querySelector<HTMLImageElement>('img[alt=""]')?.src,
  ).toContain("data:image/png;base64,aB==");
});

it("filters as the user types and resets the highlight", () => {
  press("ArrowDown");
  expect(rows()[1].getAttribute("aria-selected")).toBe("true");
  type("saf");
  expect(rows()).toHaveLength(1);
  expect(rows()[0].textContent).toContain("Safari");
  expect(rows()[0].getAttribute("aria-selected")).toBe("true");
  type("spotify");
  expect(rows()).toHaveLength(0);
  expect(container.textContent).toContain("No matching windows");
});

it("chooses with arrows and Return, or a click", () => {
  press("ArrowDown");
  press("Enter");
  expect(onChoose).toHaveBeenLastCalledWith(2);

  act(() => rows()[2].click());
  expect(onChoose).toHaveBeenLastCalledWith(3);
});

it("closes on Escape", () => {
  press("Escape");
  expect(onClose).toHaveBeenCalledOnce();
});

it("says so when nothing is capturable and ignores Return", () => {
  render([], false);
  expect(container.textContent).toContain("No eligible app windows are open.");
  press("Enter");
  expect(onChoose).not.toHaveBeenCalled();
});

it("does not choose while a capture is in flight", () => {
  render(windows, true);
  press("Enter");
  act(() => rows()[0].click());
  expect(onChoose).not.toHaveBeenCalled();
});
