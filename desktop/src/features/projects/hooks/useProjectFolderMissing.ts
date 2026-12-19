import { useEffect, useState } from "react";
import { resolveProjectLocation } from "../../../platform/tauri/fs";
import { isLocalProject } from "../model/recents";

export function useProjectFolderMissing(
  path: string,
  enabled = true,
): boolean {
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (!enabled || !isLocalProject(path)) {
      setMissing(false);
      return;
    }
    let cancelled = false;
    const check = () => {
      void resolveProjectLocation(path)
        .then((location) => {
          if (!cancelled) setMissing(!location);
        })
        .catch(() => {
        });
    };
    check();
    window.addEventListener("focus", check);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", check);
    };
  }, [enabled, path]);
  return missing;
}
