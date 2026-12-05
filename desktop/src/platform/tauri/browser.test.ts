import { afterEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  approveBrowserDownload,
  cancelBrowserDownload,
  closeBrowserPopup,
  snapshotBrowserPaneUrl,
  subscribeBrowserDownload,
  subscribeBrowserPopup,
  type BrowserDownloadEvent,
  type BrowserPopupEvent,
} from "./browser";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => undefined),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => vi.fn()),
}));

afterEach(() => {
  vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
  vi.mocked(listen).mockReset().mockResolvedValue(vi.fn());
});

describe("browser lifecycle contract", () => {
  it("reads the authoritative URL before a resident tab is evicted", async () => {
    vi.mocked(invoke).mockResolvedValueOnce("https://example.com/current");

    await expect(snapshotBrowserPaneUrl("tab-1")).resolves.toBe(
      "https://example.com/current",
    );
    expect(invoke).toHaveBeenCalledWith("browser_snapshot_url", {
      paneId: "tab-1",
    });
  });
});

describe("browser popup contract", () => {
  it("closes only the host-owned popup id", async () => {
    await closeBrowserPopup("popup-0");
    expect(invoke).toHaveBeenCalledWith("browser_close_popup", {
      popupId: "popup-0",
    });
  });

  it("forwards popup lifecycle payloads and unsubscribes", async () => {
    const stopListening = vi.fn();
    vi.mocked(listen).mockResolvedValue(stopListening);
    const handler = vi.fn();
    const stop = subscribeBrowserPopup(handler);
    await vi.waitFor(() => expect(listen).toHaveBeenCalled());
    expect(listen).toHaveBeenCalledWith(
      "vibegrid://browser-popup",
      expect.any(Function),
    );
    const callback = vi.mocked(listen).mock.calls[0][1] as (event: {
      payload: BrowserPopupEvent;
    }) => void;
    const payload: BrowserPopupEvent = {
      popup: "popup-0",
      pane: "tab-1",
      url: "https://example.com/callback?code=1",
      title: "Signed in",
      phase: "returned",
    };
    callback({ payload });
    expect(handler).toHaveBeenCalledWith(payload);
    stop();
    expect(stopListening).toHaveBeenCalledOnce();
  });

  it("stops a listener that resolves after disposal", async () => {
    let resolveListen: (stop: () => void) => void = () => {};
    vi.mocked(listen).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveListen = resolve;
        }),
    );
    const stopListening = vi.fn();
    const stop = subscribeBrowserPopup(vi.fn());
    stop();
    resolveListen(stopListening);
    await vi.waitFor(() => expect(stopListening).toHaveBeenCalledOnce());
  });

  it("opens destination selection for one pending download", async () => {
    await approveBrowserDownload("download-1", "tab-1");
    expect(invoke).toHaveBeenCalledWith("browser_approve_download", {
      requestId: "download-1",
      paneId: "tab-1",
    });
  });

  it("cancels only the host-owned download request", async () => {
    await cancelBrowserDownload("download-1", "tab-1");
    expect(invoke).toHaveBeenCalledWith("browser_cancel_download", {
      requestId: "download-1",
      paneId: "tab-1",
    });
  });

  it("forwards download provenance and unsubscribes", async () => {
    const handler = vi.fn();
    const stop = subscribeBrowserDownload(handler);
    await vi.waitFor(() => expect(listen).toHaveBeenCalled());
    expect(listen).toHaveBeenCalledWith(
      "vibegrid://browser-download",
      expect.any(Function),
    );
    const callback = vi.mocked(listen).mock.calls[0][1] as (event: {
      payload: BrowserDownloadEvent;
    }) => void;
    const payload: BrowserDownloadEvent = {
      requestId: "download-1",
      pane: "tab-1",
      url: "https://example.com/export.csv",
      sourceUrl: "https://example.com/reports",
      filename: "export.csv",
      destination: "/Users/ada/Downloads/export.csv",
      phase: "completed",
    };
    callback({ payload });
    expect(handler).toHaveBeenCalledWith(payload);
    stop();
  });
});
