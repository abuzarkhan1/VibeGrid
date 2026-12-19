import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  PROVIDER_ACCOUNT_PROVIDERS,
  providerAccounts,
  subscribeProviderAccounts,
  type ProviderAccount,
} from "./providerAccounts";

export type SyncedShim = { accountId: string; command: string };

const CHANGE_EVENT = "vibegrid-provider-shims-changed";

let synced: SyncedShim[] = [];

export function syncedCommand(accountId: string): string | undefined {
  return synced.find((shim) => shim.accountId === accountId)?.command;
}

export async function syncProviderShims(
  extra: readonly ProviderAccount[] = [],
): Promise<void> {
  if (!isTauri()) return;
  const accounts = [
    ...PROVIDER_ACCOUNT_PROVIDERS.flatMap(providerAccounts),
    ...extra,
  ]
    .filter((account) => !account.isDefault)
    .map((account) => ({
      provider: account.provider,
      id: account.id,
      label: account.label,
      alias: account.cliAlias ?? null,
    }));
  try {
    synced = await invoke<SyncedShim[]>("provider_shims_sync", { accounts });
    window.dispatchEvent(new Event(CHANGE_EVENT));
  } catch {
  }
}

export function startProviderShimSync(): () => void {
  if (!isTauri()) return () => {};
  void syncProviderShims();
  return subscribeProviderAccounts(() => void syncProviderShims());
}

export function subscribeProviderShims(listener: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, listener);
  return () => window.removeEventListener(CHANGE_EVENT, listener);
}

export function __resetProviderShimsForTests(): void {
  synced = [];
}
