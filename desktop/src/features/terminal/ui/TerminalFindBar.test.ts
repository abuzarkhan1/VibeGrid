// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { TerminalFindBar } from "./TerminalFindBar";

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  host?.remove();
  host = null;
  vi.unstubAllGlobals();
});

function render(
  props: Partial<Parameters<typeof TerminalFindBar>[0]> = {},
  behind?: { onMouseDown: () => void },
) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  const handlers = {
    onQueryChange: vi.fn(),
    onToggleCase: vi.fn(),
    onNext: vi.fn(),
    onPrevious: vi.fn(),
    onClose: vi.fn(),
  };
  const bar = createElement(TerminalFindBar, {
    query: "",
    caseSensitive: false,
    noResults: false,
    ...handlers,
    ...props,
  });
  act(() => {
    root!.render(
      behind
        ? createElement("div", { onMouseDown: behind.onMouseDown }, bar)
        : bar,
    );
  });
  return handlers;
}

function input(): HTMLInputElement {
  const element = host!.querySelector<HTMLInputElement>(
    'input[aria-label="Find in terminal"]',
  );
  if (!element) throw new Error("find input missing");
  return element;
}

function key(element: HTMLElement, init: KeyboardEventInit) {
  act(() => {
    element.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
    );
  });
}

it("focuses the query field and reports typing", () => {
  const handlers = render();
  expect(document.activeElement).toBe(input());
  // EXTERNAL(React): React tracks controlled input values by overriding the element's value
  // property, so DOM tests must call HTMLInputElement.prototype's native value setter before
  // dispatching an input event.
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setter.call(input(), "needle");
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(handlers.onQueryChange).toHaveBeenCalledWith("needle");
});

it("keeps presses inside the bar from refocusing the terminal", () => {
  const onMouseDown = vi.fn();
  render({ query: "needle" }, { onMouseDown });
  act(() => {
    input().dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
    );
  });
  expect(onMouseDown).not.toHaveBeenCalled();
});

it("steps matches with Enter and Shift+Enter", () => {
  const handlers = render({ query: "needle" });
  key(input(), { key: "Enter" });
  expect(handlers.onNext).toHaveBeenCalledTimes(1);
  key(input(), { key: "Enter", shiftKey: true });
  expect(handlers.onPrevious).toHaveBeenCalledTimes(1);
  expect(handlers.onNext).toHaveBeenCalledTimes(1);
});

it("closes on Escape and from the close button", () => {
  const handlers = render({ query: "needle" });
  key(input(), { key: "Escape" });
  expect(handlers.onClose).toHaveBeenCalledTimes(1);
  act(() => {
    host!
      .querySelector<HTMLButtonElement>('button[aria-label="Close find"]')!
      .click();
  });
  expect(handlers.onClose).toHaveBeenCalledTimes(2);
});

it("toggles case sensitivity and shows no-results only for a query", () => {
  const handlers = render({ query: "Needle", noResults: true });
  const toggle = host!.querySelector<HTMLButtonElement>(
    'button[aria-label="Match case"]',
  )!;
  expect(toggle.getAttribute("aria-pressed")).toBe("false");
  act(() => toggle.click());
  expect(handlers.onToggleCase).toHaveBeenCalledTimes(1);
  expect(host!.textContent).toContain("No results");
});

it("keeps the no-results note quiet while the query is empty", () => {
  render({ noResults: true, query: "" });
  expect(host!.textContent).not.toContain("No results");
});
