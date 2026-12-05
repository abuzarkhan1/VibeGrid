// @vitest-environment happy-dom
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModalPanel } from "./Modal";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("ModalPanel focus", () => {
  it("contains Tab, restores its opener, and releases the background", async () => {
    const opener = document.createElement("button");
    opener.textContent = "Open dialog";
    document.body.append(opener);
    opener.focus();

    await act(async () =>
      root.render(
        createElement(ModalPanel, {
          title: "Example",
          onClose: vi.fn(),
          children: createElement("button", { type: "button" }, "Body action"),
        }),
      ),
    );

    const close = container.querySelector<HTMLButtonElement>(
      '[aria-label="Close"]',
    )!;
    const action = container.querySelector<HTMLButtonElement>(
      "button:not([aria-label])",
    )!;
    expect(document.activeElement).toBe(close);
    expect(opener.inert).toBe(true);

    action.focus();
    act(() => {
      action.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(document.activeElement).toBe(close);
    act(() => {
      close.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(document.activeElement).toBe(action);

    await act(async () => root.render(null));
    expect(document.activeElement).toBe(opener);
    expect(opener.inert).toBe(false);
  });

  it("preserves focus placed by an autofocused child", async () => {
    await act(async () =>
      root.render(
        createElement(
          StrictMode,
          null,
          createElement(ModalPanel, {
            title: "Example",
            onClose: vi.fn(),
            children: createElement(
              "button",
              { type: "button", autoFocus: true },
              "Body action",
            ),
          }),
        ),
      ),
    );

    expect(document.activeElement).toBe(
      container.querySelector<HTMLButtonElement>("button:not([aria-label])"),
    );
  });

  it("focuses the panel when its header and controls are hidden", async () => {
    await act(async () =>
      root.render(
        createElement(ModalPanel, {
          title: "Authentication required",
          minimalHeader: true,
          hideClose: true,
          onClose: vi.fn(),
          children: "Sign in to continue",
        }),
      ),
    );

    expect(document.activeElement).toBe(
      container.querySelector<HTMLElement>('[role="dialog"]'),
    );
  });
});
