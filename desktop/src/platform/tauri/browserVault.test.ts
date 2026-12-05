import { afterEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  acceptBrowserVaultCapture,
  browserVaultCookieSources,
  browserVaultStatus,
  changeBrowserVaultMaster,
  configureBrowserVault,
  dismissBrowserVaultCapture,
  fillBrowserVaultLogin,
  importBrowserVaultCookies,
  lockBrowserVault,
  onBrowserVaultOffer,
  removeBrowserVaultLogin,
  revealBrowserVaultLogin,
  saveBrowserVaultLogin,
  setupBrowserVaultMaster,
  unlockBrowserVault,
} from "./browserVault";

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

describe("browser vault commands", () => {
  it("reads the snapshot without any secret argument", async () => {
    await browserVaultStatus();
    expect(invoke).toHaveBeenLastCalledWith("browser_vault_status");
  });

  it("passes credentials only through the documented arguments", async () => {
    await setupBrowserVaultMaster("twelve-chars-long-password");
    expect(invoke).toHaveBeenLastCalledWith("browser_vault_setup_master", {
      password: "twelve-chars-long-password",
    });

    await changeBrowserVaultMaster("old-twelve-chars", "new-twelve-chars");
    expect(invoke).toHaveBeenLastCalledWith("browser_vault_change_master", {
      current: "old-twelve-chars",
      new: "new-twelve-chars",
    });

    await unlockBrowserVault("twelve-chars-long-password");
    expect(invoke).toHaveBeenLastCalledWith("browser_vault_unlock", {
      password: "twelve-chars-long-password",
    });

    await lockBrowserVault();
    expect(invoke).toHaveBeenLastCalledWith("browser_vault_lock");

    await configureBrowserVault({ offerSave: true, autosave: false });
    expect(invoke).toHaveBeenLastCalledWith("browser_vault_configure", {
      settings: { offerSave: true, autosave: false },
    });

    await saveBrowserVaultLogin({
      origin: "https://example.com",
      username: "ada",
      password: "correct-horse",
      label: "Work",
    });
    expect(invoke).toHaveBeenLastCalledWith("browser_vault_save_login", {
      origin: "https://example.com",
      username: "ada",
      password: "correct-horse",
      label: "Work",
    });

    await removeBrowserVaultLogin("login-1");
    expect(invoke).toHaveBeenLastCalledWith("browser_vault_remove_login", {
      id: "login-1",
    });

    await revealBrowserVaultLogin("login-1", "twelve-chars-long-password");
    expect(invoke).toHaveBeenLastCalledWith("browser_vault_reveal", {
      id: "login-1",
      masterPassword: "twelve-chars-long-password",
    });

    await revealBrowserVaultLogin("login-1");
    expect(invoke).toHaveBeenLastCalledWith("browser_vault_reveal", {
      id: "login-1",
      masterPassword: null,
    });

    await fillBrowserVaultLogin("pane-1", "login-1");
    expect(invoke).toHaveBeenLastCalledWith("browser_vault_fill", {
      paneId: "pane-1",
      id: "login-1",
    });
  });

  it("lists cookie sources and sends an explicit import scope", async () => {
    await browserVaultCookieSources();
    expect(invoke).toHaveBeenLastCalledWith("browser_vault_cookie_sources");

    await importBrowserVaultCookies("chrome", "Default", {
      kind: "site",
      host: "github.com",
    });
    expect(invoke).toHaveBeenLastCalledWith("browser_vault_import_cookies", {
      source: "chrome",
      profileId: "Default",
      scope: "site",
      host: "github.com",
    });

    await importBrowserVaultCookies("safari", "safari", { kind: "profile" });
    expect(invoke).toHaveBeenLastCalledWith("browser_vault_import_cookies", {
      source: "safari",
      profileId: "safari",
      scope: "profile",
      host: null,
    });
  });
});

describe("browser vault save offer", () => {
  it("accepts and dismisses the pending capture with no password argument", async () => {
    await acceptBrowserVaultCapture();
    expect(invoke).toHaveBeenLastCalledWith("browser_vault_accept_capture");

    await dismissBrowserVaultCapture();
    expect(invoke).toHaveBeenLastCalledWith("browser_vault_dismiss_capture");
  });

  it("subscribes to the offer event and forwards only pane, origin, username", async () => {
    const handler = vi.fn();
    const stop = onBrowserVaultOffer(handler);
    await vi.waitFor(() => expect(listen).toHaveBeenCalled());
    expect(listen).toHaveBeenCalledWith(
      "vibegrid://browser-vault-offer",
      expect.any(Function),
    );
    const callback = vi.mocked(listen).mock.calls[0][1] as (event: {
      payload: { pane: string; origin: string; username: string };
    }) => void;
    callback({
      payload: {
        pane: "tab-1",
        origin: "https://example.com",
        username: "ada",
      },
    });
    expect(handler).toHaveBeenCalledWith({
      pane: "tab-1",
      origin: "https://example.com",
      username: "ada",
    });
    stop();
  });
});
