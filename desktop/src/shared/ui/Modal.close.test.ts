// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Modal } from "./Modal";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("Modal close handling", () => {
  it("stays interactive when a caller declines onClose", () => {
    const onClose = vi.fn();
    act(() => {
      root.render(
        createElement(Modal, {
          title: "Saving",
          onClose,
          children: createElement("button", { type: "button" }, "Save"),
        }),
      );
    });
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const close = document.querySelector<HTMLButtonElement>('[aria-label="Close"]')!;
    act(() => close.click());
    act(() => close.click());
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(dialog.isConnected).toBe(true);
    expect(dialog.style.opacity).not.toBe("0");
    expect(dialog.style.pointerEvents).not.toBe("none");
    const panel = dialog.closest<HTMLElement>(".fixed") ?? dialog;
    expect(panel.style.pointerEvents).not.toBe("none");
  });

  it("routes backdrop and Escape presses to onClose without hiding the panel first", () => {
    const onClose = vi.fn();
    act(() => {
      root.render(
        createElement(Modal, {
          title: "Saving",
          onClose,
          children: "Body",
        }),
      );
    });
    const backdrop = document.querySelector<HTMLElement>(".modal-backdrop")!;
    act(() => {
      backdrop.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });
});
