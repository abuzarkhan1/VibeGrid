// FILE: hostSettings.ts
// Purpose: Read and write the settings a connected computer owns. VibeGrid's own
//          settings belong to this app; a host keeps a small key/value document
//          that only it can change, and each computer answers for its own.
// Layer: Connections model (pure request helpers + one hook)
// Exports: hostSettings, setHostSetting, useHostSettings

import { useCallback, useEffect, useState } from "react";
import { remoteRequest } from "./connections";
import { forgetRemoteAnnouncementSettings } from "./remoteAnnouncements";

export type HostSettings = Record<string, string>;

type Reply = { settings?: HostSettings };

/** The host's settings document, read fresh each time it is needed. */
export async function hostSettings(machineId: string): Promise<HostSettings> {
  const reply = await remoteRequest<Reply>(machineId, "settings.get", {});
  return reply?.settings ?? {};
}

/**
 * Replace some keys on that computer. `null` removes a key so the host falls back
 * to its own default; a host that refuses (an older host, a bad key) throws.
 */
export async function setHostSetting(
  machineId: string,
  values: Record<string, string | null>,
): Promise<HostSettings> {
  const reply = await remoteRequest<Reply>(machineId, "settings.set", { values });
  return reply?.settings ?? {};
}

/**
 * The chosen computer's settings. Nothing is fetched until a machine is chosen,
 * and a failure is reported rather than shown as an empty document.
 */
export function useHostSettings(machineId: string | null): {
  settings: HostSettings;
  error: string | null;
  loading: boolean;
  reload: () => void;
  save: (values: Record<string, string | null>) => Promise<void>;
} {
  const [settings, setSettings] = useState<HostSettings>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!machineId) {
      setSettings({});
      setError(null);
      return;
    }
    let live = true;
    setLoading(true);
    hostSettings(machineId)
      .then((value) => {
        if (!live) return;
        setSettings(value);
        setError(null);
      })
      .catch((reason: unknown) => {
        if (!live) return;
        setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [machineId, version]);

  const reload = useCallback(() => setVersion((current) => current + 1), []);

  const save = useCallback(
    async (values: Record<string, string | null>) => {
      if (!machineId) return;
      try {
        setSettings(await setHostSetting(machineId, values));
        // The announcement policy caches this document; a save makes it stale.
        forgetRemoteAnnouncementSettings(machineId);
        setError(null);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason));
        throw reason;
      }
    },
    [machineId],
  );

  return { settings, error, loading, reload, save };
}
