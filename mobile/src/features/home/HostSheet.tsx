import { useStore } from "zustand"
import { Laptop, Plus, Stethoscope } from "lucide-react-native"
import { StyleSheet, View } from "react-native"
import { displayName } from "../../api/hosts"
import { useApp, useHosts, useSession, useStatus } from "../../app/context"
import { useNav } from "../../navigation/routes"
import { Banner, Row, Section, Sheet, size, useOverlays } from "../../ui"
import { ago } from "../chat/blocks"

export function HostSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const app = useApp()
  const nav = useNav()
  const status = useStatus()
  const session = useSession()
  const { hosts } = useHosts()
  const { toast } = useOverlays()
  const working = useStore(session.actions.store, view =>
    Object.values(view.deliveries).some(item => item.state === "sending" || item.state === "checking"),
  )
  const go = (run: () => void) => () => {
    onClose()
    run()
  }
  return (
    <Sheet open={open} onClose={onClose} title="Computers">
      {working ? (
        <View style={styles.pad}>
          <Banner title="Something is still being sent" detail="Switch when it is done." />
        </View>
      ) : null}
      <Section>
        {hosts.map(host => {
          const active = host.hostId === session.host.hostId
          return (
            <Row
              key={host.hostId}
              icon={Laptop}
              title={displayName(host, hosts)}
              detail={
                active
                  ? `${status?.label ?? "Connecting"} · ${status?.detail ?? ""}`
                  : `Last seen ${ago(host.lastSeen, app.ports.clock.now())}`
              }
              selected={active}
              disabled={!active && working}
              onPress={go(() => {
                if (!active)
                  void app.activate(host.hostId).catch(() => toast("That computer could not be opened."))
              })}
            />
          )
        })}
      </Section>
      <Section>
        <Row
          icon={Stethoscope}
          title="Connection details"
          chevron
          onPress={go(() => nav.navigate("Connection"))}
        />
        <Row icon={Plus} title="Manage computers" chevron onPress={go(() => nav.navigate("Computers"))} />
      </Section>
    </Sheet>
  )
}

const styles = StyleSheet.create({ pad: { paddingHorizontal: size.page } })
