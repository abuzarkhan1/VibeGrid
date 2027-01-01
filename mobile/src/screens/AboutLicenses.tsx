import { useMemo, useState } from "react"
import { StyleSheet, View } from "react-native"
import { usePorts } from "../app/context"
import { LINKS, PROTOCOL } from "../app/links"
import { useOpen } from "../features/settings/useOpen"
import { useNav } from "../navigation/routes"
import { Detail, Empty, Field, Mark, Row, Screen, Section, Sheet, size, space, Txt } from "../ui"

type Notice = { name: string; version: string; license: string; text: number }
type Notices = { packages: Notice[]; texts: string[] }

export function AboutLicenses() {
  const nav = useNav()
  const { build } = usePorts().device
  const open = useOpen()
  const notices = useMemo(() => require("../app/notices.json") as Notices, [])
  const [text, setText] = useState("")
  const [shown, setShown] = useState<Notice | null>(null)
  const wanted = text.trim().toLowerCase()
  const list = notices.packages.filter(item => `${item.name} ${item.license}`.toLowerCase().includes(wanted))
  return (
    <View style={styles.fill}>
      <Screen title="About and licences" testID="Screen.49" onBack={() => nav.goBack()}>
        <View style={styles.head}>
          <Mark />
          <View style={styles.fill}>
            <Txt as="section">VibeGrid for Android</Txt>
            <Txt tone="muted">{`Version ${build.versionName}, build ${build.versionCode}`}</Txt>
          </View>
        </View>
        <Section>
          <View style={styles.pad}>
            <Detail label="App ID" value={build.applicationId} code />
            <Detail label="Mobile protocol" value={String(PROTOCOL)} />
            <Detail label="Made by" value="Abuzar Khan and the VibeGrid contributors. MIT licence." />
            <Txt as="label" tone="muted">
              Tailscale is a trademark of Tailscale Inc., which did not make this app.
            </Txt>
          </View>
          <Row title="Source code" detail={LINKS.source} onPress={() => void open(LINKS.source)} />
        </Section>
        <Section title={`Software, fonts and icons in this app · ${notices.packages.length}`}>
          <View style={styles.pad}>
            <Field
              label="Search licences"
              value={text}
              onChangeText={setText}
              autoCorrect={false}
              autoCapitalize="none"
            />
          </View>
          {list.map(item => (
            <Row
              key={`${item.name}@${item.version}`}
              title={item.name}
              lines={2}
              detail={[item.version, item.license].filter(Boolean).join(" · ")}
              onPress={() => setShown(item)}
            />
          ))}
          {!list.length ? <Empty title="Nothing matches" /> : null}
        </Section>
      </Screen>
      <Sheet open={!!shown} onClose={() => setShown(null)} title={shown?.name ?? ""}>
        <View style={styles.pad}>
          <Txt as="code" selectable>
            {shown ? notices.texts[shown.text] : ""}
          </Txt>
        </View>
      </Sheet>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  head: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.lg,
    paddingHorizontal: size.page,
    paddingBottom: space.lg,
  },
  pad: { paddingHorizontal: size.gutter, paddingVertical: size.gutter, gap: space.md },
})
