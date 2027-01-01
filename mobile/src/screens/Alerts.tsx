import { BellRing } from "lucide-react-native"
import { useEffect, useState } from "react"
import { useApp, usePorts, usePrefs } from "../app/context"
import type { Preferences } from "../state/preferences"
import { useNav } from "../navigation/routes"
import { linkTo } from "../navigation/intents"
import { Banner, Button, Screen, Section, ToggleRow, useOverlays } from "../ui"

export function Alerts() {
  const nav = useNav()
  const app = useApp()
  const { alerts } = usePorts()
  const prefs = usePrefs(value => value.alerts)
  const { toast } = useOverlays()
  const [allowed, setAllowed] = useState<boolean | null>(null)
  useEffect(() => {
    void alerts.allowed().then(setAllowed)
  }, [alerts])
  const set = (change: Partial<Preferences["alerts"]>) => app.prefs.set({ alerts: { ...prefs, ...change } })
  const enable = async (on: boolean) => {
    if (!on) {
      set({ enabled: false })
      alerts.cancelAll()
      return
    }
    const ok = (await alerts.allowed()) || (await alerts.request())
    setAllowed(ok)
    set({ enabled: ok })
  }
  return (
    <Screen
      title="Alerts"
      testID="Screen.20"
      onBack={() => nav.goBack()}
      footer={
        prefs.enabled ? (
          <Button
            label="Send a test alert"
            icon={BellRing}
            onPress={() =>
              void alerts
                .show(
                  "completed",
                  "test",
                  "This is a test",
                  "Alerts from VibeGrid look like this.",
                  linkTo({ view: "home" }),
                )
                .then(shown => toast(shown ? "Sent" : "Android blocked it. Check the notification settings."))
            }
          />
        ) : undefined
      }
    >
      <Banner title="Only while the app is connected" detail="The Inbox always has the full list." />
      {allowed === false ? (
        <Banner
          tone="attention"
          title="Android is blocking alerts"
          detail="Allow notifications in Android settings."
        />
      ) : null}
      <Section>
        <ToggleRow title="Show alerts" value={prefs.enabled} onChange={on => void enable(on)} />
      </Section>
      <Section title="Tell me when">
        <ToggleRow
          title="An agent needs an answer"
          value={prefs.pending}
          disabled={!prefs.enabled}
          onChange={pending => set({ pending })}
        />
        <ToggleRow
          title="An agent finishes"
          value={prefs.completed}
          disabled={!prefs.enabled}
          onChange={completed => set({ completed })}
        />
        <ToggleRow
          title="An agent stops with an error"
          value={prefs.failed}
          disabled={!prefs.enabled}
          onChange={failed => set({ failed })}
        />
      </Section>
      <Section title="Privacy" footer="Commands and messages are never shown.">
        <ToggleRow
          title="Show the project name"
          detail="Off just says an agent needs you."
          value={prefs.detailed}
          disabled={!prefs.enabled}
          onChange={detailed => set({ detailed })}
        />
      </Section>
    </Screen>
  )
}
