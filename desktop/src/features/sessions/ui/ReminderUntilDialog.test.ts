// @vitest-environment happy-dom
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReminderUntilDialog } from "./ReminderUntilDialog";

let container: HTMLDivElement;
let root: Root;
const onConfirm = vi.fn();
const onClose = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  onConfirm.mockReset();
  onClose.mockReset();
  vi.spyOn(Date, "now").mockReturnValue(new Date(2030, 0, 15, 12).getTime());
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function typeTime(value: string) {
  const input = document.querySelector<HTMLInputElement>(
    'input[placeholder="HH:mm"]',
  );
  expect(input).not.toBeNull();
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setter.call(input, value);
    input!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function click(label: string) {
  const button = [...document.querySelectorAll("button")].find(
    (item) => item.textContent === label,
  );
  expect(button, `Button ${label}`).toBeDefined();
  act(() => button!.click());
}

describe("ReminderUntilDialog", () => {
  it("keeps autofocus on the date grid under StrictMode", async () => {
    await act(async () =>
      root.render(
        createElement(
          StrictMode,
          null,
          createElement(ReminderUntilDialog, { onConfirm, onClose }),
        ),
      ),
    );

    const dialog = document.querySelector('[role="dialog"]')!;
    const focusedDay = dialog.querySelector<HTMLButtonElement>(
      '[role="grid"] button[tabindex="0"]',
    );
    expect(focusedDay).not.toBeNull();
    expect(document.activeElement).toBe(focusedDay);
    expect(document.activeElement).not.toBe(
      dialog.querySelector('[aria-label="Close"]'),
    );
  });

  it("schedules the selected local minute", () => {
    act(() => root.render(createElement(ReminderUntilDialog, {
      onConfirm,
      onClose,
    })));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    click("Set reminder");
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(
      new Date(2030, 0, 15, 13).getTime(),
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it("rejects a past minute without scheduling", () => {
    act(() => root.render(createElement(ReminderUntilDialog, {
      onConfirm,
      onClose,
    })));
    typeTime("11:59");
    click("Set reminder");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "future",
    );
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("cancels without scheduling", () => {
    act(() => root.render(createElement(ReminderUntilDialog, {
      onConfirm,
      onClose,
    })));
    click("Cancel");
    expect(onClose).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
