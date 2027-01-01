import {
  Accessibility,
  Activity,
  Archive,
  Bell,
  Bookmark,
  Bot,
  CircleHelp,
  Database,
  Gauge,
  Info,
  Laptop,
  Palette,
  Power,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unplug,
  Users,
  Workflow,
} from "lucide-react-native"
import { useStore } from "zustand"
import { displayName } from "../api/hosts"
import { useApp, useHosts, usePorts, usePrefs, useSession, useStatus } from "../app/context"
import { versionLabel } from "../app/updates"
import { useUpdates } from "../app/useUpdates"
import { useForget } from "../features/settings/useForget"
import { useNav } from "../navigation/routes"
import { Badge, Row, Screen, Section, useOverlays } from "../ui"

export function Settings() {
  const nav = useNav()
  const app = useApp()
  const session = useSession()
  const status = useStatus()
  const { hosts } = useHosts()
  const { device } = usePorts()
  const lock = usePrefs(prefs => prefs.lock)
  const alerts = usePrefs(prefs => prefs.alerts.enabled)
  const paused = useStore(app.current, view => view.paused)
  const forget = useForget()
  const { offer } = useUpdates()
  const { toast } = useOverlays()
  return (
    <Screen title="Settings" testID="Screen.15">
      <Section title="Computer">
        <Row
          icon={Laptop}
          plate="blue"
          title={displayName(session.host, hosts)}
          detail={
            paused
              ? "Disconnected on this phone"
              : `${status?.label ?? "Connecting"} · ${status?.detail ?? ""}`
          }
          chevron
          onPress={() => nav.navigate("Connection")}
        />
        <Row
          icon={Workflow}
          plate="violet"
          title="Computers"
          detail={`${hosts.length} paired`}
          chevron
          onPress={() => nav.navigate("Computers")}
        />
        <Row
          icon={paused ? Power : Unplug}
          plate="peach"
          title={paused ? "Connect" : "Disconnect"}
          detail={paused ? "Sync again with this computer" : "Stays paired"}
          onPress={() => {
            app.pause(!paused)
            toast(paused ? "Connecting" : "Disconnected")
          }}
        />
      </Section>
      <Section title="App">
        <Row
          icon={Palette}
          plate="violet"
          title="Appearance"
          chevron
          onPress={() => nav.navigate("Appearance")}
        />
        <Row
          icon={Accessibility}
          plate="blue"
          title="Accessibility"
          chevron
          onPress={() => nav.navigate("Accessibility")}
        />
        <Row
          icon={Bell}
          plate="peach"
          title="Alerts"
          detail={alerts ? "On" : "Off"}
          chevron
          onPress={() => nav.navigate("Alerts")}
        />
        <Row
          icon={ShieldCheck}
          plate="lime"
          title="Security and privacy"
          detail={lock ? "Locked" : "No app lock"}
          chevron
          onPress={() => nav.navigate("SecurityPrivacy")}
        />
        <Row
          icon={Database}
          plate="blue"
          title="Storage"
          chevron
          onPress={() => nav.navigate("StorageCache")}
        />
      </Section>
      <Section title="Agents">
        <Row
          icon={Bot}
          plate="violet"
          title="Agents and models"
          chevron
          onPress={() => nav.navigate("ProviderSettings")}
        />
      </Section>
      <Section title="Activity">
        <Row
          icon={Activity}
          plate="lime"
          title="Agent activity"
          chevron
          onPress={() => nav.navigate("AgentActivity")}
        />
        <Row icon={Users} plate="peach" title="Crew" chevron onPress={() => nav.navigate("Crew")} />
        <Row
          icon={Gauge}
          plate="blue"
          title="Usage and limits"
          chevron
          onPress={() => nav.navigate("UsageQuota")}
        />
        <Row
          icon={Bookmark}
          plate="violet"
          title="Bookmarks"
          chevron
          onPress={() => nav.navigate("Bookmarks")}
        />
        <Row
          icon={Archive}
          plate="peach"
          title="Archived chats"
          chevron
          onPress={() => nav.navigate("Archived")}
        />
      </Section>
      <Section title="About">
        <Row
          icon={RefreshCw}
          plate="lime"
          title="Updates"
          detail={offer ? `${offer.version} is available` : `Version ${versionLabel(device.build)}`}
          trailing={offer ? <Badge count={1} label="update available" /> : undefined}
          chevron
          onPress={() => nav.navigate("Updates")}
        />
        <Row
          icon={Sparkles}
          plate="violet"
          title="What’s new"
          chevron
          onPress={() => nav.navigate("WhatsNew")}
        />
        <Row
          icon={CircleHelp}
          plate="blue"
          title="Help"
          chevron
          onPress={() => nav.navigate("HelpSupport")}
        />
        <Row
          icon={Info}
          plate="peach"
          title="About and licences"
          chevron
          onPress={() => nav.navigate("AboutLicenses")}
        />
      </Section>
      <Section>
        <Row
          icon={Trash2}
          tone="danger"
          title="Forget this computer"
          onPress={() => void forget(session.host)}
        />
      </Section>
    </Screen>
  )
}
