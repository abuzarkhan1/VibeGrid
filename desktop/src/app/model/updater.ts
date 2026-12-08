import { trackFeatureAction } from "../../features/telemetry/telemetry";
import { BundleType, getBundleType, getVersion } from "@tauri-apps/api/app";
import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { announceUpdateAvailable } from "../../features/settings/model/sounds";
import { recordDiagnostic } from "../../platform/tauri/diagnostics";
import { rememberInstalledUpdate } from "./updateNotice";

export type UpdaterPhase =
  | "idle"
  | "checking"
  | "current"
  | "available"
  | "downloading"
  | "installing"
  | "restarting"
  | "error";

export type UpdaterSnapshot = {
  phase: UpdaterPhase;
  currentVersion: string;
  availableVersion?: string;
  progress?: number;
  downloadedBytes?: number;
  notes?: string;
  unavailable?: string;
  restartRequired?: boolean;
  error?: string;
  /** Set on Linux .deb/.rpm installs, which update through apt/dnf. */
  packageManaged?: PackageManagedInstall;
};

let pendingUpdate: Update | null = null;

export const RELEASES_URL = "https://github.com/abuzarkhan1/VibeGrid/releases";

/**
 * Linux `.deb` and `.rpm` installs belong to apt/dnf. The release feed only
 * publishes an AppImage target, so the plugin reports no matching platform
 * for them; surface that as "update through your package manager" instead of
 * a raw error, and never self-install.
 */
export type PackageManagedInstall = "deb" | "rpm";

export async function packageManagedInstall(): Promise<PackageManagedInstall | null> {
  let type: string | null;
  try {
    type = await getBundleType();
  } catch {
    return null;
  }
  if (type === BundleType.Deb) return "deb";
  if (type === BundleType.Rpm) return "rpm";
  return null;
}

export function packageManagerHint(kind: PackageManagedInstall): string {
  return kind === "deb"
    ? `Download one .deb from ${RELEASES_URL} and run: sudo apt install ./VibeGrid_X.Y.Z_amd64.deb\nReplace the file name with the one you downloaded.`
    : `Download one .rpm from ${RELEASES_URL} and run: sudo dnf install ./VibeGrid-X.Y.Z-1.x86_64.rpm\nReplace the file name with the one you downloaded.`;
}

