// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useComposerAppSnap } from "./useComposerAppSnap";
import { appsnapErrorMessage } from "../../../platform/tauri/appsnap";
import { saveAppSnapAudioLevels } from "../../settings/model/settings";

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
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

type Api = ReturnType<typeof useComposerAppSnap>;

const meta = {
  windowId: 3,
  appName: "Fig",
  bundleId: "com.fig.app",
  title: "Design",
  width: 640,
  height: 480,
};

let container: HTMLDivElement;
let root: Root;
let api: Api;
let attach: ReturnType<typeof vi.fn>;
let onError: ReturnType<typeof vi.fn>;
let listeners: Map<string, (event: { payload: unknown }) => void>;
let enabled: boolean;
const data = new Map<string, string>();

function Probe() {
  api = useComposerAppSnap({ enabled, attach, onError });
  return null;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  data.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
  listeners = new Map();
  vi.mocked(listen).mockReset();
  vi.mocked(listen).mockImplementation(async (name, handler) => {
    listeners.set(name, handler as (event: { payload: unknown }) => void);
    return () => listeners.delete(name);
  });
  vi.mocked(invoke).mockReset();
  attach = vi.fn(async () => {});
  onError = vi.fn();
  enabled = true;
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
  await act(async () => root.render(createElement(Probe)));
  await flush();
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function emit(name: string, payload: unknown) {
  const handler = listeners.get(name);
  if (!handler) throw new Error(`no listener for ${name}`);
  await act(async () => handler({ payload }));
}

function invocations(command: string) {
  return vi
    .mocked(invoke)
    .mock.calls.filter(([called]) => called === command)
    .map(([, args]) => args);
}

describe("useComposerAppSnap", () => {
  it("draws level samples while a trail capture runs and attaches the result", async () => {
    saveAppSnapAudioLevels(true);
    let finish!: (value: unknown) => void;
    vi.mocked(invoke).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await render();

    await act(async () => {
      void api.captureCurrent();
    });
    await flush();

    expect(invocations("appsnap_capture_current")).toEqual([
      { exclusions: [], trail: true },
    ]);
    expect(api.trailActive).toBe(true);
    expect(listeners.has("appsnap:level")).toBe(true);

    await emit("appsnap:level", { db: -30, elapsedMs: 33 });
    await emit("appsnap:level", { db: 0, elapsedMs: 66 });
    expect(api.levels).toEqual([50, 100]);

    await act(async () => finish({ status: "captured", path: "/tmp/a.png", meta }));
    await flush();

    expect(attach).toHaveBeenCalledExactlyOnceWith("/tmp/a.png");
    expect(api.trailActive).toBe(false);
    expect(api.levels).toEqual([]);
    expect(listeners.has("appsnap:level")).toBe(false);
  });

  it("keeps the trail off and unsubscribed unless the setting is on", async () => {
    vi.mocked(invoke).mockResolvedValue({
      status: "captured",
      path: "/tmp/b.png",
      meta,
    });
    await render();

    await act(async () => api.captureCurrent());
    await flush();

    expect(invocations("appsnap_capture_current")).toEqual([
      { exclusions: [], trail: false },
    ]);
    expect(vi.mocked(listen).mock.calls.map(([name]) => name)).not.toContain(
      "appsnap:level",
    );
    expect(attach).toHaveBeenCalledExactlyOnceWith("/tmp/b.png");
  });

  it("offers its own picker and captures the chosen window", async () => {
    vi.mocked(invoke).mockResolvedValueOnce({
      status: "picker",
      windows: [
        {
          id: 9,
          appName: "Safari",
          bundleId: "com.apple.Safari",
          title: "Docs",
          bounds: { x: 0, y: 0, width: 10, height: 10 },
          frontmost: false,
        },
      ],
    });
    await render();

    await act(async () => api.captureCurrent());
    await flush();
    expect(api.picker?.map((row) => row.id)).toEqual([9]);

    vi.mocked(invoke).mockResolvedValueOnce({
      status: "captured",
      path: "/tmp/c.png",
      meta,
    });
    await act(async () => api.chooseWindow(9));
    await flush();

    expect(invocations("appsnap_capture_window")).toEqual([
      { id: 9, exclusions: [], trail: false },
    ]);
    expect(attach).toHaveBeenCalledExactlyOnceWith("/tmp/c.png");
    expect(api.picker).toBeNull();
  });

  it("does nothing while attachments are unavailable", async () => {
    enabled = false;
    await render();

    await act(async () => api.captureCurrent());
    await flush();

    expect(invoke).not.toHaveBeenCalled();
    expect(api.busy).toBe(false);
  });

  it("reports failures through the composer error line", async () => {
    vi.mocked(invoke).mockResolvedValue({
      status: "error",
      code: "timeout",
      message: "screencapture hung",
    });
    await render();

    await act(async () => api.captureCurrent());
    await flush();

    expect(onError).toHaveBeenLastCalledWith(appsnapErrorMessage("timeout"));
    expect(attach).not.toHaveBeenCalled();
  });
});
