export type AppIcon = "midnight" | "frost" | "mono";

const APP_ICON_KEY = "vibegrid.appIcon";

export const APP_ICON_DEFAULT: AppIcon = "midnight";

export const APP_ICONS: { id: AppIcon; label: string; src: string }[] = [
  { id: "midnight", label: "Midnight", src: "/app-icons/midnight.png" },
  { id: "frost", label: "Frost", src: "/app-icons/frost.png" },
  { id: "mono", label: "Monochrome", src: "/app-icons/mono.png" },
];

export function isAppIcon(value: unknown): value is AppIcon {
  return APP_ICONS.some((icon) => icon.id === value);
}

export function loadAppIcon(): AppIcon {
  try {
    const value = localStorage.getItem(APP_ICON_KEY);
    return isAppIcon(value) ? value : APP_ICON_DEFAULT;
  } catch {
    return APP_ICON_DEFAULT;
  }
}

export function saveAppIcon(icon: AppIcon) {
  try {
    localStorage.setItem(APP_ICON_KEY, icon);
  } catch {
    // private mode / quota
  }
}
