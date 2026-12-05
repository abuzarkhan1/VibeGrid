// @vitest-environment happy-dom
import { act, createElement } from "react";
import { listen, type EventCallback } from "@tauri-apps/api/event";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  computerUseKill,
  computerUseRequestRearm,
  computerUseRevoke,
  computerUseStatus,
  type ComputerUseStatus,
} from "../../../platform/tauri/computerUse";
import {
  appsnapOpenPermissionSettings,
  appsnapRequestScreenRecording,
} from "../../../platform/tauri/appsnap";
import { ComputerUseSettings } from "./ComputerUseSettings";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => true,
}));
vi.mock("../../../platform/tauri/computerUse", () => ({
  computerUseStatus: vi.fn(),
  computerUseKill: vi.fn(),
  computerUseRequestRearm: vi.fn(),
  computerUseRevoke: vi.fn(),
}));
// The panel subscribes to the kill event so the chord works while it is open;
// the subscription is mocked here like every other native surface.
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));
vi.mock("../../../platform/tauri/appsnap", () => ({
  appsnapRequestScreenRecording: vi.fn(),
  appsnapOpenPermissionSettings: vi.fn(),
}));

const status: ComputerUseStatus = {
  platform: "macos",
  supported: true,
  permissionGranted: false,
  accessibilityPermissionGranted: false,
  killShortcutRegistered: true,
  authorization: {
    killed: false,
    generation: 1,
    grants: [],
    queuedActions: 0,
    auditEvents: 0,
  },
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  vi.mocked(computerUseStatus).mockResolvedValue(status);
  vi.mocked(appsnapRequestScreenRecording).mockResolvedValue(true);
  vi.mocked(appsnapOpenPermissionSettings).mockResolvedValue(undefined);
  vi.mocked(computerUseRevoke).mockResolvedValue(undefined);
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
  await act(async () => root.render(createElement(ComputerUseSettings)));
  await flush();
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function buttonNamed(label: string): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find(
    (candidate) => candidate.getAttribute("aria-label") === label,
  );
  if (!button) throw new Error(`missing button: ${label}`);
  return button;
}

function textNamed(text: string): boolean {
  return container.textContent?.includes(text) ?? false;
}

describe("ComputerUseSettings", () => {
  it("requests Screen Recording and refreshes the host status", async () => {
    vi.mocked(computerUseStatus)
      .mockResolvedValueOnce(status)
      .mockResolvedValueOnce({
        ...status,
        permissionGranted: true,
        accessibilityPermissionGranted: true,
      });
    await render();

    await act(async () => buttonNamed("Allow screen recording").click());
    await flush();

    expect(appsnapRequestScreenRecording).toHaveBeenCalledOnce();
    expect(textNamed("Ready")).toBe(true);
  });

  it("opens the exact Screen Recording settings pane", async () => {
    await render();
    await act(async () =>
      buttonNamed("Open Screen Recording settings").click(),
    );
    expect(appsnapOpenPermissionSettings).toHaveBeenCalledExactlyOnceWith(
      "screen-recording",
    );
  });

  it("opens Accessibility settings when only input permission is missing", async () => {
    vi.mocked(computerUseStatus).mockResolvedValue({
      ...status,
      permissionGranted: true,
      accessibilityPermissionGranted: false,
    });
    await render();

    expect(textNamed("Accessibility required")).toBe(true);
    expect(() => buttonNamed("Allow screen recording")).toThrow();
    await act(async () =>
      buttonNamed("Open Accessibility settings").click(),
    );
    expect(appsnapOpenPermissionSettings).toHaveBeenCalledExactlyOnceWith(
      "accessibility",
    );
  });

  it("engages the kill switch and requires native re-arm confirmation", async () => {
    vi.mocked(computerUseKill).mockResolvedValue({
      ...status.authorization,
      killed: true,
      generation: 2,
    });
    vi.mocked(computerUseRequestRearm).mockResolvedValue({
      ...status.authorization,
      generation: 3,
    });
    await render();

    await act(async () => buttonNamed("Kill switch").click());
    await act(async () => buttonNamed("Re-arm").click());
    await flush();

    expect(computerUseKill).toHaveBeenCalledOnce();
    expect(computerUseRequestRearm).toHaveBeenCalledOnce();
  });

  it("revokes a named active grant without exposing screen content", async () => {
    vi.mocked(computerUseStatus).mockResolvedValue({
      ...status,
      permissionGranted: true,
      accessibilityPermissionGranted: true,
      authorization: {
        ...status.authorization,
        grants: [
          {
            id: "grant-1",
            caller: "main",
            sessionId: "session-a",
            target: {
              windowId: 42,
              pid: 200,
              bundleId: "com.example.notes",
            },
            actions: ["observe"],
            createdAtMs: 1,
            expiresAtMs: 30_001,
            actionBudget: 2,
            remainingActions: 1,
            generation: 1,
          },
        ],
      },
    });
    await render();

    await act(async () =>
      buttonNamed("Revoke com.example.notes for session-a").click(),
    );
    expect(computerUseRevoke).toHaveBeenCalledExactlyOnceWith("grant-1");
  });

  it("reports an unavailable global shortcut instead of promising it works", async () => {
    vi.mocked(computerUseStatus).mockResolvedValue({
      ...status,
      killShortcutRegistered: false,
    });
    await render();

    expect(textNamed("Global shortcut unavailable")).toBe(true);
    expect(textNamed("Press")).toBe(false);
    expect(() => buttonNamed("Kill switch")).not.toThrow();
  });

  it("surfaces a failed kill-event refresh instead of leaving stale status", async () => {
    let onKill: EventCallback<unknown> | undefined;
    vi.mocked(listen).mockImplementationOnce(async (_event, callback) => {
      onKill = callback;
      return () => {};
    });
    await render();
    vi.mocked(computerUseStatus).mockRejectedValueOnce(new Error("status offline"));

    await act(async () => {
      await onKill?.({
        event: "vibegrid://computer-use-kill",
        id: 1,
        payload: null,
      });
    });
    await flush();

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "status offline",
    );
  });

  it("states unsupported platforms instead of offering permission controls", async () => {
    vi.mocked(computerUseStatus).mockResolvedValue({
      ...status,
      platform: "windows",
      supported: false,
    });
    await render();

    expect(textNamed("Unsupported on windows")).toBe(true);
    expect(() => buttonNamed("Allow screen recording")).toThrow();
    expect(() => buttonNamed("Kill switch")).toThrow();
  });
});
