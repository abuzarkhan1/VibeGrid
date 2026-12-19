import { useSyncExternalStore } from "react";
import { HARNESSES, type HarnessId } from "../../sessions/model/session";
import { MAX_FLEET_PANES } from "./fleetTypes";

const AUTONOMY_KEY = "vibegrid.fleetAutonomy";
export const FLEET_AUTONOMY_CHANGE_EVENT = "vibegrid:fleetautonomychange";

const LAST_LAUNCH_KEY = "vibegrid.fleetLastLaunch";
export const FLEET_LAST_LAUNCH_CHANGE_EVENT = "vibegrid:fleetlastlaunchchange";

type AutonomyMap = Partial<Record<HarnessId, boolean>>;

function loadAutonomyMap(): AutonomyMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(AUTONOMY_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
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
  }
  window.dispatchEvent(new CustomEvent(FLEET_AUTONOMY_CHANGE_EVENT));
}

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

export function useFleetAutonomous(harnessId: HarnessId | null): boolean {
  return useSyncExternalStore(
    subscribeFleetAutonomy,
    () => (harnessId ? loadFleetAutonomous(harnessId) : false),
    () => false,
  );
}

export type FleetLaunchPrefs = {
  harnessId: HarnessId;
  paneCount: number;
  autonomous: boolean;
};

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

// EXTERNAL(React): React's useSyncExternalStore compares snapshots by reference identity, so
// returning a newly parsed object on every call triggers an infinite re-render loop ("Maximum
// update depth exceeded").
let lastLaunchRaw: string | null | undefined;
let lastLaunchValue: FleetLaunchPrefs | null = null;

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
  }
  return lastLaunchValue;
}

export function saveFleetLastLaunch(prefs: FleetLaunchPrefs): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LAST_LAUNCH_KEY, JSON.stringify(prefs));
  } catch {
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
