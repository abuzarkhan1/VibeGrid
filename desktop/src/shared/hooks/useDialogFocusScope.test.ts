// @vitest-environment happy-dom
import {
  act,
  createElement,
  Fragment,
  StrictMode,
  useLayoutEffect,
  useRef,
} from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDialogFocusScope } from "./useDialogFocusScope";

let container: HTMLDivElement;
let root: Root;

function AutofocusDialog() {
  const panel = useDialogFocusScope<HTMLDivElement>({ trap: true });
  return createElement(
    "div",
    { ref: panel, role: "dialog" },
    createElement("input", { autoFocus: true, "aria-label": "Autofocused" }),
  );
}

function OwnerFocusDialog() {
  const panel = useDialogFocusScope<HTMLDivElement>({ trap: true });
  const ownerTarget = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    ownerTarget.current?.focus({ preventScroll: true });
  }, []);
  return createElement(
    Fragment,
    null,
    createElement(
      "div",
      { ref: panel, role: "dialog" },
      createElement("button", { type: "button" }, "Dialog control"),
    ),
    createElement("button", { ref: ownerTarget, type: "button" }, "Owner target"),
  );
}

function DisclosureDialog() {
  const panel = useDialogFocusScope<HTMLDivElement>({ trap: true });
  return createElement(
    "div",
    { ref: panel, role: "dialog" },
    createElement(
      "details",
      null,
      createElement("summary", null, "Processes"),
      createElement("button", { type: "button" }, "Hidden action"),
    ),
    createElement("button", { type: "button" }, "After details"),
  );
}

function Dialog({ empty = false }: { empty?: boolean }) {
  const first = useRef<HTMLButtonElement>(null);
  const panel = useDialogFocusScope<HTMLDivElement>({
    initialFocus: empty ? undefined : first,
    trap: true,
    inert: true,
  });
  return createElement(
    "div",
    { ref: panel, tabIndex: -1, role: "dialog" },
    empty
      ? "No controls"
      : [
          createElement("button", { key: "first", ref: first }, "First"),
          createElement("button", { key: "second" }, "Second"),
        ],
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.replaceChildren();
});

describe("useDialogFocusScope", () => {
  it("focuses the requested control, restores the opener, and restores background inertness", async () => {
    const opener = document.createElement("button");
    opener.textContent = "Open";
    document.body.append(opener);
    opener.focus();

    await act(async () => root.render(createElement(Dialog)));
    const first = container.querySelector<HTMLButtonElement>("button")!;
    expect(document.activeElement).toBe(first);
    expect(opener.inert).toBe(true);

    await act(async () => root.unmount());
    expect(opener.inert).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it("restores the opener when dialog content uses React autofocus", async () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();

    await act(async () => root.render(createElement(AutofocusDialog)));
    expect(document.activeElement).toBe(
      container.querySelector<HTMLInputElement>("input"),
    );

    await act(async () => root.render(null));
    expect(document.activeElement).toBe(opener);
  });

  it("focuses a closed disclosure's summary and skips its hidden controls", async () => {
    await act(async () => root.render(createElement(DisclosureDialog)));
    const summary = container.querySelector<HTMLElement>("summary")!;
    const after = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "After details",
    )!;
    expect(document.activeElement).toBe(summary);

    await act(async () =>
      summary.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(document.activeElement).toBe(after);
  });

  it("wraps Tab and Shift+Tab inside the dialog", async () => {
    await act(async () => root.render(createElement(Dialog)));
    const [first, second] = Array.from(
      container.querySelectorAll<HTMLButtonElement>("button"),
    );

    const forward = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    await act(async () => first.dispatchEvent(forward));
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(second);

    second.focus();
    await act(async () => {
      second.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(document.activeElement).toBe(first);

    await act(async () => {
      first.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(document.activeElement).toBe(second);
  });

  it("focuses the dialog itself when there is no focusable control", async () => {
    await act(async () => root.render(createElement(Dialog, { empty: true })));
    expect(document.activeElement).toBe(
      container.querySelector('[role="dialog"]'),
    );
  });

  it("keeps shared background inert until the last overlapping scope closes", async () => {
    const dialogHost = document.createElement("div");
    const background = document.createElement("div");
    document.body.append(dialogHost, background);

    await act(async () =>
      root.render(
        createElement(
          Fragment,
          null,
          createPortal(createElement(Dialog), dialogHost, "first"),
          createPortal(createElement(Dialog), dialogHost, "second"),
        ),
      ),
    );
    expect(background.inert).toBe(true);

    await act(async () =>
      root.render(
        createElement(
          Fragment,
          null,
          createPortal(createElement(Dialog), dialogHost, "first"),
        ),
      ),
    );
    expect(background.inert).toBe(true);

    await act(async () => root.render(null));
    expect(background.inert).toBe(false);
  });

  it("preserves focus moved by an owner layout effect before autofocus", async () => {
    await act(async () =>
      root.render(
        createElement(StrictMode, null, createElement(OwnerFocusDialog)),
      ),
    );

    expect(document.activeElement).toBe(
      Array.from(container.querySelectorAll("button")).find(
        (button) => button.textContent === "Owner target",
      ),
    );
  });

  it("does not replace focus intentionally placed outside the dialog", async () => {
    const opener = document.createElement("button");
    const ownerTarget = document.createElement("button");
    document.body.append(opener, ownerTarget);
    opener.focus();
    await act(async () => root.render(createElement(Dialog)));

    ownerTarget.inert = false;
    ownerTarget.focus();
    expect(document.activeElement).toBe(ownerTarget);

    await act(async () => root.render(null));
    expect(document.activeElement).toBe(ownerTarget);
  });
});
