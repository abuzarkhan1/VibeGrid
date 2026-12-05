import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import {
  APPSNAP_ERROR_CODES,
  appsnapCaptureCurrent,
  appsnapCaptureWindow,
  appsnapErrorMessage,
  appsnapListWindows,
  appsnapOpenPermissionSettings,
  appsnapRequestMicrophone,
  appsnapRequestScreenRecording,
  appsnapSetEnabled,
  appsnapStatus,
  parseAppSnapLevel,
  parseAppSnapMeta,
  parseAppSnapWindow,
  parseAppSnapWindows,
  subscribeAppSnap,
  type AppSnapWindow,
} from "./appsnap";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: vi.fn(),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const windowRow: AppSnapWindow = {
  id: 42,
  appName: "Notes",
  bundleId: "com.apple.Notes",
  title: "Groceries",
  bounds: { x: 10, y: 20, width: 800, height: 600 },
  frontmost: true,
  iconPng: "iVBORw0KGgo=",
};

const meta = {
  windowId: 42,
  appName: "Notes",
  bundleId: "com.apple.Notes",
  title: "Groceries",
  width: 800,
  height: 600,
};

const releases: (() => void)[] = [];

async function flushEvents() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function subscribe(handlers: Parameters<typeof subscribeAppSnap>[0]) {
  const release = subscribeAppSnap(handlers);
  releases.push(release);
  return release;
}

function emit(subscription: number, payload: unknown) {
  vi.mocked(listen).mock.calls[subscription][1]({
    event: "",
    id: subscription,
    payload,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(isTauri).mockReturnValue(true);
  vi.mocked(invoke).mockResolvedValue(undefined);
  vi.mocked(listen).mockResolvedValue(vi.fn());
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  releases.splice(0).forEach((release) => release());
  await flushEvents();
  vi.restoreAllMocks();
});

describe("appsnap commands", () => {
  it("captures the current window with the exclusion list and trail flag", async () => {
    const outcome = { status: "superseded" };
    vi.mocked(invoke).mockResolvedValue(outcome);
    await expect(appsnapCaptureCurrent(["com.example"], true)).resolves.toBe(
      outcome,
    );
    expect(invoke).toHaveBeenCalledExactlyOnceWith("appsnap_capture_current", {
      exclusions: ["com.example"],
      trail: true,
    });
  });

  it("captures a picked window by id", async () => {
    await appsnapCaptureWindow(42, ["com.example"], false);
    expect(invoke).toHaveBeenCalledExactlyOnceWith("appsnap_capture_window", {
      id: 42,
      exclusions: ["com.example"],
      trail: false,
    });
  });

  it("lists windows with the same exclusion list", async () => {
    vi.mocked(invoke).mockResolvedValue([windowRow]);
    await expect(appsnapListWindows(["com.example"])).resolves.toEqual([
      windowRow,
    ]);
    expect(invoke).toHaveBeenCalledExactlyOnceWith("appsnap_list_windows", {
      exclusions: ["com.example"],
    });
  });

  it("registers the shortcut with the exclusions used for shortcut captures", async () => {
    await appsnapSetEnabled(true, "Command+Option+Digit6", ["com.example"]);
    expect(invoke).toHaveBeenCalledExactlyOnceWith("appsnap_set_enabled", {
      enabled: true,
      shortcut: "Command+Option+Digit6",
      exclusions: ["com.example"],
    });
  });

  it("asks for permission state, prompts, and opens the exact settings pane", async () => {
    vi.mocked(invoke)
      .mockResolvedValueOnce({ screenRecording: false, microphone: "denied" })
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce("granted")
      .mockResolvedValueOnce(undefined);
    await expect(appsnapStatus()).resolves.toEqual({
      screenRecording: false,
      microphone: "denied",
    });
    await expect(appsnapRequestScreenRecording()).resolves.toBe(true);
    await expect(appsnapRequestMicrophone()).resolves.toBe("granted");
    await appsnapOpenPermissionSettings("microphone");
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["appsnap_status"],
      ["appsnap_request_screen_recording"],
      ["appsnap_request_microphone"],
      ["appsnap_open_permission_settings", { pane: "microphone" }],
    ]);
  });
});

describe("appsnapErrorMessage", () => {
  it("gives every code its own copy", () => {
    const messages = APPSNAP_ERROR_CODES.map(appsnapErrorMessage);
    expect(messages.every((message) => message.endsWith("."))).toBe(true);
    expect(new Set(messages).size).toBe(APPSNAP_ERROR_CODES.length);
  });

  it("names the permission the user has to grant", () => {
    expect(appsnapErrorMessage("permission_denied")).toContain(
      "Screen Recording",
    );
    expect(appsnapErrorMessage("protected_window")).toContain("protected");
  });
});

