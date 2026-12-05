import { useSyncExternalStore } from "react";

export const COMPARE_REFS_KEY = "vibegrid:compareRefs:v1";
const COMPARE_REFS_CHANGE_EVENT = "vibegrid:comparerefschange";
const MAX_COMPARE_REF_LENGTH = 256;

/** Trims a typed reference and refuses anything git would read as a flag. */
export function normalizeCompareRef(
  value: string | null | undefined,
): string | null {
  const ref = value?.trim() ?? "";
  if (!ref || ref.length > MAX_COMPARE_REF_LENGTH) return null;
  if (ref.startsWith("-") || /\s/.test(ref)) return null;
  return ref;
}

function readAll(): Record<string, string> {
  if (typeof localStorage === "undefined") return {};
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(COMPARE_REFS_KEY) ?? "{}",
    );
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const saved: Record<string, string> = {};
    for (const [cwd, value] of Object.entries(parsed)) {
      const ref = typeof value === "string" ? normalizeCompareRef(value) : null;
      if (ref) saved[cwd] = ref;
    }
    return saved;
  } catch {
    return {};
  }
}

export function loadCompareRef(cwd: string): string | null {
  return readAll()[cwd] ?? null;
}

/** `null` puts the project back on the working tree. */
export function setCompareRef(cwd: string, reference: string | null) {
  const ref = normalizeCompareRef(reference);
  const saved = readAll();
  if (ref) {
    saved[cwd] = ref;
  } else {
    delete saved[cwd];
  }
  try {
    localStorage.setItem(COMPARE_REFS_KEY, JSON.stringify(saved));
  } catch {
    // The window still updates; the choice just won't survive a reload.
  }
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(COMPARE_REFS_CHANGE_EVENT));
}

export function subscribeCompareRefs(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  // Other windows write the same localStorage; `storage` reports their saves.
  const onStorage = (storage: StorageEvent) => {
    if (storage.key !== COMPARE_REFS_KEY && storage.key !== null) return;
    onStoreChange();
  };
  window.addEventListener(COMPARE_REFS_CHANGE_EVENT, onStoreChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(COMPARE_REFS_CHANGE_EVENT, onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function useCompareRef(cwd: string): string | null {
  return useSyncExternalStore(
    subscribeCompareRefs,
    () => loadCompareRef(cwd),
    () => null,
  );
}
