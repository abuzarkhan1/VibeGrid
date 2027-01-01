import { Download, Palette, Plus } from "lucide-react-native"
import { useState } from "react"
import { StyleSheet, View } from "react-native"
import { describe } from "../api/errors"
import { useApp, useMaybeSession, usePrefs, useWritable } from "../app/context"
import { flags } from "../app/flags"
import { LookPreview } from "../features/settings/LookPreview"
import { type ThemeOption, ThemeTiles } from "../features/settings/ThemeTiles"
import { Segments } from "../features/home/Tabs"
import { useNav } from "../navigation/routes"
import { Banner, Button, Choice, Screen, Section, size, useOverlays } from "../ui"
import { fromDesktop, isSignature, type StoredTheme, type ThemeChoice } from "../ui/themes/presets"

export const SCALES = [
  { value: 0.85, label: "Small" },
  { value: 1, label: "Standard" },
  { value: 1.15, label: "Large" },
  { value: 1.3, label: "Larger" },
  { value: 1.5, label: "Very large" },
  { value: 2, label: "Largest" },
]

export function Appearance() {
  const nav = useNav()
  const app = useApp()
  const session = useMaybeSession()
  const writable = useWritable()
  const prefs = usePrefs(value => value)
  const { toast } = useOverlays()
  const [theme, setTheme] = useState<ThemeChoice>(prefs.theme)
  const [textScale, setScale] = useState(prefs.textScale)
  const [density, setDensity] = useState(prefs.density)
  const [pulled, setPulled] = useState<StoredTheme | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const desktopTheme = pulled ?? prefs.desktopTheme
  const changed =
    theme !== prefs.theme || textScale !== prefs.textScale || density !== prefs.density || !!pulled

  const pull = async () => {
    if (!session) return
    setBusy(true)
    setError(null)
    try {
      const palette = await session.client.get("ThemePalette", "/theme", new AbortController().signal)
      const entry = fromDesktop(palette)
      if (!entry) setError("The desktop theme has colors this app can not use.")
      else {
        setPulled(entry)
        setTheme("desktop")
      }
    } catch (failure) {
      setError(describe(failure))
    } finally {
      setBusy(false)
    }
  }
  const options: ThemeOption[] = [
    { value: "signature", label: "VibeGrid Signature", detail: "Default" },
    { value: "system", label: "Classic", detail: "Same as this phone" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
    { value: "amoled", label: "Black", detail: "For AMOLED screens" },
    ...(flags.dynamicColor
      ? [{ value: "dynamic" as const, label: "Wallpaper colors", detail: "Needs Android 12 or later" }]
      : []),
    ...(desktopTheme
      ? [{ value: "desktop" as const, label: `${desktopTheme.name}, from your computer` }]
      : []),
    ...prefs.themes.map(item => ({ value: `custom:${item.id}` as const, label: item.name })),
  ]
  return (
    <Screen
      title="Appearance"
      testID="Screen.39"
      onBack={() => nav.goBack()}
      footer={
        <>
          <Button
            label="Apply"
            kind="primary"
            disabled={!changed}
            onPress={() => {
              app.prefs.set({ theme, textScale, density, desktopTheme })
              setPulled(null)
              toast("Appearance changed")
            }}
          />
          {changed ? <Button label="Cancel" kind="ghost" onPress={() => nav.goBack()} /> : null}
        </>
      }
    >
      <Section title="Preview" plain>
        <LookPreview values={{ ...prefs, theme, textScale, density, desktopTheme }} />
      </Section>
      <Section title="Theme" plain>
        <ThemeTiles
          options={options}
          value={theme}
          onChange={setTheme}
          prefs={{ themes: prefs.themes, desktopTheme }}
        />
        {isSignature(theme) ? (
          <View style={styles.shade}>
            <Segments
              label="Signature brightness"
              value={theme}
              onChange={setTheme}
              options={[
                { value: "signature", label: "Phone" },
                { value: "signature-light", label: "Light" },
                { value: "signature-dark", label: "Dark" },
              ]}
            />
          </View>
        ) : null}
        <View style={styles.buttons}>
          {session ? (
            <Button
              label="Copy the theme from your computer"
              icon={Download}
              busy={busy}
              disabled={!writable}
              reason="Your computer is not connected."
              onPress={() => void pull()}
            />
          ) : null}
          {flags.themeEditor ? (
            <Button
              label={theme.startsWith("custom:") ? "Edit this theme" : "Make your own theme"}
              icon={theme.startsWith("custom:") ? Palette : Plus}
              onPress={() =>
                nav.navigate(
                  "ThemeEditor",
                  theme.startsWith("custom:") ? { themeId: theme.slice(7) } : undefined,
                )
              }
            />
          ) : null}
        </View>
        {error ? <Banner tone="danger" title={error} /> : null}
      </Section>
      <Section title="Text size">
        <Choice label="Text size" value={textScale} onChange={setScale} options={SCALES} />
      </Section>
      <Section title="Spacing">
        <Choice
          label="Spacing"
          value={density}
          onChange={setDensity}
          options={[
            { value: "comfortable", label: "Comfortable" },
            { value: "compact", label: "Compact", detail: "Shorter rows" },
          ]}
        />
      </Section>
    </Screen>
  )
}

const styles = StyleSheet.create({
  buttons: { paddingTop: size.page / 2, gap: size.page / 2 },
  shade: { marginHorizontal: -size.page, paddingTop: size.page / 2 },
})
