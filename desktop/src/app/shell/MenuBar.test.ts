// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MenuBar } from "./MenuBar";

let root: Root;
let host: HTMLElement;
let props: ComponentProps<typeof MenuBar>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  props = {
    onNew: vi.fn(),
    onCloseCurrentTab: vi.fn(),
    onToggleSessionSidebar: vi.fn(),
    onToggleSidebar: vi.fn(),
    onCommandPalette: vi.fn(),
    onSplit: vi.fn(),
    onFocus: vi.fn(),
    onNewTerminalTab: vi.fn(),
  };
  act(() => root.render(createElement(MenuBar, props)));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function pick(menu: string, item: string) {
  act(() => {
    for (const type of ["keydown", "keyup"]) {
      window.dispatchEvent(new KeyboardEvent(type, { key: "Alt" }));
    }
  });
  const button = Array.from(host.querySelectorAll("button")).find(
    (el) => el.textContent === menu,
  );
  act(() => button!.click());
  const row = Array.from(
    document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ).find((el) => el.textContent?.startsWith(item));
  expect(row, item).toBeDefined();
  act(() => row!.click());
}

it("restores the focused terminal for New Tab and Close Pane", () => {
  const input = document.createElement("input");
  document.body.append(input);
  input.focus();
  try {
    const command = vi.fn(() => expect(document.activeElement).toBe(input));
    act(() =>
      root.render(
        createElement(MenuBar, {
          ...props,
          onNew: command,
          onCloseCurrentTab: command,
        }),
      ),
    );
    pick("File", "New Tab");
    pick("File", "Close Pane");
    expect(command).toHaveBeenCalledTimes(2);
  } finally {
    input.remove();
  }
});

it("routes palette, split, focus, terminal and Crew actions", () => {
  pick("File", "Command Palette");
  expect(props.onCommandPalette).toHaveBeenCalledOnce();
  pick("View", "Split Pane Down");
  expect(props.onSplit).toHaveBeenCalledWith("down");
  pick("View", "Focus Pane Left");
  expect(props.onFocus).toHaveBeenCalledWith("left");
  pick("Terminal", "New Terminal Tab");
  expect(props.onNewTerminalTab).toHaveBeenCalledOnce();
  const request = vi.fn();
  window.addEventListener("crew_stop_all", request, { once: true });
  pick("Crew", "Stop All");
  expect(request).toHaveBeenCalledOnce();
});
