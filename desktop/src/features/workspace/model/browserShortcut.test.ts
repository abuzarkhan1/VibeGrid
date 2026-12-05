import { describe, expect, it, vi } from "vitest";
import {
  applyBrowserShortcut,
  type BrowserShortcutEvent,
} from "./browserShortcut";

function handlers() {
  return {
    onNewTab: vi.fn(),
    onCloseTab: vi.fn(),
    onActivateTab: vi.fn(),
  };
}

function event(overrides: Partial<BrowserShortcutEvent> = {}): BrowserShortcutEvent {
  return { pane: "pane-1", action: "new", ...overrides };
}

describe("browser shortcut events from the native view", () => {
  it("opens a tab in the pane the event names", () => {
    const calls = handlers();
    applyBrowserShortcut(event(), calls);
    expect(calls.onNewTab).toHaveBeenCalledWith("pane-1");
    expect(calls.onCloseTab).not.toHaveBeenCalled();
    expect(calls.onActivateTab).not.toHaveBeenCalled();
  });

  it("closes the active tab in the pane the event names", () => {
    const calls = handlers();
    applyBrowserShortcut(event({ action: "close" }), calls);
    expect(calls.onCloseTab).toHaveBeenCalledWith("pane-1");
    expect(calls.onNewTab).not.toHaveBeenCalled();
  });

  it("activates by zero-based index, where -1 means the last tab", () => {
    const calls = handlers();
    applyBrowserShortcut(event({ action: "activate", index: 2 }), calls);
    applyBrowserShortcut(event({ action: "activate", index: -1 }), calls);
    expect(calls.onActivateTab).toHaveBeenNthCalledWith(1, "pane-1", 2);
    expect(calls.onActivateTab).toHaveBeenNthCalledWith(2, "pane-1", -1);
  });

  it("ignores an action it does not know", () => {
    const calls = handlers();
    applyBrowserShortcut(event({ action: "reload" }), calls);
    expect(calls.onNewTab).not.toHaveBeenCalled();
    expect(calls.onCloseTab).not.toHaveBeenCalled();
    expect(calls.onActivateTab).not.toHaveBeenCalled();
  });

  it("ignores an event that names no pane", () => {
    const calls = handlers();
    applyBrowserShortcut(event({ pane: "" }), calls);
    expect(calls.onNewTab).not.toHaveBeenCalled();
  });
});
