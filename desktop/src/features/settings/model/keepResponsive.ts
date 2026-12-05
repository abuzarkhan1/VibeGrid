import { readFlag, writeFlag } from "./storageFlags";

const KEEP_RESPONSIVE_KEY = "vibegrid.keepResponsive";

/** Provider processes launch below the interactive app unless turned off. */
export const KEEP_RESPONSIVE_DEFAULT = true;

export function loadKeepResponsive(): boolean {
  return readFlag(KEEP_RESPONSIVE_KEY) ?? KEEP_RESPONSIVE_DEFAULT;
}

export function saveKeepResponsive(value: boolean) {
  writeFlag(KEEP_RESPONSIVE_KEY, value);
}