describe("appsnap event payloads", () => {
  it("accepts complete rows and drops malformed ones", () => {
    expect(parseAppSnapWindow(windowRow)).toEqual(windowRow);
    expect(parseAppSnapWindow({ ...windowRow, iconPng: undefined })).toEqual({
      id: 42,
      appName: "Notes",
      bundleId: "com.apple.Notes",
      title: "Groceries",
      bounds: { x: 10, y: 20, width: 800, height: 600 },
      frontmost: true,
    });
    expect(parseAppSnapWindow({ ...windowRow, id: "42" })).toBeNull();
    expect(parseAppSnapWindow({ ...windowRow, frontmost: "yes" })).toBeNull();
    expect(
      parseAppSnapWindow({ ...windowRow, bounds: { x: 0, y: 0 } }),
    ).toBeNull();
    expect(parseAppSnapWindow({ ...windowRow, title: 7 })).toBeNull();

    expect(parseAppSnapWindows([windowRow, { id: 0 }])).toEqual([windowRow]);
    expect(parseAppSnapWindows("none")).toBeNull();
  });

  it("validates capture metadata and level samples", () => {
    expect(parseAppSnapMeta(meta)).toEqual(meta);
    expect(parseAppSnapMeta({ ...meta, width: 0 })).toBeNull();
    expect(parseAppSnapMeta({ ...meta, bundleId: 4 })).toBeNull();

    expect(parseAppSnapLevel({ db: -24.5, elapsedMs: 99 })).toEqual({
      db: -24.5,
      elapsedMs: 99,
    });
    expect(parseAppSnapLevel({ db: "loud", elapsedMs: 99 })).toBeNull();
    expect(parseAppSnapLevel({ db: -60 })).toBeNull();
  });
});

describe("subscribeAppSnap", () => {
  it("routes every event to its handler and drops broken payloads", async () => {
    const onCaptured = vi.fn();
    const onPicker = vi.fn();
    const onError = vi.fn();
    const onLevel = vi.fn();
    subscribe({ onCaptured, onPicker, onError, onLevel });
    await flushEvents();

    expect(vi.mocked(listen).mock.calls.map(([name]) => name)).toEqual([
      "appsnap:captured",
      "appsnap:picker",
      "appsnap:error",
      "appsnap:level",
    ]);

    emit(0, { path: "/tmp/a.png", meta });
    emit(0, { path: "/tmp/a.png", meta: { ...meta, windowId: 0 } });
    emit(1, { windows: [windowRow] });
    emit(1, { windows: [] });
    emit(2, { code: "permission_denied", message: "nope" });
    emit(2, { code: "made_up", message: "nope" });
    emit(3, { db: -12, elapsedMs: 66 });
    emit(3, { db: -12 });

    expect(onCaptured).toHaveBeenCalledExactlyOnceWith({
      path: "/tmp/a.png",
      meta,
    });
    expect(onPicker.mock.calls).toEqual([[[windowRow]], [[]]]);
    expect(onError).toHaveBeenCalledExactlyOnceWith({
      code: "permission_denied",
      message: "nope",
    });
    expect(onLevel).toHaveBeenCalledExactlyOnceWith({
      db: -12,
      elapsedMs: 66,
    });
  });

  it("releases every listener and ignores late events", async () => {
    const stops = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
    vi.mocked(listen).mockResolvedValueOnce(stops[0]);
    vi.mocked(listen).mockResolvedValueOnce(stops[1]);
    vi.mocked(listen).mockResolvedValueOnce(stops[2]);
    vi.mocked(listen).mockResolvedValueOnce(stops[3]);
    const onLevel = vi.fn();
    const release = subscribe({ onLevel });
    await flushEvents();
    release();
    emit(3, { db: -12, elapsedMs: 66 });
    await flushEvents();

    expect(onLevel).not.toHaveBeenCalled();
    stops.forEach((stop) => expect(stop).toHaveBeenCalledOnce());
  });

  it("does nothing outside Tauri", async () => {
    vi.mocked(isTauri).mockReturnValue(false);
    subscribe({ onLevel: vi.fn() });
    await flushEvents();
    expect(listen).not.toHaveBeenCalled();
  });

  it("keeps a failed subscription quiet", async () => {
    const error = new Error("no host");
    vi.mocked(listen).mockRejectedValue(error);
    subscribe({ onLevel: vi.fn() });
    await flushEvents();
    expect(console.error).toHaveBeenCalledTimes(4);
    expect(console.error).toHaveBeenCalledWith(error);
  });
});
