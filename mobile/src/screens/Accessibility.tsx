import { useApp, usePrefs } from "../app/context"
import { LookPreview } from "../features/settings/LookPreview"
import { useNav } from "../navigation/routes"
import { Choice, Screen, Section, ToggleRow, useLook } from "../ui"
import { SCALES } from "./Appearance"

export function Accessibility() {
  const nav = useNav()
  const app = useApp()
  const prefs = usePrefs(value => value)
  const { reduced } = useLook()
  const byAndroid = reduced && !prefs.reducedMotion
  return (
    <Screen title="Accessibility" testID="Screen.41" onBack={() => nav.goBack()}>
      <Section title="Text size">
        <Choice
          label="Text size"
          value={prefs.textScale}
          onChange={textScale => app.prefs.set({ textScale })}
          options={SCALES}
        />
      </Section>
      <Section title="Preview" plain>
        <LookPreview values={prefs} />
      </Section>
      <Section title="Reading">
        <ToggleRow
          title="Wrap long code lines"
          value={prefs.wrapCode}
          onChange={wrapCode => app.prefs.set({ wrapCode })}
        />
        <ToggleRow
          title="High contrast"
          value={prefs.highContrast}
          onChange={highContrast => app.prefs.set({ highContrast })}
        />
      </Section>
      <Section title="Motion and touch">
        <ToggleRow
          title="Reduce motion"
          detail={byAndroid ? "On in Android settings" : "No sliding or scaling"}
          value={reduced}
          disabled={byAndroid}
          onChange={reducedMotion => app.prefs.set({ reducedMotion })}
        />
        <ToggleRow
          title="Vibration"
          detail="A short tap when something goes through"
          value={prefs.haptics}
          onChange={haptics => app.prefs.set({ haptics })}
        />
      </Section>
    </Screen>
  )
}
