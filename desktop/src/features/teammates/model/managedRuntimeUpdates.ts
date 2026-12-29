import { invoke } from "@tauri-apps/api/core";
import type { ProviderRuntimeStatus } from "./providerRuntime";
const pref = "vibegrid:crew-auto-cli:";
export function managedProviders(): string[] {
  try {
    return Object.keys(localStorage)
      .filter((k) => k.startsWith(pref) && localStorage.getItem(k) === "1")
      .map((k) => k.slice(pref.length));
  } catch {
    return [];
  }
}
export function setManagedProvider(id: string, enabled: boolean) {
  if (enabled) localStorage.setItem(pref + id, "1");
  else localStorage.removeItem(pref + id);
}
export function shouldInstall(rt: ProviderRuntimeStatus) {
  return (
    rt.installMode === "binary" &&
    !!rt.latestVersion &&
    !rt.error &&
    (!rt.installed || (!!rt.managedPath && rt.updateAvailable === true))
  );
}
export async function maintainManagedProviders() {
  if (!managedProviders().length) return;
  const rows = await invoke<ProviderRuntimeStatus[]>(
    "provider_runtime_check_updates",
  );
  for (const row of rows) {
    const providerId = row.providerId;
    if (!managedProviders().includes(providerId) || !shouldInstall(row))
      continue;
    try {
      await invoke("provider_runtime_install", { providerId });
      localStorage.removeItem(pref + "failed:" + providerId);
    } catch {
      localStorage.setItem(pref + "failed:" + providerId, "failed");
    }
  }
}
export function lastUpdateFailed(id: string) {
  try {
    return localStorage.getItem(pref + "failed:" + id) === "failed";
  } catch {
    return false;
  }
}
