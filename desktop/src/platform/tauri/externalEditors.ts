// FILE: externalEditors.ts
// Purpose: One shared catalogue of installed external editors, so every menu
//          that offers "Open in editor" reads the same discovery result.
// Layer: Platform (Tauri)

import { useEffect, useSyncExternalStore } from "react";
import { listExternalEditors, type ExternalEditor } from "./fs";

let catalog: ExternalEditor[] | null = null;
let pending: Promise<ExternalEditor[]> | null = null;
const listeners = new Set<() => void>();

function publish(next: ExternalEditor[]): ExternalEditor[] {
  catalog = next;
  for (const listener of listeners) listener();
  return next;
}

export function subscribeExternalEditors(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Null until discovery settles; `[]` when nothing is installed or it failed. */
export function getExternalEditors(): ExternalEditor[] | null {
  return catalog;
}

export function loadExternalEditors(): Promise<ExternalEditor[]> {
  if (catalog !== null) return Promise.resolve(catalog);
  if (pending) return pending;
  pending = listExternalEditors()
    .then((installed) => publish(Array.isArray(installed) ? installed : []))
    .catch(() => publish([]))
    .finally(() => {
      pending = null;
    });
  return pending;
}

export function useExternalEditors(): ExternalEditor[] | null {
  const editors = useSyncExternalStore(
    subscribeExternalEditors,
    getExternalEditors,
    getExternalEditors,
  );
  useEffect(() => {
    void loadExternalEditors();
  }, []);
  return editors;
}
