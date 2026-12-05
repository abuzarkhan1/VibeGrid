// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HARNESSES } from "../../sessions/model/session";
import {
  loadFleetAutonomous,
  loadFleetLastLaunch,
  saveFleetAutonomous,
  saveFleetLastLaunch,
  subscribeFleetAutonomy,
  subscribeFleetLastLaunch,
  useFleetLastLaunch,
} from "./fleetPrefs";

const AUTONOMY_KEY = "vibegrid.fleetAutonomy";
const LAST_LAUNCH_KEY = "vibegrid.fleetLastLaunch";

afterEach(() => {
  window.localStorage.clear();
});

describe("fleetAutonomous", () => {
  it("defaults to off for every harness", () => {
    for (const harnessId of HARNESSES) {
      expect(loadFleetAutonomous(harnessId)).toBe(false);
    }
  });

  it("round-trips per harness without touching the others", () => {
    saveFleetAutonomous("claude", true);
    saveFleetAutonomous("codex", true);
    saveFleetAutonomous("claude", false);
    expect(loadFleetAutonomous("claude")).toBe(false);
    expect(loadFleetAutonomous("codex")).toBe(true);
    expect(loadFleetAutonomous("cursor")).toBe(false);
  });

  it("falls back to defaults on corrupt or unknown storage", () => {
    window.localStorage.setItem(AUTONOMY_KEY, "{not json");
    expect(loadFleetAutonomous("claude")).toBe(false);
    window.localStorage.setItem(
      AUTONOMY_KEY,
      JSON.stringify({ claude: true, notAHarness: true, codex: "yes" }),
    );
    expect(loadFleetAutonomous("claude")).toBe(true);
    expect(loadFleetAutonomous("codex")).toBe(false);
  });

  it("notifies subscribers on save and on other windows' writes", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeFleetAutonomy(listener);
    saveFleetAutonomous("grok", true);
    expect(listener).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new StorageEvent("storage", { key: AUTONOMY_KEY }));
    expect(listener).toHaveBeenCalledTimes(2);
    window.dispatchEvent(
      new StorageEvent("storage", { key: "vibegrid.unrelated" }),
    );
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    saveFleetAutonomous("grok", false);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe("fleetLastLaunch", () => {
  const prefs = { harnessId: "claude", paneCount: 4, autonomous: true };

  it("is null until the first launch is remembered", () => {
    expect(loadFleetLastLaunch()).toBeNull();
  });

  it("round-trips the remembered launch", () => {
    saveFleetLastLaunch(prefs);
    expect(loadFleetLastLaunch()).toEqual(prefs);
  });

  it("rejects out-of-range or malformed payloads instead of throwing", () => {
    for (const bad of [
      JSON.stringify({ ...prefs, paneCount: 0 }),
      JSON.stringify({ ...prefs, paneCount: 17 }),
      JSON.stringify({ ...prefs, paneCount: 2.5 }),
      JSON.stringify({ ...prefs, harnessId: "notAHarness" }),
      JSON.stringify({ ...prefs, autonomous: "yes" }),
      "{not json",
    ]) {
      window.localStorage.setItem(LAST_LAUNCH_KEY, bad);
      expect(loadFleetLastLaunch()).toBeNull();
    }
  });

  it("notifies subscribers on save", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeFleetLastLaunch(listener);
    saveFleetLastLaunch(prefs);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    saveFleetLastLaunch(prefs);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  // useSyncExternalStore compares snapshots by identity: a fresh object from
  // JSON.parse on every call makes React re-render until it throws
  // "Maximum update depth exceeded", which unmounted the whole Workspace.
  it("returns an identity-stable snapshot while storage is unchanged", () => {
    saveFleetLastLaunch(prefs);
    expect(loadFleetLastLaunch()).toBe(loadFleetLastLaunch());
  });

  it("re-parses after a save so a changed launch lands", () => {
    saveFleetLastLaunch(prefs);
    const first = loadFleetLastLaunch();
    saveFleetLastLaunch({ ...prefs, paneCount: 2 });
    const second = loadFleetLastLaunch();
    expect(second).not.toBe(first);
    expect(second?.paneCount).toBe(2);
  });

  it("renders through useFleetLastLaunch without an update loop", () => {
    saveFleetLastLaunch(prefs);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    function Probe() {
      const last = useFleetLastLaunch();
      return createElement("span", null, last?.harnessId ?? "none");
    }
    try {
      act(() => root.render(createElement(Probe)));
      expect(host.textContent).toBe("claude");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});
