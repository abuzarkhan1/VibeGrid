import { useEffect, useRef } from "react";
import {
  keepAwakeHolds,
  type KeepAwakeMode,
} from "../../features/settings/model/keepAwake";
import { setKeepAwake } from "../../platform/tauri/keepAwake";

export function useKeepAwake(mode: KeepAwakeMode, busy: boolean) {
  const active = keepAwakeHolds(mode, busy);
  const applied = useRef<boolean | null>(null);
  useEffect(() => {
    if (applied.current === active) return;
    applied.current = active;
    void setKeepAwake(active).catch(() => {
      applied.current = null;
    });
  }, [active]);
  useEffect(
    () => () => {
      if (!applied.current) return;
      applied.current = null;
      void setKeepAwake(false).catch(() => undefined);
    },
    [],
  );
}
