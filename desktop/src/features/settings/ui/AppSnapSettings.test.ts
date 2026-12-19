// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { AppSnapSettings } from "./AppSnapSettings";
import {
  loadAppSnapAudioLevels,
  loadAppSnapEnabled,
  loadAppSnapExclusions,
  loadAppSnapShortcut,
} from "../model/settings";

vi.mock("../../../platform/tauri/platform", () => ({
  IS_MAC: true,
  IS_WIN: false,
  IS_LINUX: false,
  MOD: "⌘",
  ALT: "⌥",
  SHIFT: "⇧",
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => true,
}));

let container: HTMLDivElement;
let root: Root;
const data = new Map<string, string>();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  data.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async (command: string) => {
    if (command === "appsnap_status") {
      return { screenRecording: false, microphone: "not_determined" };
    }
    if (command === "appsnap_request_microphone") return "granted";
    if (command === "appsnap_request_screen_recording") return true;
    return undefined;
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(createElement(AppSnapSettings)));
  await flush();
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function switchNamed(label: string): HTMLButtonElement {
  const control = container.querySelector<HTMLButtonElement>(
    `[role="switch"][aria-label="${label}"]`,
  );
  if (!control) throw new Error(`missing switch: ${label}`);
  return control;
}

function buttonNamed(label: string): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find(
    (candidate) => candidate.getAttribute("aria-label") === label,
  );
  if (!button) throw new Error(`missing button: ${label}`);
  return button;
}

describe("AppSnapSettings", () => {
  it("stays off until enabled, then registers the shortcut with the host", async () => {
    await render();
    expect(switchNamed("App window capture").getAttribute("aria-checked")).toBe(
      "false",
    );

    await act(async () => switchNamed("App window capture").click());
    await flush();

    expect(invoke).toHaveBeenCalledWith("appsnap_set_enabled", {
      enabled: true,
      shortcut: "Command+Option+Digit6",
      exclusions: [],
    });
    expect(loadAppSnapEnabled()).toBe(true);
    expect(switchNamed("App window capture").getAttribute("aria-checked")).toBe(
      "true",
    );

    await act(async () => switchNamed("App window capture").click());
    await flush();

    expect(invoke).toHaveBeenLastCalledWith("appsnap_set_enabled", {
      enabled: false,
      shortcut: null,
      exclusions: [],
    });
    expect(loadAppSnapEnabled()).toBe(false);
  });

  it("reverts the switch and shows the reason when the host refuses the shortcut", async () => {
    vi.mocked(invoke).mockImplementation(async (command: string) => {
      if (command === "appsnap_status") {
        return { screenRecording: true, microphone: "granted" };
      }
      throw new Error("Shortcut already in use");
    });
    await render();

    await act(async () => switchNamed("App window capture").click());
    await flush();

    expect(switchNamed("App window capture").getAttribute("aria-checked")).toBe(
      "false",
    );
    expect(loadAppSnapEnabled()).toBe(false);
    expect(container.textContent).toContain("Shortcut already in use");
  });

  it("persists audio levels, exclusions, and re-registers live exclusions on blur", async () => {
    await render();
    await act(async () => switchNamed("App window capture").click());
    await flush();

    await act(async () => switchNamed("Audio levels only").click());
    expect(loadAppSnapAudioLevels()).toBe(true);
    expect(switchNamed("Audio levels only").getAttribute("aria-checked")).toBe(
      "true",
    );

    const field = container.querySelector<HTMLTextAreaElement>(
      '[aria-label="Excluded bundle ids"]',
    )!;
    await act(async () => {
      // EXTERNAL(React): React tracks input state by overriding the element's value property
      // setter, so tests must invoke the prototype descriptor's native setter for onChange to
      // fire.
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )!.set!.call(field, "com.figma.Desktop\ncom.spotify.client");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(loadAppSnapExclusions()).toEqual([
      "com.figma.Desktop",
      "com.spotify.client",
    ]);

    // EXTERNAL(React): React delegates onBlur from the bubbling focusout event rather than
    // blur, so simulated blur events in tests must dispatch focusout with bubbles: true.
    await act(async () =>
      field.dispatchEvent(new FocusEvent("focusout", { bubbles: true })),
    );
    await flush();
    expect(invoke).toHaveBeenLastCalledWith("appsnap_set_enabled", {
      enabled: true,
      shortcut: "Command+Option+Digit6",
      exclusions: ["com.figma.Desktop", "com.spotify.client"],
    });
  });

  it("records a new shortcut through the shared recorder and keeps it registered", async () => {
    await render();
    await act(async () => switchNamed("App window capture").click());
    await flush();

    const recorder = container.querySelector<HTMLInputElement>(
      '[aria-label="Change app window capture shortcut"]',
    )!;
    await act(async () => recorder.click());
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "7",
          code: "Digit7",
          metaKey: true,
          altKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await flush();

    expect(loadAppSnapShortcut()).toBe("Command+Option+Digit7");
    expect(invoke).toHaveBeenLastCalledWith("appsnap_set_enabled", {
      enabled: true,
      shortcut: "Command+Option+Digit7",
      exclusions: [],
    });
    expect(
      container.querySelector<HTMLInputElement>(
        '[aria-label="Change app window capture shortcut"]',
      )!.value,
    ).toBe("⌘⌥7");
  });

  it("opens the exact permission pane and requests access on demand", async () => {
    await render();
    expect(container.textContent).toContain("Not granted");
    expect(container.textContent).toContain("Not requested");

    await act(async () => buttonNamed("Open Screen Recording settings").click());
    await flush();
    expect(invoke).toHaveBeenCalledWith("appsnap_open_permission_settings", {
      pane: "screen-recording",
    });

    await act(async () => buttonNamed("Open microphone settings").click());
    await flush();
    expect(invoke).toHaveBeenCalledWith("appsnap_open_permission_settings", {
      pane: "microphone",
    });

    await act(async () => buttonNamed("Allow microphone access").click());
    await flush();
    expect(invoke).toHaveBeenCalledWith("appsnap_request_microphone");
    expect(container.textContent).toContain("Granted");
  });
});
