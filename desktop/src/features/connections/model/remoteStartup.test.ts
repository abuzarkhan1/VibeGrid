// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { applySavedRemoteAutoReconnect } from "./connections";

describe("startup reconnect preference", () => {
  it("sends the saved value and survives a failing bridge", async () => {
    const send = vi.fn(async (_on: boolean) => undefined);
    await applySavedRemoteAutoReconnect(send, false);
    expect(send).toHaveBeenCalledWith(false);

    const failing = vi.fn(async () => {
      throw new Error("bridge not ready");
    });
    await expect(
      applySavedRemoteAutoReconnect(failing, true),
    ).resolves.toBeUndefined();
    expect(failing).toHaveBeenCalledWith(true);
  });
});
