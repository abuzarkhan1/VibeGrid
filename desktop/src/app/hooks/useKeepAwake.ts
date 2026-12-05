import { useEffect, useRef } from "react";
import {
  keepAwakeHolds,
  type KeepAwakeMode,
} from "../../features/settings/model/keepAwake";
import { setKeepAwake } from "../../platform/tauri/keepAwake";

/** Mirrors the chosen keep-awake mode into the host as running work changes. */
export function useKeepAwake(mode: KeepAwakeMode, busy: boolean) {
  const active = keepAwakeHolds(mode, busy);
  const applied = useRef<boolean | null>(null);
  useEffect(() => {
    if (applied.current === active) return;
    applied.current = active;
    void setKeepAwake(active).catch(() => {
      // A refused assertion is retried the next time the mode or work changes.
      applied.current = null;
    });
  }, [active]);
  // Mount-scoped: without this, quitting the window while the machine is held
  // leaves the assertion behind until the host process exits.
  useEffect(
    () => () => {
      if (!applied.current) return;
      applied.current = null;
      void setKeepAwake(false).catch(() => undefined);
    },
    [],
  );
}
