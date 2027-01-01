import { ClipboardList, Copy, RefreshCw, Settings2, Stethoscope, Trash2 } from "lucide-react-native"
import { useState } from "react"
import { StyleSheet, View } from "react-native"
import { displayName, shortId } from "../api/hosts"
import { blankChecks, median } from "../api/connectivity"
import { useBootstrap, useHosts, usePorts, useSession, useStatus } from "../app/context"
import { ago } from "../features/chat/blocks"
import { useCopy } from "../features/chat/useCopy"
import { ReportSheet } from "../features/settings/ReportSheet"
import { useForget } from "../features/settings/useForget"
import { useReport } from "../features/settings/useReport"
import { useNav } from "../navigation/routes"
import { Grants } from "../features/settings/Grants"
import { Banner, Button, Detail, Row, Screen, Section, size, space, Txt } from "../ui"

export function Connection() {
  const nav = useNav()
  const session = useSession()
  const status = useStatus()
  const bootstrap = useBootstrap()
  const { hosts } = useHosts()
  const { clock, device } = usePorts()
  const copy = useCopy()
  const forget = useForget()
  const build = useReport()
  const [text, setText] = useState<string | null>(null)
  const { samples } = session.client
  const ms = median(samples.map(item => item.ms))
  const last = samples.at(-1)
  const names = new Map(bootstrap?.projects.map(item => [item.id, item.name]))
  return (
    <Screen
      title="Connection"
      testID="Screen.14"
      onBack={() => nav.goBack()}
      footer={<Button label="Try now" icon={RefreshCw} onPress={() => session.connection.retry()} />}
    >
      {status ? (
        <Banner tone={status.good ? "positive" : "attention"} title={status.label} detail={status.detail} />
      ) : null}
      {status?.view.degraded ? (
        <Banner title="The connection is unstable" detail="Some requests are failing." />
      ) : null}
      <Section title="This connection">
        <View style={styles.facts}>
          <Detail label="Computer" value={`${displayName(session.host, hosts)} (${shortId(session.host)})`} />
          <Detail label="Address" value={session.host.origin.replace("https://", "")} />
          <Detail
            label="Versions"
            value={`App ${device.build.versionName} · Desktop ${
              bootstrap?.desktopVersion ?? "unknown"
            } · Protocol ${
              bootstrap ? `${bootstrap.protocol.major}.${bootstrap.protocol.minor}` : "unknown"
            }`}
          />
          <Detail
            label="Speed"
            value={
              ms === null || !last
                ? "Not measured yet"
                : `${Math.round(ms)} ms, measured ${ago(last.at, clock.now())}`
            }
          />
        </View>
      </Section>
      <Section title="What this phone can do">
        {bootstrap?.grants.map(grant => (
          <Grants
            key={grant.projectId}
            name={names.get(grant.projectId) ?? "Project"}
            held={grant.capabilities}
          />
        ))}
        {bootstrap && !bootstrap.grants.length ? (
          <Txt tone="muted" style={styles.none}>
            No projects are shared with this phone.
          </Txt>
        ) : null}
      </Section>
      <Section title="Help">
        <Row
          icon={Stethoscope}
          title="Find the problem"
          chevron
          onPress={() => nav.navigate("Troubleshoot")}
        />
        <Row icon={Settings2} title="Setup steps" chevron onPress={() => nav.navigate("Network")} />
        <Row
          icon={ClipboardList}
          title="Review a problem report"
          onPress={() => setText(build(blankChecks()))}
        />
        <Row icon={Copy} title="Copy the address" onPress={() => void copy(session.host.origin)} />
        <Row
          icon={Trash2}
          tone="danger"
          title="Forget this computer"
          onPress={() => void forget(session.host)}
        />
      </Section>
      <ReportSheet text={text} onClose={() => setText(null)} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  facts: { padding: size.gutter, gap: space.lg },
  none: { padding: size.gutter },
})
