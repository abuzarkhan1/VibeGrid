import type { Vault } from "../app/ports"
import { parsePalette } from "../ui/tokens"
import type { StoredTheme, ThemeChoice } from "../ui/themes/presets"
import { TEXT_SCALES } from "../ui/typography"
import { Stored } from "./stored"

export type LockTimeout = 0 | 30 | 60 | 300
export type Preferences = {
  design: 2
  theme: ThemeChoice
  themes: StoredTheme[]
  desktopTheme: StoredTheme | null
  textScale: number
  wrapCode: boolean
  highContrast: boolean
  reducedMotion: boolean
  haptics: boolean
  density: "comfortable" | "compact"
  lock: boolean
  lockTimeout: LockTimeout
  protectScreen: boolean
  clearClipboard: boolean
  warnCodeCopy: boolean
  dataSaver: "auto" | "on" | "off"
  alerts: { enabled: boolean; pending: boolean; completed: boolean; failed: boolean; detailed: boolean }
  setupStep: "welcome" | "network" | "scan"
  seenVersion: string | null
  pinnedProjects: string[]
}

export const DEFAULTS: Preferences = {
  design: 2,
  theme: "signature",
  themes: [],
  desktopTheme: null,
  textScale: 1,
  wrapCode: true,
  highContrast: false,
  reducedMotion: false,
  haptics: true,
  density: "comfortable",
  lock: true,
  lockTimeout: 0,
  protectScreen: false,
  clearClipboard: true,
  warnCodeCopy: false,
  dataSaver: "auto",
  alerts: { enabled: false, pending: true, completed: true, failed: true, detailed: false },
  setupStep: "welcome",
  seenVersion: null,
  pinnedProjects: [],
}

const CHOICES = [
  "signature",
  "signature-light",
  "signature-dark",
  "system",
  "light",
  "dark",
  "amoled",
  "dynamic",
  "desktop",
]

function storedTheme(value: unknown): StoredTheme | null {
  const entry = value as StoredTheme | null
  const palette = parsePalette(entry?.palette)
  if (!entry || !palette || typeof entry.id !== "string" || typeof entry.name !== "string") return null
  return { id: entry.id, name: entry.name.slice(0, 40), dark: entry.dark === true, palette }
}

export function parsePreferences(value: unknown): Preferences {
  const source = (value ?? {}) as Partial<Record<keyof Preferences, unknown>>
  const flag = (key: keyof Preferences) =>
    typeof source[key] === "boolean" ? (source[key] as boolean) : (DEFAULTS[key] as boolean)
  const among = <Item>(key: keyof Preferences, items: readonly Item[]) =>
    items.includes(source[key] as Item) ? (source[key] as Item) : (DEFAULTS[key] as Item)
  const theme = source.design !== 2 && source.theme === "system" ? DEFAULTS.theme : source.theme
  const alerts = (source.alerts ?? {}) as Record<string, unknown>
  return {
    design: 2,
    theme:
      typeof theme === "string" && (CHOICES.includes(theme) || theme.startsWith("custom:"))
        ? (theme as ThemeChoice)
        : DEFAULTS.theme,
    themes: Array.isArray(source.themes)
      ? source.themes
          .map(storedTheme)
          .filter((entry): entry is StoredTheme => !!entry)
          .slice(0, 20)
      : [],
    desktopTheme: storedTheme(source.desktopTheme),
    textScale: among("textScale", TEXT_SCALES),
    wrapCode: flag("wrapCode"),
    highContrast: flag("highContrast"),
    reducedMotion: flag("reducedMotion"),
    haptics: flag("haptics"),
    density: among("density", ["comfortable", "compact"] as const),
    lock: flag("lock"),
    lockTimeout: among("lockTimeout", [0, 30, 60, 300] as const),
    protectScreen: flag("protectScreen"),
    clearClipboard: flag("clearClipboard"),
    warnCodeCopy: flag("warnCodeCopy"),
    dataSaver: among("dataSaver", ["auto", "on", "off"] as const),
    alerts: Object.fromEntries(
      Object.entries(DEFAULTS.alerts).map(([key, fallback]) => [
        key,
        typeof alerts[key] === "boolean" ? alerts[key] : fallback,
      ]),
    ) as Preferences["alerts"],
    setupStep: among("setupStep", ["welcome", "network", "scan"] as const),
    seenVersion: typeof source.seenVersion === "string" ? source.seenVersion : null,
    pinnedProjects: Array.isArray(source.pinnedProjects)
      ? source.pinnedProjects.filter((id): id is string => typeof id === "string").slice(0, 200)
      : [],
  }
}

export const preferences = (vault: Vault) => new Stored(vault, "preferences", DEFAULTS, parsePreferences)
