// @vitest-environment happy-dom

import { act, createElement, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { runUpdateFlow } from "../model/updater";
import { AppUpdateDialog } from "./AppUpdateDialog";
import { SidebarUpdateFooter, UpdateRailButton } from "./SidebarUpdate";

const { download, events } = vi.hoisted(() => ({
  download: vi.fn(),
  events: { emit: (_event: { payload: unknown }) => {} },
}));
vi.mock("@tauri-apps/api/app", () => ({
  getVersion: async () => "0.17.2",
  getBundleType: async () => "app",
  BundleType: { Deb: "deb", Rpm: "rpm" },
}));
vi.mock("@tauri-apps/plugin-updater", () => ({
  check: async () => ({
    version: "0.17.3",
    body: "Release notes",
  }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string) => command === "app_update_install" ? download() : null,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (_name: string, callback: typeof events.emit) => {
    events.emit = callback;
    return () => {};
  },
}));
vi.mock("../../features/telemetry/telemetry", () => ({ trackFeatureAction: vi.fn() }));
vi.mock("../../features/settings/model/sounds", () => ({ announceUpdateAvailable: vi.fn() }));
vi.mock("../../platform/tauri/diagnostics", () => ({ recordDiagnostic: vi.fn() }));

it("shows the themed manual prompt and hands the download to the sidebar card", async () => {
  let finish!: () => void;
  download.mockImplementation(() => {
    events.emit({ payload: { currentVersion: "0.17.2", version: "0.17.3", revision: 1, phase: "downloading", progress: 42, downloadedBytes: 8400000, totalBytes: 20000000 } });
    return new Promise<boolean>((resolve) => { finish = () => resolve(true); });
  });

  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(createElement(Fragment, null, createElement(SidebarUpdateFooter), createElement(UpdateRailButton), createElement(AppUpdateDialog))); });
    await act(async () => { await runUpdateFlow(true); });
    let dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("VibeGrid 0.17.3 is available");
    expect(dialog?.textContent).toContain("Release notes");
    const later = Array.from(dialog?.querySelectorAll("button") ?? []).find(
      (button) => button.textContent === "Later",
    );
    expect(later).toBeDefined();
    await act(async () => { later?.click(); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(download).not.toHaveBeenCalled();

    const header = host.querySelector<HTMLButtonElement>(".update-card-header");
    expect(header?.textContent).toContain("Update to 0.17.3");
    expect(header?.getAttribute("aria-expanded")).toBe("false");
    await act(async () => { header?.click(); });
    expect(header?.textContent).toContain("VibeGrid 0.17.3");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => { header?.click(); });
    dialog = document.querySelector('[role="dialog"]');
    const install = Array.from(dialog?.querySelectorAll("button") ?? []).find(
      (button) => button.textContent === "Download and restart",
    );
    expect(install).toBeDefined();

    await act(async () => { install?.click(); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(host.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("42");
    expect(header?.isConnected).toBe(true);
    expect(header?.textContent).toContain("8.4 of 20.0 MB");
    expect(header?.textContent).toContain("42%");
    expect(host.querySelector("[data-update-announcer]")?.textContent).toBe("Downloading VibeGrid 0.17.3, 25%.");
    await act(async () => { header?.click(); });
    expect(document.querySelector("dialog, [role=dialog]")?.textContent).toContain("Updating to VibeGrid 0.17.3");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("42% · 8.4 of 20.0 MB");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Release notes");

    await act(async () => { finish(); });
    expect(host.textContent).toContain("Restarting…");
  } finally {
    await act(async () => { root.unmount(); });
    host.remove();
    vi.unstubAllGlobals();
  }
});
