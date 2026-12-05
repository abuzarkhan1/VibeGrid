// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useWorkspaceAppSnap } from "./useWorkspaceAppSnap";
import { appsnapErrorMessage } from "../../../platform/tauri/appsnap";
import { saveAppSnapExclusions } from "../../settings/model/settings";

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

type Api = ReturnType<typeof useWorkspaceAppSnap>;

const windowRow = (id: number) => ({
  id,
  appName: `App ${id}`,
  bundleId: `com.app.${id}`,
  title: `Window ${id}`,
  bounds: { x: 0, y: 0, width: 100, height: 100 },
  frontmost: id === 1,
});

const meta = {
  windowId: 7,
  appName: "Fig",
  bundleId: "com.fig.app",
  title: "Design",
  width: 800,
  height: 600,
};

let container: HTMLDivElement;
let root: Root;
let api: Api;
let route: ReturnType<typeof vi.fn>;
let notify: ReturnType<typeof vi.fn>;
let listeners: Map<string, (event: { payload: unknown }) => void>;
const data = new Map<string, string>();

function Probe() {
  api = useWorkspaceAppSnap({
    routeCapture: route,
    notifyError: notify,
  });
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
  route = vi.fn();
  notify = vi.fn();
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
  await flush();
}

function invocations(command: string) {
  return vi
    .mocked(invoke)
    .mock.calls.filter(([called]) => called === command)
    .map(([, args]) => args);
}

describe("useWorkspaceAppSnap", () => {
  it("captures the frontmost window, honouring saved exclusions, and routes it", async () => {
    saveAppSnapExclusions(["com.never.me"]);
    vi.mocked(invoke).mockResolvedValue({
      status: "captured",
      path: "/tmp/vibegrid-captures/a/b.png",
      meta,
    });
    await render();

    await act(async () => api.captureCurrent());
    await flush();

    expect(invocations("appsnap_capture_current")).toEqual([
      { exclusions: ["com.never.me"], trail: false },
    ]);
    expect(route).toHaveBeenCalledExactlyOnceWith(
      "/tmp/vibegrid-captures/a/b.png",
    );
    expect(api.picker).toBeNull();
    expect(api.permission).toBe(false);
    expect(api.busy).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });

  it("lists windows when the frontmost app is VibeGrid and captures the choice", async () => {
    vi.mocked(invoke).mockResolvedValueOnce({
      status: "picker",
      windows: [windowRow(1), windowRow(2)],
    });
    await render();

    await act(async () => api.captureCurrent());
    await flush();
    expect(api.picker?.map((row) => row.id)).toEqual([1, 2]);

    vi.mocked(invoke).mockResolvedValueOnce({
      status: "captured",
      path: "/tmp/vibegrid-captures/b.png",
      meta,
    });
    await act(async () => api.chooseWindow(2));
    await flush();

    expect(invocations("appsnap_capture_window")).toEqual([
      { id: 2, exclusions: [], trail: false },
    ]);
    expect(route).toHaveBeenCalledExactlyOnceWith(
      "/tmp/vibegrid-captures/b.png",
    );
    expect(api.picker).toBeNull();
  });

  it("drops a superseded result without routing or reporting", async () => {
    vi.mocked(invoke).mockResolvedValue({ status: "superseded" });
    await render();

    await act(async () => api.captureCurrent());
    await flush();

    expect(route).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(api.picker).toBeNull();
    expect(api.permission).toBe(false);
  });

  it("asks for Screen Recording, then retries the same capture", async () => {
    vi.mocked(invoke).mockResolvedValueOnce({
      status: "error",
      code: "permission_denied",
      message: "Denied",
    });
    await render();

    await act(async () => api.captureCurrent());
    await flush();
    expect(api.permission).toBe(true);
    expect(notify).not.toHaveBeenCalled();

    vi.mocked(invoke).mockResolvedValueOnce({
      status: "captured",
      path: "/tmp/vibegrid-captures/c.png",
      meta,
    });
    await act(async () => api.retry());
    await flush();

    expect(api.permission).toBe(false);
    expect(route).toHaveBeenCalledExactlyOnceWith(
      "/tmp/vibegrid-captures/c.png",
    );
    expect(invocations("appsnap_capture_current")).toHaveLength(2);
  });

  it("reports other failures with static copy, never the host message", async () => {
    vi.mocked(invoke).mockResolvedValue({
      status: "error",
      code: "protected_window",
      message: "CGWindowList returned garbage",
    });
    await render();

    await act(async () => api.captureCurrent());
    await flush();

    expect(notify).toHaveBeenCalledExactlyOnceWith(
      appsnapErrorMessage("protected_window"),
    );
    expect(api.permission).toBe(false);
  });

  it("keeps one capture in flight", async () => {
    let finish!: (value: unknown) => void;
    vi.mocked(invoke).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await render();

    await act(async () => {
      void api.captureCurrent();
      void api.captureCurrent();
    });
    await flush();
    expect(invocations("appsnap_capture_current")).toHaveLength(1);

    await act(async () => finish({ status: "superseded" }));
    await flush();
    expect(api.busy).toBe(false);
  });

  it("routes shortcut events and the View menu item exactly like a button capture", async () => {
    vi.mocked(invoke).mockResolvedValue({ status: "superseded" });
    await render();

    await emit("appsnap:captured", {
      path: "/tmp/vibegrid-captures/shortcut.png",
      meta,
    });
    expect(route).toHaveBeenCalledExactlyOnceWith(
      "/tmp/vibegrid-captures/shortcut.png",
    );

    await emit("appsnap:picker", { windows: [windowRow(3)] });
    expect(api.picker?.map((row) => row.id)).toEqual([3]);

    await emit("appsnap:error", {
      code: "capture_failed",
      message: "spawn failed",
    });
    expect(notify).toHaveBeenLastCalledWith(appsnapErrorMessage("capture_failed"));

    await emit("capture_app_window", null);
    expect(invocations("appsnap_capture_current")).toHaveLength(1);
  });

  it("releases its listeners on unmount", async () => {
    await render();
    expect(listeners.size).toBeGreaterThan(0);
    await act(async () => root.unmount());
    await flush();
    expect(listeners.size).toBe(0);
  });
});
