import type { ThemePalette } from "../../api/generated/contract"
import { isHex, mix } from "../color"
import { ART, SIGNATURE_DARK, SIGNATURE_LIGHT } from "./signature"
import { AMOLED, corrected, DARK, LIGHT, type Palette, theme, type Theme } from "../tokens"

export type ThemeChoice =
  | "signature"
  | "signature-light"
  | "signature-dark"
  | "system"
  | "light"
  | "dark"
  | "amoled"
  | "dynamic"
  | "desktop"
  | `custom:${string}`

export const isSignature = (choice: ThemeChoice) => choice.startsWith("signature")

export type StoredTheme = { id: string; name: string; dark: boolean; palette: Palette }

export type SystemColors = { accent: string; accentLight: string; neutral: string; neutralLight: string }

export function fromDesktop(source: ThemePalette): StoredTheme | null {
  const colors = source.colors as Record<string, unknown>
  const pick = (name: string) => (isHex(colors[name]) ? (colors[name] as string).toUpperCase() : null)
  const [canvas, surface, raised, text] = [pick("bg"), pick("surface"), pick("raised"), pick("text")]
  if (!canvas || !surface || !raised || !text) return null
  const base = source.dark ? DARK : LIGHT
  const accent = pick("accent") ?? base.action
  return {
    id: "desktop",
    name: source.name,
    dark: source.dark,
    palette: corrected({
      ...base,
      canvas,
      surface,
      raised,
      text,
      muted: pick("muted") ?? base.muted,
      action: accent,
      onAction: pick("onAccent") ?? base.onAction,
      positive: pick("success") ?? base.positive,
      danger: pick("danger") ?? base.danger,
      attention: pick("warning") ?? base.attention,
      selection: mix(surface, accent, 0.22),
      code: text,
    }),
  }
}

export function fromSystem(colors: SystemColors, dark: boolean): StoredTheme {
  const base = dark ? AMOLED : LIGHT
  const accent = dark ? colors.accentLight : colors.accent
  const neutral = dark ? colors.neutral : colors.neutralLight
  return {
    id: "dynamic",
    name: "System colors",
    dark,
    palette: corrected({
      ...(dark ? DARK : LIGHT),
      canvas: mix(dark ? DARK.canvas : LIGHT.canvas, neutral, dark ? 0.12 : 0.25),
      surface: mix(dark ? DARK.surface : LIGHT.surface, neutral, dark ? 0.12 : 0.1),
      raised: mix(dark ? DARK.raised : LIGHT.raised, neutral, 0.15),
      action: accent,
      onAction: dark ? "#0A0A0A" : "#FFFFFF",
      selection: mix(base.surface, accent, 0.25),
    }),
  }
}

type Sources = {
  choice: ThemeChoice
  systemDark: boolean
  strong: boolean
  saved: StoredTheme[]
  desktop: StoredTheme | null
  system: SystemColors | null
}

export function resolveTheme({ choice, systemDark, strong, saved, desktop, system }: Sources): Theme {
  const plain = (dark: boolean) =>
    dark ? theme("dark", "Dark", true, DARK, strong) : theme("light", "Light", false, LIGHT, strong)
  const stored = (entry: StoredTheme) => theme(entry.id, entry.name, entry.dark, entry.palette, strong)
  if (isSignature(choice)) {
    const dark = choice === "signature" ? systemDark : choice === "signature-dark"
    return theme(
      dark ? "signature-dark" : "signature-light",
      "VibeGrid Signature",
      dark,
      dark ? SIGNATURE_DARK : SIGNATURE_LIGHT,
      strong,
      ART[dark ? "dark" : "light"],
    )
  }
  if (choice === "light" || choice === "dark") return plain(choice === "dark")
  if (choice === "amoled") return theme("amoled", "AMOLED", true, AMOLED, strong)
  if (choice === "dynamic" && system) return stored(fromSystem(system, systemDark))
  if (choice === "desktop" && desktop) return stored(desktop)
  if (choice.startsWith("custom:")) {
    const entry = saved.find(item => `custom:${item.id}` === choice)
    if (entry) return stored(entry)
  }
  return plain(systemDark)
}
