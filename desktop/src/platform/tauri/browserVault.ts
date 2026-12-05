import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export type VaultProtection = {
  configured: boolean;
  locked: boolean;
  osProtected: boolean;
};

export type VaultSettings = { offerSave: boolean; autosave: boolean };

export type VaultLogin = {
  id: string;
  origin: string;
  username: string;
  label: string | null;
  createdAt: number;
  updatedAt: number;
};

export type VaultSnapshot = {
  protection: VaultProtection;
  settings: VaultSettings;
  logins: VaultLogin[];
  ready: boolean;
};

export type VaultReveal = { password: string; expiresAt: number };

export type VaultFillReport = {
  filledUsername: boolean;
  filledPassword: boolean;
};

export function browserVaultStatus(): Promise<VaultSnapshot> {
  return invoke<VaultSnapshot>("browser_vault_status");
}

export function setupBrowserVaultMaster(password: string): Promise<VaultSnapshot> {
  return invoke<VaultSnapshot>("browser_vault_setup_master", { password });
}

export function changeBrowserVaultMaster(
  current: string,
  next: string,
): Promise<VaultSnapshot> {
  return invoke<VaultSnapshot>("browser_vault_change_master", {
    current,
    new: next,
  });
}

export function unlockBrowserVault(password: string): Promise<VaultSnapshot> {
  return invoke<VaultSnapshot>("browser_vault_unlock", { password });
}

export function lockBrowserVault(): Promise<VaultSnapshot> {
  return invoke<VaultSnapshot>("browser_vault_lock");
}

export function configureBrowserVault(
  settings: VaultSettings,
): Promise<VaultSnapshot> {
  return invoke<VaultSnapshot>("browser_vault_configure", { settings });
}

export function saveBrowserVaultLogin(login: {
  origin: string;
  username: string;
  password: string;
  label?: string;
}): Promise<VaultSnapshot> {
  return invoke<VaultSnapshot>("browser_vault_save_login", {
    origin: login.origin,
    username: login.username,
    password: login.password,
    label: login.label ?? null,
  });
}

export function removeBrowserVaultLogin(id: string): Promise<VaultSnapshot> {
  return invoke<VaultSnapshot>("browser_vault_remove_login", { id });
}

export function revealBrowserVaultLogin(
  id: string,
  masterPassword?: string,
): Promise<VaultReveal> {
  return invoke<VaultReveal>("browser_vault_reveal", {
    id,
    masterPassword: masterPassword ?? null,
  });
}

export function fillBrowserVaultLogin(
  paneId: string,
  id: string,
): Promise<VaultFillReport> {
  return invoke<VaultFillReport>("browser_vault_fill", { paneId, id });
}

/** The save prompt a captured sign-in raises: which pane, site and username.
 * The password never leaves the host — it is held there until accept/dismiss. */
export type VaultOffer = { pane: string; origin: string; username: string };

const OFFER_EVENT = "vibegrid://browser-vault-offer";

export function acceptBrowserVaultCapture(): Promise<VaultSnapshot> {
  return invoke<VaultSnapshot>("browser_vault_accept_capture");
}

export function dismissBrowserVaultCapture(): Promise<void> {
  return invoke<void>("browser_vault_dismiss_capture");
}

export function onBrowserVaultOffer(
  handler: (offer: VaultOffer) => void,
): () => void {
  let disposed = false;
  let unlisten: (() => void) | undefined;
  void listen<VaultOffer>(OFFER_EVENT, (event) => {
    handler(event.payload);
  })
    .then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    })
    .catch(() => {});
  return () => {
    disposed = true;
    unlisten?.();
  };
}

export type CookieSourceId = "chrome" | "edge" | "safari";

export type CookieProfile = { id: string; name: string };

export type CookieSourceEntry = {
  id: CookieSourceId;
  label: string;
  profiles: CookieProfile[];
};

export type CookieImportScope =
  | { kind: "site"; host: string }
  | { kind: "profile" };

export type CookieImportReport = {
  imported: number;
  skippedExpired: number;
  skippedUnreadable: number;
  skippedUnsupported: number;
  truncated: boolean;
};

export function browserVaultCookieSources(): Promise<CookieSourceEntry[]> {
  return invoke<CookieSourceEntry[]>("browser_vault_cookie_sources");
}

export function importBrowserVaultCookies(
  source: CookieSourceId,
  profileId: string,
  scope: CookieImportScope,
): Promise<CookieImportReport> {
  return invoke<CookieImportReport>("browser_vault_import_cookies", {
    source,
    profileId,
    scope: scope.kind,
    host: scope.kind === "site" ? scope.host : null,
  });
}
