// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
const tauri = vi.fn(() => true);
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
  isTauri: () => tauri(),
}));

import {
  probeProviderAuthStatus,
  supportsAuthStatus,
  watchProviderAuthStatus,
} from "./providerAuthStatus";

beforeEach(() => {
  invoke.mockReset();
  tauri.mockReturnValue(true);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("provider auth status", () => {
  it("only offers status for providers with a prompt-free status command", () => {
    expect(supportsAuthStatus("claude")).toBe(true);
    expect(supportsAuthStatus("codex")).toBe(true);
    expect(supportsAuthStatus("cursor")).toBe(false);
    expect(supportsAuthStatus("devin")).toBe(false);
  });

  it("asks the host for the account's sign-in state", async () => {
    invoke.mockResolvedValue("authenticated");
    await expect(
      probeProviderAuthStatus("claude", "account-work"),
    ).resolves.toBe("authenticated");
    expect(invoke).toHaveBeenCalledWith("provider_auth_status", {
      provider: "claude",
      accountId: "account-work",
    });

    invoke.mockResolvedValue("unauthenticated");
    await expect(probeProviderAuthStatus("codex", "default")).resolves.toBe(
      "unauthenticated",
    );
    expect(invoke).toHaveBeenLastCalledWith("provider_auth_status", {
      provider: "codex",
      accountId: null,
    });
  });

  it("returns null without asking for unsupported providers or outside Tauri", async () => {
    await expect(probeProviderAuthStatus("cursor")).resolves.toBeNull();
    expect(invoke).not.toHaveBeenCalled();

    tauri.mockReturnValue(false);
    await expect(probeProviderAuthStatus("claude")).resolves.toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("treats an unavailable host as unknown rather than signed out", async () => {
    invoke.mockRejectedValue(new Error("host gone"));
    await expect(probeProviderAuthStatus("claude")).resolves.toBeNull();
  });

  it("polls until the provider confirms the sign-in", async () => {
    vi.useFakeTimers();
    const probe = vi
      .fn()
      .mockResolvedValueOnce("unauthenticated")
      .mockResolvedValueOnce("unknown")
      .mockResolvedValueOnce("authenticated");
    const onSignedIn = vi.fn();
    const onTimeout = vi.fn();
    const stop = watchProviderAuthStatus(
      "claude",
      "account-work",
      { onSignedIn, onTimeout },
      { intervalMs: 1_000, probe },
    );

    await vi.advanceTimersByTimeAsync(0);
    expect(probe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(onSignedIn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(onSignedIn).toHaveBeenCalledTimes(1);
    expect(onTimeout).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(5_000);
    expect(probe).toHaveBeenCalledTimes(3);
    stop();
  });

  it("stops at the time limit with an actionable timeout", async () => {
    vi.useFakeTimers();
    const probe = vi.fn().mockResolvedValue("unauthenticated");
    const onSignedIn = vi.fn();
    const onTimeout = vi.fn();
    watchProviderAuthStatus(
      "codex",
      undefined,
      { onSignedIn, onTimeout },
      { intervalMs: 1_000, timeoutMs: 5_000, probe },
    );

    await vi.advanceTimersByTimeAsync(4_999);
    expect(onTimeout).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(onTimeout).toHaveBeenCalledTimes(1);

    const calls = probe.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(probe).toHaveBeenCalledTimes(calls);
    expect(onSignedIn).not.toHaveBeenCalled();
  });
});
