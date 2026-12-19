import { useCallback, useEffect, useState } from "react";
import { remoteRequest } from "./connections";
import { forgetRemoteAnnouncementSettings } from "./remoteAnnouncements";

export type HostSettings = Record<string, string>;

type Reply = { settings?: HostSettings };

export async function hostSettings(machineId: string): Promise<HostSettings> {
  const reply = await remoteRequest<Reply>(machineId, "settings.get", {});
  return reply?.settings ?? {};
}

export async function setHostSetting(
  machineId: string,
  values: Record<string, string | null>,
): Promise<HostSettings> {
  const reply = await remoteRequest<Reply>(machineId, "settings.set", { values });
  return reply?.settings ?? {};
}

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
