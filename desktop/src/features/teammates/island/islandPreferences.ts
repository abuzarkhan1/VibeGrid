import { useEffect, useState } from "react";

export type IslandPreferences = {
  enabled: boolean;
  floating?: boolean;
  forceNotch?: boolean;
  showIdle?: boolean;
  source: "both" | "crew" | "chat";
  visibility: "background" | "all" | "attention";
  details: boolean;
  completions: boolean;
};

const key = "vibegrid:island";
const legacy = "vibegrid:crew-island-enabled";
const defaults: IslandPreferences = {
  enabled: false,
  source: "both",
  visibility: "all",
  details: true,
  completions: true,
};

export function loadIslandPreferences(): IslandPreferences {
  try {
    const raw = localStorage.getItem(key);
    if (!raw)
      return localStorage.getItem(legacy) === "1"
        ? { ...defaults, enabled: true }
        : defaults;
    const value = JSON.parse(raw);
    return {
      enabled: value.enabled === true,
      forceNotch: value.forceNotch === true && value.floating !== true,
      floating: value.floating === true,
      showIdle: value.showIdle === true,
      source: ["both", "chat", "crew"].includes(value.source)
        ? value.source
        : defaults.source,
      visibility: ["background", "all", "attention"].includes(value.visibility)
        ? value.visibility
        : "background",
      details: value.details === true,
      completions: value.completions !== false,
    };
  } catch {
    return defaults;
  }
}

export function saveIslandPreferences(change: Partial<IslandPreferences>) {
  const next = { ...loadIslandPreferences(), ...change };
  localStorage.setItem(key, JSON.stringify(next));
  localStorage.setItem(
    legacy,
    next.enabled && next.source !== "chat" ? "1" : "0",
  );
  window.dispatchEvent(new Event(key));
}

export function useIslandPreferences() {
  const [prefs, setPrefs] = useState(loadIslandPreferences);
  useEffect(() => {
    const refresh = (event: Event) => {
      if (
        event.type === "storage" &&
        (event as StorageEvent).key &&
        (event as StorageEvent).key !== key
      )
        return;
      setPrefs(loadIslandPreferences());
    };
    window.addEventListener(key, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(key, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);
  return prefs;
}
