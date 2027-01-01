import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react"
import { AccessibilityInfo, type ColorSchemeName, useColorScheme, useWindowDimensions } from "react-native"
import type { Device } from "../app/ports"
import type { Preferences } from "../state/preferences"
import { size, type Theme } from "./tokens"
import { resolveTheme, type SystemColors } from "./themes/presets"

export type Look = {
  theme: Theme
  scale: number
  reduced: boolean
  compact: boolean
  haptics: boolean
}

const Context = createContext<Look | null>(null)

type LookPrefs = Pick<
  Preferences,
  "theme" | "themes" | "desktopTheme" | "textScale" | "highContrast" | "reducedMotion" | "haptics" | "density"
>

export function ThemeProvider({
  prefs,
  device,
  scheme,
  children,
}: {
  prefs: LookPrefs
  device?: Pick<Device, "systemColors" | "setBars">
  scheme?: ColorSchemeName
  children: ReactNode
}) {
  const system = useColorScheme()
  const systemDark = (scheme ?? system) !== "light"
  const [colors, setColors] = useState<SystemColors | null>(null)
  const [osReduced, setOsReduced] = useState(false)
  const [osContrast, setOsContrast] = useState(false)

  useEffect(() => {
    let live = true
    void AccessibilityInfo.isReduceMotionEnabled().then(value => live && setOsReduced(value))
    void AccessibilityInfo.isHighTextContrastEnabled?.()
      .then(value => live && setOsContrast(value))
      .catch(() => undefined)
    const watch = AccessibilityInfo.addEventListener("reduceMotionChanged", setOsReduced)
    return () => {
      live = false
      watch?.remove()
    }
  }, [])

  useEffect(() => {
    if (prefs.theme !== "dynamic") return
    let live = true
    void device
      ?.systemColors()
      .then(value => live && setColors(value))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [device, prefs.theme, systemDark])

  const theme = useMemo(
    () =>
      resolveTheme({
        choice: prefs.theme,
        systemDark,
        strong: prefs.highContrast || osContrast,
        saved: prefs.themes,
        desktop: prefs.desktopTheme,
        system: colors,
      }),
    [prefs.theme, prefs.highContrast, prefs.themes, prefs.desktopTheme, systemDark, osContrast, colors],
  )

  useEffect(() => device?.setBars(!theme.dark), [device, theme.dark])

  const look = useMemo(
    () => ({
      theme,
      scale: prefs.textScale,
      reduced: prefs.reducedMotion || osReduced,
      compact: prefs.density === "compact",
      haptics: prefs.haptics,
    }),
    [theme, prefs.textScale, prefs.reducedMotion, prefs.density, prefs.haptics, osReduced],
  )
  return <Context.Provider value={look}>{children}</Context.Provider>
}

export function useLook() {
  const look = useContext(Context)
  if (!look) throw new Error("The theme is missing")
  return look
}

export const useTheme = () => useLook().theme

export type WindowClass = "compact" | "medium" | "expanded"

export function useWindowClass(): WindowClass {
  const { width } = useWindowDimensions()
  return width >= size.wide ? "expanded" : width >= size.tablet ? "medium" : "compact"
}
