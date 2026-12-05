// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Event } from "@tauri-apps/api/event";
import { Composer } from "./Composer";
import type { DictationEvent } from "./useDictation";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  isMac: true,
}));

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: native.listen }));
vi.mock("../../../platform/tauri/platform", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  get IS_MAC() {
    return native.isMac;
  },
}));

class FakeSpeechRecognition {
  static instances: FakeSpeechRecognition[] = [];

  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  onstart: ((event: Event) => void) | null = null;
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onend: ((event: Event) => void) | null = null;
  start = vi.fn();
  stop = vi.fn();
  abort = vi.fn();

  constructor() {
    FakeSpeechRecognition.instances.push(this);
  }
}

let container: HTMLDivElement;
let root: Root;
let handlers: Array<(event: Event<DictationEvent>) => void>;

async function render(compact = false) {
  await act(async () =>
    root.render(
      createElement(Composer, {
        focused: true,
        compact,
        harness: "claude",
        model: "claude-sonnet",
        runtimeMode: "supervised",
        executionCwd: "/repo",
        hideTopBar: true,
        onFocus: () => {},
        onCwdChange: () => {},
        onModelChange: () => {},
        onRuntimeModeChange: () => {},
        onSubmit: () => {},
      }),
    ),
  );
  return container.querySelector("textarea")!;
}

function button(label: string) {
  return container.querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"]`,
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  native.isMac = true;
  FakeSpeechRecognition.instances = [];
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  vi.stubGlobal("SpeechRecognition", undefined);
  vi.stubGlobal("webkitSpeechRecognition", undefined);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  handlers = [];
  native.invoke
    .mockReset()
    .mockImplementation(async (command: string) =>
      command === "list_project_files" ? [] : undefined,
    );
  native.listen.mockReset().mockImplementation(async (_event, handler) => {
    handlers.push(handler);
    return () => {};
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("dictates into the composer at the caret", async () => {
  const textarea = await render();
  textarea.value = "please";
  textarea.setSelectionRange(6, 6);

  await act(async () => {
    button("Dictate")!.click();
  });
  await act(async () => {});
  expect(native.invoke).toHaveBeenCalledWith("dictation_start");
  await act(async () => {
    for (const handler of handlers) {
      handler({
        id: 1,
        event: "dictation:event",
        payload: { kind: "status", status: "listening" },
      });
    }
  });
  expect(button("Stop dictation")).not.toBeNull();

  await act(async () => {
    for (const handler of handlers) {
      handler({
        id: 1,
        event: "dictation:event",
        payload: { kind: "final", text: "write tests" },
      });
    }
  });

  expect(textarea.value).toBe("please write tests ");
  expect(textarea.selectionStart).toBe(18);
  expect(button("Dictate")).not.toBeNull();
});

it("stops a live dictation when the microphone button is pressed again", async () => {
  await render();
  await act(async () => {
    button("Dictate")!.click();
  });
  await act(async () => {});
  await act(async () => {
    for (const handler of handlers) {
      handler({
        id: 1,
        event: "dictation:event",
        payload: { kind: "status", status: "listening" },
      });
    }
  });
  await act(async () => {
    button("Stop dictation")!.click();
  });
  expect(native.invoke).toHaveBeenCalledWith("dictation_stop");
});

it("shows a disabled microphone with an accessible unsupported reason", async () => {
  native.isMac = false;
  vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  await render();

  const reason =
    "Speech recognition is not supported by this browser or webview.";
  const mic = container.querySelector<HTMLButtonElement>(
    'button[aria-label^="Dictation unavailable"]',
  );
  expect(mic).not.toBeNull();
  expect(mic!.disabled).toBe(true);
  expect(mic!.getAttribute("aria-label")).toContain(reason);
  expect(mic!.title).toBe(reason);
  expect(container.textContent).not.toContain(reason);
});

it("offers browser dictation with an explicit cloud-service tooltip", async () => {
  native.isMac = false;
  vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
  vi.stubGlobal("SpeechRecognition", FakeSpeechRecognition);
  await render();

  const mic = button("Dictate")!;
  expect(mic.disabled).toBe(false);
  expect(mic.title).toContain("cloud service");

  await act(async () => mic.click());
  expect(FakeSpeechRecognition.instances[0].start).toHaveBeenCalledTimes(1);
  expect(native.invoke).not.toHaveBeenCalledWith("dictation_start");
});

it("keeps the microphone hidden in compact mode", async () => {
  await render(true);

  expect(button("Dictate")).toBeNull();
  expect(
    container.querySelector('button[aria-label^="Dictation unavailable"]'),
  ).toBeNull();
});
