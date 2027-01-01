import {
  ChevronDown,
  Clock,
  Database,
  History,
  Lock as LockIcon,
  ShieldAlert,
  Trash2,
} from "lucide-react-native"
import { useEffect, useState } from "react"
import { StyleSheet, View } from "react-native"
import { useApp, useBootstrap, useLock, useMaybeSession, usePorts, usePrefs } from "../app/context"
import { Grants } from "../features/settings/Grants"
import { useForget } from "../features/settings/useForget"
import { useNav } from "../navigation/routes"
import type { LockTimeout } from "../state/preferences"
import {
  Banner,
  Button,
  Choice,
  Row,
  Screen,
  Section,
  Sheet,
  size,
  space,
  ToggleRow,
  Txt,
  useOverlays,
} from "../ui"

const TIMES: { value: LockTimeout; label: string }[] = [
  { value: 0, label: "At once" },
  { value: 30, label: "After 30 seconds" },
  { value: 60, label: "After 1 minute" },
  { value: 300, label: "After 5 minutes" },
]

export function SecurityPrivacy() {
  const nav = useNav()
  const app = useApp()
  const { guard } = usePorts()
  const session = useMaybeSession()
  const bootstrap = useBootstrap()
  const lock = useLock()
  const prefs = usePrefs(value => value)
  const forget = useForget()
  const { confirm, toast } = useOverlays()
  const [signs, setSigns] = useState<string[]>([])
  const [choosing, setChoosing] = useState(false)
  useEffect(() => {
    void guard
      .integrity()
      .then(setSigns)
      .catch(() => undefined)
  }, [guard])

  const setLock = async (on: boolean) => {
    if (!on) {
      const agreed = await confirm({
        title: "Turn off the app lock?",
        body: "Anyone holding this phone while it is unlocked could read your chats and answer requests.",
        action: "Turn off",
        danger: true,
        verify: () => app.lock.confirm("Turn off the app lock", "Confirm it is you."),
      })
      if (!agreed) return
    }
    app.prefs.set({ lock: on })
  }
  const projects = bootstrap?.projects ?? []
  return (
    <View style={styles.fill}>
      <Screen title="Security and privacy" testID="Screen.42" onBack={() => nav.goBack()}>
        {signs.length ? (
          <Banner
            tone="attention"
            title="This phone may be modified"
            detail={`${signs.join(
              ". ",
            )}. Other software could read what this app shows. Give this phone fewer permissions on your computer.`}
          />
        ) : null}
        {!lock.secure ? (
          <Banner
            tone="attention"
            title="This phone has no screen lock"
            detail="Set one in Android settings. The terminal stays off until then."
          />
        ) : null}
        <Section title="App lock">
          <ToggleRow
            title="Lock the app"
            detail="Fingerprint, face or screen lock"
            value={prefs.lock && lock.secure}
            disabled={!lock.secure}
            onChange={on => void setLock(on)}
          />
          <Row
            icon={Clock}
            title="Lock after leaving"
            detail={TIMES.find(item => item.value === prefs.lockTimeout)?.label}
            disabled={!prefs.lock || !lock.secure}
            onPress={() => setChoosing(true)}
            trailing={<ChevronDown size={size.inline} color="transparent" />}
          />
          <Row
            icon={LockIcon}
            title="Lock now"
            disabled={!prefs.lock || !lock.secure || !session}
            onPress={() => app.lock.now()}
          />
        </Section>
        <Section title="On screen and copied text">
          <ToggleRow
            title="Block screenshots everywhere"
            detail="Always on for pairing and requests"
            value={prefs.protectScreen}
            onChange={protectScreen => {
              app.prefs.set({ protectScreen })
              app.protect()
            }}
          />
          <ToggleRow
            title="Clear copied text after a minute"
            value={prefs.clearClipboard}
            onChange={clearClipboard => app.prefs.set({ clearClipboard })}
          />
          <ToggleRow
            title="Ask before copying code"
            value={prefs.warnCodeCopy}
            onChange={warnCodeCopy => app.prefs.set({ warnCodeCopy })}
          />
        </Section>
        {session ? (
          <Section title="What this phone can do">
            {projects.map(project => {
              const grant = bootstrap?.grants.find(item => item.projectId === project.id)
              return <Grants key={project.id} name={project.name} held={grant?.capabilities ?? []} />
            })}
            {bootstrap && !projects.length ? (
              <Txt tone="muted" style={styles.pad}>
                Nothing yet.
              </Txt>
            ) : null}
            <Txt as="label" tone="muted" style={styles.pad}>
              Change this on your computer.
            </Txt>
            <Row
              icon={History}
              title="History of this phone"
              chevron
              onPress={() => nav.navigate("DeviceHistory")}
            />
          </Section>
        ) : null}
        <Section title="Remove data">
          <Row icon={Database} title="Storage" chevron onPress={() => nav.navigate("StorageCache")} />
          {session ? (
            <Row
              icon={ShieldAlert}
              title="Forget this computer"
              detail="Removes the pairing on both"
              onPress={() => void forget(session.host)}
            />
          ) : null}
          <Row
            icon={Trash2}
            iconTone="danger"
            title="Erase everything in this app"
            detail="Computers, drafts, themes and settings"
            onPress={async () => {
              const ok = await confirm({
                title: "Erase everything in this app?",
                body: "You need to pair again to use it. Remove this phone on your computer too, in Settings, then Mobile. Chats on your computer stay.",
                action: "Erase",
                danger: true,
                verify: lock.secure
                  ? () => app.lock.confirm("Erase this app’s data", "Confirm it is you.")
                  : undefined,
              })
              if (!ok) return
              await app.reset()
              toast("Everything was erased")
            }}
          />
        </Section>
      </Screen>
      <Sheet
        open={choosing}
        onClose={() => setChoosing(false)}
        title="Lock after leaving"
        footer={<Button label="Done" onPress={() => setChoosing(false)} />}
      >
        <Choice
          label="Lock after leaving"
          value={prefs.lockTimeout}
          onChange={lockTimeout => app.prefs.set({ lockTimeout })}
          options={TIMES}
        />
        <View style={styles.pad}>
          <Txt as="label" tone="muted">
            The terminal and deleting always ask again.
          </Txt>
        </View>
      </Sheet>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  pad: { paddingHorizontal: size.gutter, paddingVertical: space.sm },
})
