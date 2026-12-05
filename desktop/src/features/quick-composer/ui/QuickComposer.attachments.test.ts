// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { QuickComposer } from "./QuickComposer";

const native = vi.hoisted(() => ({
  hide: vi.fn(),
  shown: () => {},
  level: null as null | ((event: { payload: unknown }) => void),
  submitFails: false,
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ hide: native.hide }),
}));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn().mockResolvedValue(undefined),
  listen: vi.fn(async (name, callback) => {
    if (name === "quick_composer_shown") native.shown = callback;
    if (name === "appsnap:level")
      native.level = callback as (event: { payload: unknown }) => void;
    return () => {};
  }),
}));
vi.mock("../../../platform/tauri/fs", () => ({
  pickFiles: async () => ["/tmp/image.png"],
  basename: (path: string) => path.split("/").pop(),
  subscribeGitChanged: () => () => {},
  gitBranches: async () => null,
}));
vi.mock("./useQuickPickerMotion", () => ({ useQuickPickerMotion: () => {} }));
vi.mock("./QuickProjectIcon", () => ({
  QuickProjectIcon: () => null,
  loadQuickProjectAppearance: () => ({}),
}));
vi.mock("./QuickModelSelector", () => ({ QuickModelSelector: () => null }));
vi.mock("../model/quickComposer", async (actual) => ({
  ...(await actual<object>()),
  loadQuickProjects: () => ["/tmp/project"],
  initialQuickChoice: () => ({ harness: "codex", model: "test" }),
  resolveQuickModel: () => ({
    harness: "codex",
    id: "test",
    name: "Test model",
  }),
}));

let root: Root;
let container: HTMLDivElement;
function button(label: string) {
  return [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) =>
      button.textContent?.trim() === label ||
      button.getAttribute("aria-label") === label,
  )!;
}
async function attach() {
  act(() => button("Add attachment").click());
  await act(async () => {
    button("Choose files…").click();
  });
}
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
    callback();
    return 0;
  });
  native.submitFails = false;
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "inspect_paths")
      return [
        { path: "/tmp/image.png", name: "image.png", size: 4, isDir: false },
      ];
    if (cmd === "read_file_base64") return "dGVzdA==";
    if (cmd === "quick_composer_submit" && native.submitFails)
      throw new Error("Could not start session");
    return undefined;
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(createElement(QuickComposer, { onShown: () => {} })),
  );
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.clear();
  native.level = null;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("uploads from the plus menu, preserves attachments on dismissal, and submits them", async () => {
  await attach();
  expect(
    container.querySelector('button[aria-label="Open image.png full screen"]'),
  ).not.toBeNull();
  act(() => button("Close composer").click());
  expect(invoke).toHaveBeenCalledWith("quick_composer_dismiss");
  await act(async () => native.shown());
  expect(
    container.querySelector('button[aria-label="Open image.png full screen"]'),
  ).not.toBeNull();
  expect(button("Start").disabled).toBe(false);
  await act(async () => button("Start").click());
  expect(invoke).toHaveBeenCalledWith("quick_composer_submit", {
    request: expect.objectContaining({
      prompt: "",
      attachments: [
        expect.objectContaining({ path: "/tmp/image.png", kind: "image" }),
      ],
    }),
  });
  expect(
    container.querySelector('button[aria-label="Open image.png full screen"]'),
  ).toBeNull();
});

it("retains attachments for retry if starting the session fails", async () => {
  await attach();
  native.submitFails = true;
  await act(async () => button("Start").click());
  expect(container.textContent).toContain("Could not start session");
  expect(
    container.querySelector('button[aria-label="Open image.png full screen"]'),
  ).not.toBeNull();
  expect(button("Start").disabled).toBe(false);
});

it("captures an app window from the plus menu into the attachment staging", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "appsnap_capture_current")
      return {
        status: "picker",
        windows: [
          {
            id: 7,
            appName: "Xcode",
            bundleId: "com.apple.dt.Xcode",
            title: "App.tsx — vibegrid",
            bounds: { x: 0, y: 0, width: 800, height: 600 },
            frontmost: true,
          },
        ],
      };
    if (cmd === "appsnap_capture_window")
      return {
        status: "captured",
        path: "/tmp/image.png",
        meta: {
          windowId: 7,
          appName: "Xcode",
          bundleId: "com.apple.dt.Xcode",
          title: "App.tsx — vibegrid",
          width: 800,
          height: 600,
        },
      };
    if (cmd === "inspect_paths")
      return [
        { path: "/tmp/image.png", name: "image.png", size: 4, isDir: false },
      ];
    if (cmd === "read_file_base64") return "dGVzdA==";
    return undefined;
  });
  act(() => button("Add attachment").click());
  await act(async () => button("Capture app window…").click());
  expect(invoke).toHaveBeenCalledWith("appsnap_capture_current", {
    exclusions: [],
    trail: false,
  });
  const dialog = container.querySelector<HTMLElement>(
    '[role="dialog"][aria-label="Capture an app window"]',
  );
  expect(dialog).not.toBeNull();
  expect(dialog!.textContent).toContain("Xcode");
  expect(dialog!.textContent).toContain("App.tsx — vibegrid");
  await act(async () => {
    dialog!.querySelector<HTMLButtonElement>('[role="option"]')!.click();
  });
  expect(invoke).toHaveBeenCalledWith("appsnap_capture_window", {
    id: 7,
    exclusions: [],
    trail: false,
  });
  expect(
    container.querySelector('[role="dialog"][aria-label="Capture an app window"]'),
  ).toBeNull();
  expect(
    container.querySelector('button[aria-label="Open image.png full screen"]'),
  ).not.toBeNull();
});

it("draws the level trail only while a trail capture runs", async () => {
  localStorage.setItem("vibegrid.appsnapAudioLevels", "true");
  let settle: (outcome: unknown) => void = () => {};
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "appsnap_capture_current")
      return new Promise((resolve) => {
        settle = resolve;
      });
    if (cmd === "inspect_paths")
      return [
        { path: "/tmp/image.png", name: "image.png", size: 4, isDir: false },
      ];
    if (cmd === "read_file_base64") return "dGVzdA==";
    return undefined;
  });
  act(() => button("Add attachment").click());
  act(() => button("Capture app window…").click());
  await act(async () => {});
  expect(invoke).toHaveBeenCalledWith("appsnap_capture_current", {
    exclusions: [],
    trail: true,
  });
  expect(listen).toHaveBeenCalledWith("appsnap:level", expect.any(Function));
  expect(
    container.querySelector('[aria-label="Microphone levels"]'),
  ).toBeNull();
  act(() => native.level!({ payload: { db: -30, elapsedMs: 12 } }));
  const strip = container.querySelector('[aria-label="Microphone levels"]');
  expect(strip).not.toBeNull();
  expect(strip!.querySelectorAll("span")).toHaveLength(1);
  await act(async () => {
    settle({
      status: "captured",
      path: "/tmp/image.png",
      meta: {
        windowId: 7,
        appName: "Xcode",
        bundleId: "com.apple.dt.Xcode",
        title: "App.tsx — vibegrid",
        width: 800,
        height: 600,
      },
    });
  });
  expect(
    container.querySelector('[aria-label="Microphone levels"]'),
  ).toBeNull();
  expect(
    container.querySelector('button[aria-label="Open image.png full screen"]'),
  ).not.toBeNull();
});
