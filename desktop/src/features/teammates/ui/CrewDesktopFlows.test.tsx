// @vitest-environment happy-dom
import { it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { recordedActions } from "./TeachRecorder";
import {
  loadIslandPreferences,
  saveIslandPreferences,
} from "../island/islandPreferences";
import {
  loadCrewLayoutSnapshot,
  saveCrewLayoutSnapshot,
} from "./CrewStartupShell";
import {
  setManagedProvider,
  maintainManagedProviders,
  lastUpdateFailed,
} from "../model/managedRuntimeUpdates";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { AgentDockApp } from "../dock/AgentDockApp";
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => false,
}));
beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
});
it("only accepts structural selectors from the teaching pane", () => {
  const target = "div:nth-of-type(1)>button:nth-of-type(2)";
  const rows = recordedActions([
    { action: "click", target, value: "sensitive" },
    { action: "type", target: "password" },
    { action: "navigate", target: "https://bad.example/?token=x" },
    { action: "click", target: "a:nth-of-type(1); send" },
  ]);
  expect(rows).toEqual([
    { action: "click", target, timestampMs: expect.any(Number) },
  ]);
});
it("keeps legacy pill settings and honours forced notch after a reload", () => {
  saveIslandPreferences({ enabled: true, floating: true, showIdle: true });
  expect(loadIslandPreferences()).toMatchObject({
    floating: true,
    forceNotch: false,
  });
  saveIslandPreferences({ floating: false, forceNotch: true });
  expect(loadIslandPreferences()).toMatchObject({
    showIdle: true,
    forceNotch: true,
    floating: false,
  });
});
it("retains the main thread owner, side thread, inspector and split target", () => {
  const layout = {
    activeId: "m",
    sideThreadId: "s",
    splitTargetId: "second",
    infoOpen: true,
    railWidth: 280,
  };
  saveCrewLayoutSnapshot(layout);
  expect(loadCrewLayoutSnapshot()).toEqual(layout);
});
it("never downloads by default or replaces a system install", async () => {
  await maintainManagedProviders();
  expect(invoke).not.toHaveBeenCalled();
  const binary = {
    installMode: "binary",
    latestVersion: "2",
    installed: true,
    updateAvailable: true,
  };
  for (const id of ["external", "managed", "new", "unsupported"])
    setManagedProvider(id, true);
  vi.mocked(invoke)
    .mockResolvedValueOnce([
      { ...binary, providerId: "external" },
      { ...binary, providerId: "managed", managedPath: "managed/bin" },
      { ...binary, providerId: "new", installed: false },
      { ...binary, providerId: "unsupported", installMode: "unavailable" },
      { ...binary, providerId: "other", installed: false },
    ])
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({});
  await maintainManagedProviders();
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["provider_runtime_check_updates"],
    ["provider_runtime_install", { providerId: "managed" }],
    ["provider_runtime_install", { providerId: "new" }],
  ]);
  expect(lastUpdateFailed("managed")).toBe(true);
});
it("opens a specific completed task from the shelf without sending a message", () => {
  const host = document.createElement("div"),
    root = createRoot(host),
    open = vi.fn(),
    send = vi.fn();
  act(() =>
    root.render(
      <AgentDockApp
        autoHide={false}
        seats={[]}
        shelf={[{ taskId: "t", title: "Release notes" }]}
        onOpenTask={open}
        onSend={send}
      />,
    ),
  );
  act(() =>
    host
      .querySelector<HTMLButtonElement>('[aria-label="Finished tasks"]')!
      .click(),
  );
  act(() =>
    host.querySelector<HTMLButtonElement>('[title="Release notes"]')!.click(),
  );
  expect(open).toHaveBeenCalledWith("t");
  expect(send).not.toHaveBeenCalled();
  act(() => root.unmount());
});
