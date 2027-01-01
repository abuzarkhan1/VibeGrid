import { ExternalLink, FileWarning, LifeBuoy, ShieldCheck, Stethoscope } from "lucide-react-native"
import { useState } from "react"
import { Pressable, StyleSheet, View } from "react-native"
import { blankChecks } from "../api/connectivity"
import { useMaybeSession } from "../app/context"
import { HELP } from "../app/help"
import { LINKS } from "../app/links"
import { ReportSheet } from "../features/settings/ReportSheet"
import { useOpen } from "../features/settings/useOpen"
import { useReport } from "../features/settings/useReport"
import { useNav } from "../navigation/routes"
import { Collapse, Field, Row, Screen, Section, size, space, Turn, Txt, useLook } from "../ui"

export function HelpSupport() {
  const nav = useNav()
  const { theme } = useLook()
  const paired = !!useMaybeSession()
  const open = useOpen()
  const report = useReport()
  const [text, setText] = useState("")
  const [shown, setShown] = useState<string | null>(null)
  const [output, setOutput] = useState<string | null>(null)
  const wanted = text.trim().toLowerCase()
  const topics = HELP.filter(item => `${item.title} ${item.text}`.toLowerCase().includes(wanted))
  return (
    <View style={styles.fill}>
      <Screen title="Help" testID="Screen.48" onBack={() => nav.goBack()}>
        <View style={styles.search}>
          <Field label="Search help" value={text} onChangeText={setText} autoCorrect={false} />
        </View>
        <Section title="Answers">
          {topics.map(item => {
            const on = shown === item.title || (!!wanted && topics.length === 1)
            return (
              <View key={item.title}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: on }}
                  onPress={() => setShown(on ? null : item.title)}
                  style={({ pressed }) => [styles.topic, pressed && { backgroundColor: theme.pressed }]}
                >
                  <Txt style={styles.fill}>{item.title}</Txt>
                  <Turn open={on} />
                </Pressable>
                <Collapse open={on}>
                  <Txt tone="muted" style={styles.answer} selectable>
                    {item.text}
                  </Txt>
                </Collapse>
              </View>
            )
          })}
          {!topics.length ? (
            <Txt tone="muted" style={styles.answer}>
              No answer matches. Try a shorter word.
            </Txt>
          ) : null}
        </Section>
        <Section title="More help">
          <Row
            icon={Stethoscope}
            title="Fix connection"
            detail="Checks each step"
            chevron
            onPress={() => nav.navigate(paired ? "Troubleshoot" : "Network")}
          />
          <Row
            icon={FileWarning}
            title="Problem report"
            detail="You see it before you share it"
            onPress={() => setOutput(report(blankChecks()))}
          />
          <Row
            icon={LifeBuoy}
            title="Contact support"
            trailing={<ExternalLink size={size.inline} color={theme.muted} />}
            onPress={() => void open(LINKS.support)}
          />
          <Row
            icon={ShieldCheck}
            title="Privacy"
            trailing={<ExternalLink size={size.inline} color={theme.muted} />}
            onPress={() => void open(LINKS.privacy)}
          />
        </Section>
      </Screen>
      <ReportSheet text={output} onClose={() => setOutput(null)} />
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  search: { paddingHorizontal: size.page, paddingBottom: space.lg },
  topic: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: size.touch,
    paddingHorizontal: size.gutter,
    gap: space.md,
  },
  answer: { paddingHorizontal: size.gutter, paddingBottom: space.lg },
})
