import { Check, Laptop, Plus, Trash2 } from "lucide-react-native"
import { useStore } from "zustand"
import { displayName, shortId } from "../api/hosts"
import { useApp, useHosts, useSession, useStatus } from "../app/context"
import { ago } from "../features/chat/blocks"
import { useForget } from "../features/settings/useForget"
import { useNav } from "../navigation/routes"
import { Banner, Button, IconButton, Row, Screen, Section, useLook, useOverlays } from "../ui"

export function Computers() {
  const nav = useNav()
  const { theme } = useLook()
  const app = useApp()
  const session = useSession()
  const status = useStatus()
  const { hosts } = useHosts()
  const forget = useForget()
  const { toast } = useOverlays()
  const working = useStore(session.actions.store, view =>
    Object.values(view.deliveries).some(item => item.state === "sending" || item.state === "checking"),
  )
  return (
    <Screen
      title="Computers"
      testID="Screen.24"
      onBack={() => nav.goBack()}
      footer={<Button label="Add a computer" icon={Plus} onPress={() => nav.navigate("Network")} />}
    >
      {working ? <Banner title="Something is still being sent" detail="Switch when it is done." /> : null}
      <Section footer="One is connected at a time.">
        {hosts.map(host => {
          const active = host.hostId === session.host.hostId
          return (
            <Row
              key={host.hostId}
              icon={Laptop}
              title={displayName(host, hosts)}
              detail={[
                active
                  ? status?.label ?? "Connecting"
                  : `Last seen ${ago(host.lastSeen, app.ports.clock.now())}`,
                shortId(host),
              ].join(" · ")}
              trailing={active ? <Check size={18} strokeWidth={2.5} color={theme.link} /> : undefined}
              disabled={!active && working}
              onPress={() => {
                if (active) nav.navigate("Connection")
                else
                  void app
                    .activate(host.hostId)
                    .then(() => nav.popToTop())
                    .catch(() => toast("That computer could not be opened."))
              }}
              control={
                <IconButton
                  icon={Trash2}
                  label={`Forget ${displayName(host, hosts)}`}
                  tone="muted"
                  onPress={() => void forget(host)}
                />
              }
            />
          )
        })}
      </Section>
    </Screen>
  )
}
