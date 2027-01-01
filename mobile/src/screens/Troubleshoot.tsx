import {
  AlertCircle,
  CheckCircle2,
  CircleDashed,
  CircleHelp,
  ClipboardList,
  Loader,
  type LucideIcon,
  RotateCw,
} from "lucide-react-native"
import { useEffect, useEffectEvent, useState } from "react"
import { StyleSheet, View } from "react-native"
import type { CheckResult } from "../api/connectivity"
import { useMaybeSession } from "../app/context"
import { ReportSheet } from "../features/settings/ReportSheet"
import { useChecks } from "../features/settings/useChecks"
import { useReport } from "../features/settings/useReport"
import { useNav } from "../navigation/routes"
import { Button, Field, IconButton, Screen, Section, size, space, type Tone, Txt, useLook } from "../ui"

const RESULT: Record<CheckResult, { icon: LucideIcon; tone: Tone; label: string }> = {
  pass: { icon: CheckCircle2, tone: "positive", label: "Passed" },
  fail: { icon: AlertCircle, tone: "danger", label: "Failed" },
  unknown: { icon: CircleHelp, tone: "muted", label: "Not known" },
  running: { icon: Loader, tone: "action", label: "Checking" },
}

export function Troubleshoot() {
  const nav = useNav()
  const session = useMaybeSession()
  const { theme } = useLook()
  const [address, setAddress] = useState("")
  const { rows, busy, run, origin } = useChecks(address)
  const build = useReport()
  const [text, setText] = useState<string | null>(null)
  const start = useEffectEvent(() => void run())
  useEffect(() => start(), [])
  return (
    <Screen
      title="Find the problem"
      testID="Screen.45"
      onBack={() => nav.goBack()}
      footer={
        <>
          <Button
            label="Check everything"
            icon={RotateCw}
            kind="primary"
            busy={busy}
            onPress={() => void run()}
          />
          <Button
            label="Review a problem report"
            icon={ClipboardList}
            kind="ghost"
            onPress={() => setText(build(rows))}
          />
        </>
      }
    >
      {!session ? (
        <View style={styles.pad}>
          <Field
            label="Computer address"
            help="Optional. Shown on your computer in Settings, Mobile."
            placeholder="computer.tailnet.ts.net"
            value={address}
            onChangeText={setAddress}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            onSubmitEditing={() => origin && void run()}
          />
        </View>
      ) : null}
      <Section footer="A sleeping computer does not answer.">
        {rows.map(row => {
          const look =
            row.at || row.result === "running"
              ? RESULT[row.result]
              : { ...RESULT.unknown, icon: CircleDashed }
          const Icon = look.icon
          return (
            <View key={row.id} style={styles.row} testID={`Check.${row.id}`}>
              <Icon size={size.icon} color={theme[look.tone]} accessibilityLabel={look.label} />
              <View style={styles.text}>
                <Txt>{row.title}</Txt>
                <Txt as="label" tone={row.result === "fail" ? "danger" : "muted"}>
                  {`${look.label}. ${row.detail}`}
                </Txt>
                {row.next ? <Txt as="label">{row.next}</Txt> : null}
              </View>
              <IconButton
                icon={RotateCw}
                label={`Check again: ${row.title}`}
                tone="muted"
                disabled={busy}
                onPress={() => void run(row.id)}
              />
            </View>
          )
        })}
      </Section>
      <ReportSheet text={text} onClose={() => setText(null)} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  pad: { paddingHorizontal: size.page, paddingBottom: space.lg },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.md,
    paddingStart: size.gutter,
    paddingVertical: space.md,
  },
  text: { flex: 1, gap: 2 },
})
