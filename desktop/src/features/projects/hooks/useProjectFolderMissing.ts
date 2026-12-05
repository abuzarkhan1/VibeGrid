import { useEffect, useState } from "react";
import { resolveProjectLocation } from "../../../platform/tauri/fs";
import { isLocalProject } from "../model/recents";

/**
 * True when a project's folder is no longer on this computer. Rechecked when
 * the row remounts (a relocation changes its key) and when the window
 * regains focus, so restoring the folder clears the mark without a reload.
 */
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
          // The host could not answer; never claim the folder is missing.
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
