// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Composer } from "./Composer";
import type { HarnessId, RuntimeMode } from "../model/session";
import { saveKeybindingOverride } from "../../settings/model/settings";

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));

describe("Composer permission cycling", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  async function render(
    runtimeMode: RuntimeMode,
    onRuntimeModeChange: (mode: RuntimeMode) => void,
    options: { harness?: HarnessId; compact?: boolean } = {},
  ) {
    await act(async () =>
      root.render(
        createElement(Composer, {
          focused: true,
          harness: options.harness ?? "claude",
          model: "claude-sonnet",
          runtimeMode,
          executionCwd: "/repo",
          compact: options.compact,
          hideTopBar: true,
          onFocus: () => {},
          onCwdChange: () => {},
          onModelChange: () => {},
          onRuntimeModeChange,
          onSubmit: () => {},
        }),
      ),
    );
    return container.querySelector("textarea")!;
  }

  function shiftTab(textarea: HTMLTextAreaElement): boolean {
    let dispatched = true;
    act(() => {
      textarea.focus();
      dispatched = textarea.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    return dispatched;
  }

  it("cycles to the next mode without moving focus out of the field", async () => {
    const onChange = vi.fn();
    const textarea = await render("supervised", onChange);

    expect(shiftTab(textarea)).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("auto-accept-edits");
    expect(document.activeElement).toBe(textarea);
  });

  it("wraps from the last mode to the first", async () => {
    const onChange = vi.fn();
    const textarea = await render("full-access", onChange);

    shiftTab(textarea);
    expect(onChange).toHaveBeenCalledWith("supervised");
  });

  it("leaves backward tab alone when the picker is hidden", async () => {
    const onChange = vi.fn();
    const fx = await render("supervised", onChange, { harness: "fx" });
    expect(shiftTab(fx)).toBe(true);

    const compact = await render("supervised", onChange, { compact: true });
    expect(shiftTab(compact)).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not touch plain Tab", async () => {
    const onChange = vi.fn();
    const textarea = await render("supervised", onChange);

    let dispatched = true;
    act(() => {
      textarea.focus();
      dispatched = textarea.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          bubbles: true,
          cancelable: true,
        }),
      );
    });

    expect(dispatched).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("advertises the shortcut on the access picker", async () => {
    await render("supervised", vi.fn());

    expect(
      container
        .querySelector("[data-access-picker-trigger]")
        ?.getAttribute("aria-keyshortcuts"),
    ).toBe("Shift+Tab");
  });

  it("honours disabled and rebound access-cycle shortcuts", async () => {
    saveKeybindingOverride("Composer: Cycle Access Mode", { disabled: true });
    const onChange = vi.fn();
    const disabled = await render("supervised", onChange);
    expect(shiftTab(disabled)).toBe(true);
    expect(onChange).not.toHaveBeenCalled();

    act(() =>
      saveKeybindingOverride("Composer: Cycle Access Mode", {
        shortcut: "Option+KeyM",
      }),
    );
    const rebound = await render("supervised", onChange);
    let dispatched = true;
    act(() => {
      rebound.focus();
      dispatched = rebound.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "m",
          code: "KeyM",
          altKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(dispatched).toBe(false);
    expect(onChange).toHaveBeenCalledExactlyOnceWith("auto-accept-edits");
    expect(
      container
        .querySelector("[data-access-picker-trigger]")
        ?.getAttribute("aria-keyshortcuts"),
    ).toBe("Alt+M");

    act(() => saveKeybindingOverride("Composer: Cycle Access Mode", {}));
    expect(
      container
        .querySelector("[data-access-picker-trigger]")
        ?.getAttribute("aria-keyshortcuts"),
    ).toBe("Shift+Tab");
  });
});
