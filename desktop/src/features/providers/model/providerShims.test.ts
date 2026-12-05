// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
  isTauri: () => true,
}));

import { saveProviderAccount } from "./providerAccounts";
import {
  syncProviderShims,
  syncedCommand,
  __resetProviderShimsForTests,
} from "./providerShims";

beforeEach(() => {
  localStorage.clear();
  invoke.mockReset();
  __resetProviderShimsForTests();
});

describe("provider shim sync", () => {
  it("sends the named profiles and remembers the assigned commands", async () => {
    saveProviderAccount({
      id: "account-work",
      provider: "claude",
      label: "Work",
      cliAlias: "cw",
    });
    invoke.mockResolvedValue([{ accountId: "account-work", command: "cw" }]);

    await syncProviderShims();

    expect(invoke).toHaveBeenCalledWith("provider_shims_sync", {
      accounts: [
        { provider: "claude", id: "account-work", label: "Work", alias: "cw" },
      ],
    });
    expect(syncedCommand("account-work")).toBe("cw");
  });

  it("keeps the last mapping when the host fails", async () => {
    saveProviderAccount({ id: "a", provider: "codex", label: "Work" });
    invoke.mockResolvedValueOnce([{ accountId: "a", command: "codex-work" }]);
    await syncProviderShims();

    invoke.mockRejectedValueOnce(new Error("host gone"));
    await syncProviderShims();

    expect(syncedCommand("a")).toBe("codex-work");
  });

  it("has nothing to remember before the first sync", () => {
    expect(syncedCommand("a")).toBeUndefined();
  });
});
