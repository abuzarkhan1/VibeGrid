// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RemoteDevicesPanel } from "./RemoteDevicesPanel";
import { HOST_CAPABILITY } from "../model/remoteCapabilities";
import type { HostDescriptor, RemoteMachine } from "../model/protocol";

const remoteRequest = vi.hoisted(() => vi.fn());
vi.mock("../model/connections", () => ({ remoteRequest }));

const machine = {
  id: "m-1",
  name: "Studio Mac",
  endpoint: "https://studio.example",
  environmentId: "env-1",
  kind: "tunnel",
} as unknown as RemoteMachine;

const host = (capabilities: string[]) => ({
  protocolVersion: 1,
  environmentId: "env-1",
  name: "Studio Mac",
  providers: [],
  capabilities,
}) as HostDescriptor;

const devices = [
  {
    id: "d-1",
    name: "This laptop",
    hasKey: true,
    keyId: "4f2a9c1e…",
    keyAdded: Date.now() - 3 * 3_600_000,
    lastUsed: Date.now() - 60_000,
    current: true,
  },
  { id: "d-2", name: "Old desktop", hasKey: false, keyId: null, keyAdded: 0, lastUsed: 0, current: false },
];

let root: Root;
let container: HTMLDivElement;

async function draw(descriptor: HostDescriptor | undefined) {
  await act(async () => {
    root.render(createElement(RemoteDevicesPanel, { machine, host: descriptor }));
    await Promise.resolve();
  });
}

/** Clicks one button by the id the row carries: two rows say "Revoke". */
const click = async (id: string) => {
  const button = container.querySelector<HTMLButtonElement>(
    `[data-setting-id="${id}"]`,
  );
  if (!button) throw new Error(`no ${id} button`);
  await act(async () => {
    button.click();
    await Promise.resolve();
  });
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  remoteRequest.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("remote devices panel", () => {
  it("lists every device and marks the one in use", async () => {
    remoteRequest.mockResolvedValue({ devices });
    await draw(host([HOST_CAPABILITY.devicesManage]));
    expect(container.textContent).toContain("Old desktop");
    expect(container.textContent).toContain("This computer");
    // A keyed device shows the key's fingerprint and when it appeared, so a
    // person can tell their own key from one that showed up without them.
    expect(container.textContent).toContain("key 4f2a9c1e…");
    expect(container.textContent).toContain("Key added 3 hours ago");
    expect(remoteRequest).toHaveBeenCalledWith("m-1", "devices.list");
  });

  it("revokes the confirmed device and re-reads the list from the host", async () => {
    remoteRequest
      .mockResolvedValueOnce({ devices })
      .mockResolvedValueOnce({ revoked: true })
      .mockResolvedValueOnce({ devices: devices.slice(0, 1) });
    await draw(host([HOST_CAPABILITY.devicesManage]));
    await click("revoke-device-d-2");
    // The warning names the device before anything is sent.
    expect(container.textContent).toContain("Old desktop will lose access");
    await click("confirm-revoke-device");
    expect(remoteRequest).toHaveBeenCalledWith("m-1", "devices.revoke", {
      deviceId: "d-2",
    });
    expect(container.textContent).not.toContain("Old desktop");
  });

  it("says a device the host no longer knows was already gone", async () => {
    remoteRequest
      .mockResolvedValueOnce({ devices })
      .mockResolvedValueOnce({ revoked: false })
      .mockResolvedValueOnce({ devices: [] });
    await draw(host([HOST_CAPABILITY.devicesManage]));
    await click("revoke-device-d-2");
    await click("confirm-revoke-device");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Old desktop was not on this machine any more.",
    );
  });

  it("reports a revocation that failed and keeps the device listed", async () => {
    remoteRequest
      .mockResolvedValueOnce({ devices })
      .mockRejectedValueOnce(new Error("The host is unreachable."));
    await draw(host([HOST_CAPABILITY.devicesManage]));
    await click("revoke-device-d-2");
    await click("confirm-revoke-device");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "The host is unreachable.",
    );
    expect(container.textContent).toContain("Old desktop");
  });

  it("does not claim a host that cannot list devices has none", async () => {
    // Asking a host that predates `devices.manage` would turn "cannot tell you"
    // into "there are none", which is a different and wrong statement.
    await draw(host([HOST_CAPABILITY.sessions]));
    expect(container.textContent).toContain("too old to list its devices");
    expect(remoteRequest).not.toHaveBeenCalled();

    await draw(undefined);
    expect(container.textContent).toContain("Reading what Studio Mac can do");
  });
});
