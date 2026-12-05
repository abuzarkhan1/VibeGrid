import { useSyncExternalStore } from "react";
import { HARNESSES, type HarnessId } from "../../sessions/model/session";
import { MAX_FLEET_PANES } from "./fleetTypes";

/**
 * Fleet launcher preferences, persisted with the same convention as the
 * settings stores: one localStorage key holding JSON, save dispatches a
 * CustomEvent, and other windows follow through the `storage` event. Corrupt
 * or out-of-range values fall back to defaults instead of throwing — a bad
 * pref must never block a launch.
 */

const AUTONOMY_KEY = "vibegrid.fleetAutonomy";
/** Fired on `window` whenever any harness's autonomous mode flips. */
export const FLEET_AUTONOMY_CHANGE_EVENT = "vibegrid:fleetautonomychange";

const LAST_LAUNCH_KEY = "vibegrid.fleetLastLaunch";
/** Fired on `window` whenever the remembered last launch changes. */
export const FLEET_LAST_LAUNCH_CHANGE_EVENT = "vibegrid:fleetlastlaunchchange";

type AutonomyMap = Partial<Record<HarnessId, boolean>>;

function loadAutonomyMap(): AutonomyMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(AUTONOMY_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    // Only known harness ids with real booleans survive the read.
    const map: AutonomyMap = {};
    for (const harnessId of HARNESSES) {
      const value = (parsed as Record<string, unknown>)[harnessId];
      if (typeof value === "boolean") map[harnessId] = value;
    }
    return map;
  } catch {
    return {};
  }
}

function writeAutonomyMap(map: AutonomyMap): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(AUTONOMY_KEY, JSON.stringify(map));
  } catch {
    // Private mode: the flip still applies to this window's session.
  }
  window.dispatchEvent(new CustomEvent(FLEET_AUTONOMY_CHANGE_EVENT));
}

/** Autonomous mode for one harness; sticky across launches, default off. */
export function loadFleetAutonomous(harnessId: HarnessId): boolean {
  return loadAutonomyMap()[harnessId] ?? false;
}

export function saveFleetAutonomous(
  harnessId: HarnessId,
  autonomous: boolean,
): void {
  writeAutonomyMap({ ...loadAutonomyMap(), [harnessId]: autonomous });
}

function subscribeFleetPrefs(
  event: string,
  key: string,
  onStoreChange: () => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  // Other windows write the same localStorage; `storage` reports their saves.
  const onStorage = (storage: StorageEvent) => {
    if (storage.key !== key && storage.key !== null) return;
    onStoreChange();
  };
  window.addEventListener(event, onStoreChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(event, onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function subscribeFleetAutonomy(onStoreChange: () => void): () => void {
  return subscribeFleetPrefs(
    FLEET_AUTONOMY_CHANGE_EVENT,
    AUTONOMY_KEY,
    onStoreChange,
  );
}

/** Per-harness toggle state for the Agents page. */
export function useFleetAutonomous(harnessId: HarnessId): boolean {
  return useSyncExternalStore(
    subscribeFleetAutonomy,
    () => loadFleetAutonomous(harnessId),
    () => false,
  );
}

export type FleetLaunchPrefs = {
  harnessId: HarnessId;
  paneCount: number;
  autonomous: boolean;
};

/** Parse without trusting the payload: unknown harness or bad count -> null. */
function parseFleetLaunchPrefs(parsed: unknown): FleetLaunchPrefs | null {
  if (!parsed || typeof parsed !== "object") return null;
  const entry = parsed as Record<string, unknown>;
  if (typeof entry.harnessId !== "string") return null;
  if (!HARNESSES.includes(entry.harnessId as HarnessId)) return null;
  if (
    typeof entry.paneCount !== "number" ||
    !Number.isInteger(entry.paneCount) ||
    entry.paneCount < 1 ||
    entry.paneCount > MAX_FLEET_PANES
  ) {
    return null;
  }
  if (typeof entry.autonomous !== "boolean") return null;
  return {
    harnessId: entry.harnessId as HarnessId,
    paneCount: entry.paneCount,
    autonomous: entry.autonomous,
  };
}

/**
 * `useSyncExternalStore` compares snapshots by identity, so the parse result
 * must stay cached: returning a fresh object on every call re-rendered the
 * Workspace until React threw "Maximum update depth exceeded".
 */
let lastLaunchRaw: string | null | undefined;
let lastLaunchValue: FleetLaunchPrefs | null = null;

/** The last fleet the user launched, for the dock's "Relaunch Last Fleet". */
export function loadFleetLastLaunch(): FleetLaunchPrefs | null {
  if (typeof window === "undefined") return null;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(LAST_LAUNCH_KEY);
  } catch {
    return null;
  }
  if (raw === lastLaunchRaw) return lastLaunchValue;
  lastLaunchRaw = raw;
  lastLaunchValue = null;
  if (!raw) return lastLaunchValue;
  try {
    lastLaunchValue = parseFleetLaunchPrefs(JSON.parse(raw));
  } catch {
    // Corrupt payload: keep the cached null until storage changes.
  }
  return lastLaunchValue;
}

export function saveFleetLastLaunch(prefs: FleetLaunchPrefs): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LAST_LAUNCH_KEY, JSON.stringify(prefs));
  } catch {
    // Private mode: relaunch still works until this window closes.
  }
  window.dispatchEvent(new CustomEvent(FLEET_LAST_LAUNCH_CHANGE_EVENT));
}

export function subscribeFleetLastLaunch(
  onStoreChange: () => void,
): () => void {
  return subscribeFleetPrefs(
    FLEET_LAST_LAUNCH_CHANGE_EVENT,
    LAST_LAUNCH_KEY,
    onStoreChange,
  );
}

export function useFleetLastLaunch(): FleetLaunchPrefs | null {
  return useSyncExternalStore(
    subscribeFleetLastLaunch,
    loadFleetLastLaunch,
    () => null,
  );
}