function isTargetMissingError(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  // tauri-plugin-updater Error::TargetsNotFound / Error::TargetNotFound.
  return /none of the fallback platforms|the platform `[^`]*` was not found/i.test(text);
}

function isUpdaterNotConfiguredError(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return /updater does not have any endpoints set/i.test(text);
}

export async function readAppVersion(): Promise<string> {
  try {
    return await getVersion();
  } catch {
    return "0.0.0";
  }
}

type UpdaterState = { snapshot: UpdaterSnapshot; dialogOpen: boolean };
const initialState: UpdaterState = {
  snapshot: { phase: "idle", currentVersion: "…" },
  dialogOpen: false,
};
let state = initialState;
const listeners = new Set<() => void>();
let checking: Promise<UpdaterSnapshot> | undefined;
let installing: Promise<UpdaterSnapshot> | undefined;

function change(next: Partial<UpdaterState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function publish(snapshot: UpdaterSnapshot) {
  change({ snapshot });
  return snapshot;
}

export function subscribeToUpdater(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getUpdaterSnapshot() {
  return state.snapshot;
}

export function useUpdater() {
  return useSyncExternalStore(subscribeToUpdater, () => state, () => initialState);
}

export function showUpdateDialog() {
  change({ dialogOpen: true });
}

export function dismissUpdateDialog() {
  change({ dialogOpen: false });
}

export function updateIsBusy(snapshot: UpdaterSnapshot) {
  return snapshot.phase === "checking" || snapshot.phase === "downloading" ||
    snapshot.phase === "installing" || snapshot.phase === "restarting";
}

type NativeProgress = {
  revision: number;
  phase: "downloading" | "installing" | "ready" | "restarting" | "failed";
  currentVersion: string;
  version: string;
  downloadedBytes?: number | null;
  progress?: number | null;
  error?: string | null;
};

let nativeRevision = 0;
let watching: Promise<void> | undefined;

function applyNativeProgress(progress: NativeProgress | null) {
  if (!progress || progress.revision <= nativeRevision) return;
  nativeRevision = progress.revision;
  const { currentVersion, version: availableVersion } = progress;
  const base = { currentVersion, availableVersion };
  if (progress.phase === "ready") {
    publish({ ...base, phase: "available", restartRequired: true });
  } else if (progress.phase === "failed") {
    publish({ ...base, phase: "error", error: progress.error ?? undefined });
  } else {
    publish({
      ...base,
      phase: progress.phase,
      downloadedBytes: progress.downloadedBytes ?? undefined,
      progress: progress.progress ?? undefined,
    });
  }
}

async function refreshNativeProgress() {
  applyNativeProgress(await invoke<NativeProgress | null>("app_update_status"));
}

function watchNativeUpdates() {
  watching ??= listen<NativeProgress>("vibegrid:update-progress", ({ payload }) => {
    applyNativeProgress(payload);
  }).then(() => refreshNativeProgress().catch(() => undefined)).catch(() => {
    watching = undefined;
  });
  return watching;
}

let initialized = false;
export function initializeUpdater() {
  if (initialized) return;
  initialized = true;
  void watchNativeUpdates().then(() => {
    if (nativeRevision === 0) return runUpdateFlow(false);
  });
}

export async function probeForUpdate(): Promise<Update | null> {
  await runUpdateFlow(false);
  return pendingUpdate;
}

export function runUpdateFlow(manual: boolean): Promise<UpdaterSnapshot> {
  if (manual) showUpdateDialog();
  if (installing) return installing;
  if (checking) return checking;
  if (state.snapshot.restartRequired || updateIsBusy(state.snapshot)) return Promise.resolve(state.snapshot);

  checking = Promise.resolve().then(checkForUpdate).finally(() => { checking = undefined; });
  return checking;
}

async function checkForUpdate(): Promise<UpdaterSnapshot> {
  const revision = nativeRevision;
  const previousVersion = pendingUpdate?.version;
  pendingUpdate = null;
  publish({ phase: "checking", currentVersion: state.snapshot.currentVersion });
  trackFeatureAction("updates", "update_check_started");
  const currentVersion = await readAppVersion();

  const managed = await packageManagedInstall();
  if (nativeRevision !== revision) return state.snapshot;
  if (managed) {
    trackFeatureAction("updates", "update_check_unsupported");
    return publish({ phase: "idle", currentVersion, packageManaged: managed });
  }

  try {
    const update = await check();
    if (nativeRevision !== revision) {
      await update?.close?.().catch(() => undefined);
      return state.snapshot;
    }
    if (!update) {
      trackFeatureAction("updates", "update_current");
      return publish({ phase: "current", currentVersion });
    }
    pendingUpdate = update;
    trackFeatureAction("updates", "update_available");
    if (update.version !== previousVersion) announceUpdateAvailable(update.version);
    return publish({
      phase: "available",
      currentVersion,
      availableVersion: update.version,
      notes: update.body?.trim() || undefined,
    });
  } catch (err) {
    if (nativeRevision !== revision) return state.snapshot;
    if (isUpdaterNotConfiguredError(err) || isTargetMissingError(err)) {
      trackFeatureAction("updates", "update_check_unsupported");
      return publish({
        phase: "idle",
        currentVersion,
        unavailable: "In-app updates aren’t available for this installation.",
      });
    }

    const error = err instanceof Error ? err.message : String(err);
    recordDiagnostic("updater-check", error);
    trackFeatureAction("updates", "update_check_failed");
    return publish({ phase: "error", currentVersion, error });
  }
}

export function installPendingUpdate(): Promise<UpdaterSnapshot> {
  if (installing) return installing;
  if (checking) return checking;
  const snapshot = state.snapshot;
  if (updateIsBusy(snapshot) || !snapshot.availableVersion) return Promise.resolve(snapshot);

  installing = Promise.resolve().then(() => performInstall(snapshot)).finally(() => { installing = undefined; });
  return installing;
}

async function performInstall(snapshot: UpdaterSnapshot): Promise<UpdaterSnapshot> {
  const { currentVersion, availableVersion } = snapshot;
  let installed = snapshot.restartRequired ?? false;
  try {
    await watchNativeUpdates();
    if (!installed) {
      trackFeatureAction("updates", "update_install_started");
      const ownsInstall = await invoke<boolean>("app_update_install", { version: availableVersion });
      if (!ownsInstall) {
        await refreshNativeProgress();
        return state.snapshot;
      }
      installed = true;
      pendingUpdate = null;
      trackFeatureAction("updates", "update_install_completed");
    }
    if (availableVersion) rememberInstalledUpdate(availableVersion);
    publish({ phase: "restarting", currentVersion, availableVersion });
    await invoke("app_update_restart");
    return state.snapshot;
  } catch (err) {
    trackFeatureAction("updates", installed ? "update_relaunch_failed" : "update_install_failed");
    const error = err instanceof Error ? err.message : String(err);
    recordDiagnostic("updater-install", error);
    const failed = publish({
      phase: "error",
      currentVersion,
      availableVersion,
      error,
      restartRequired: installed,
    });
    showUpdateDialog();
    return failed;
  }
}
