import {
  Activity,
  Bell,
  GitCommitHorizontal,
  Inbox,
  type LucideIcon,
  MessageSquare,
  Palette,
  Sparkles,
} from "lucide-react-native"
import { useEffect } from "react"
import { StyleSheet, View } from "react-native"
import { useApp, useMaybeSession, usePorts } from "../app/context"
import { releaseFor, RELEASES } from "../app/releases"
import { openTab, type RouteName, TABS, useNav } from "../navigation/routes"
import { Button, Row, Screen, Section, size, space, Txt, useLook, Wash } from "../ui"

const ICONS: Partial<Record<RouteName, LucideIcon>> = {
  HomeTab: MessageSquare,
  InboxTab: Inbox,
  AgentActivity: Activity,
  Alerts: Bell,
  Appearance: Palette,
}

export function WhatsNew() {
  const nav = useNav()
  const app = useApp()
  const paired = !!useMaybeSession()
  const { theme } = useLook()
  const { versionName } = usePorts().device.build
  const release = releaseFor(versionName) ?? RELEASES[0]
  useEffect(() => app.prefs.set({ seenVersion: versionName }), [app, versionName])
  return (
    <Screen
      title="What’s new"
      testID="Screen.50"
      onBack={() => nav.goBack()}
      footer={<Button label="Done" kind="primary" onPress={() => nav.goBack()} />}
    >
      <View style={styles.head}>
        <Wash />
        <Sparkles size={40} color={theme.signal} />
        <Txt as="title">{`Version ${release?.version ?? versionName}`}</Txt>
      </View>
      <Section>
        {release?.points.map(point => {
          const to = paired ? point.screen : undefined
          return (
            <Row
              key={point.text}
              icon={(point.screen && ICONS[point.screen]) ?? GitCommitHorizontal}
              title={point.text}
              lines={2}
              chevron={!!to}
              onPress={
                to
                  ? () => {
                      const tab = TABS.find(name => name === to)
                      if (tab) openTab(nav, tab)
                      else nav.navigate(to as "Alerts")
                    }
                  : undefined
              }
            />
          )
        })}
      </Section>
    </Screen>
  )
}

const styles = StyleSheet.create({
  head: { padding: size.page, paddingVertical: space.xxl, gap: space.md, overflow: "hidden" },
})
