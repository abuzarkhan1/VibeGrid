import { StyleSheet, View } from "react-native"
import type { Preferences } from "../../state/preferences"
import { usePorts } from "../../app/context"
import { Button, radius, Sky, space, StatusPill, ThemeProvider, Txt, useLook } from "../../ui"
import type { StoredTheme } from "../../ui/themes/presets"
import { CodeBlock } from "../chat/CodeBlock"
import { useMemo } from "react"

type Values = Pick<
  Preferences,
  "theme" | "themes" | "desktopTheme" | "textScale" | "highContrast" | "reducedMotion" | "haptics" | "density"
>

const LINES = [
  { mark: "-", text: "total += price * qty", tone: "danger", back: "removed" },
  { mark: "+", text: "total += round(price * qty)", tone: "positive", back: "inserted" },
] as const

function Sample() {
  const { theme } = useLook()
  return (
    <View
      style={[styles.frame, { backgroundColor: theme.canvas, borderColor: theme.line }]}
      accessible
      accessibilityLabel="Preview of a chat and a diff"
      importantForAccessibility="no-hide-descendants"
    >
      <Sky height={210} />
      <View style={styles.top}>
        <Txt as="section" style={styles.fill}>
          Checkout
        </Txt>
        <StatusPill status="running" />
      </View>
      <View style={[styles.bubble, { backgroundColor: theme.bubble }]}>
        <Txt>Fix the cart total</Txt>
      </View>
      <Txt>I found a rounding error in two places.</Txt>
      <CodeBlock language="ts" text={'const label = "Total"\nreturn round(total)'} />
      <View>
        {LINES.map(line => (
          <View key={line.mark} style={[styles.line, { backgroundColor: theme[line.back] }]}>
            <Txt as="code" tone={line.tone}>
              {line.mark}
            </Txt>
            <Txt as="code" numberOfLines={1} style={styles.fill}>
              {line.text}
            </Txt>
          </View>
        ))}
      </View>
      <View style={[styles.notice, { backgroundColor: theme.notice }]}>
        <Txt as="label" tone="attention">
          Run the project tests?
        </Txt>
      </View>
      <Button label="Allow once" kind="primary" />
    </View>
  )
}

export function LookPreview({ values, entry }: { values: Values; entry?: StoredTheme }) {
  const { device } = usePorts()
  const quiet = useMemo(
    () => ({ systemColors: () => device.systemColors(), setBars: () => undefined }),
    [device],
  )
  const prefs = entry ? { ...values, theme: `custom:${entry.id}` as const, themes: [entry] } : values
  return (
    <ThemeProvider prefs={prefs} device={quiet}>
      <Sample />
    </ThemeProvider>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  frame: {
    borderWidth: 1,
    borderRadius: radius.group,
    overflow: "hidden",
    padding: space.lg,
    gap: space.md,
    pointerEvents: "none",
  },
  top: { flexDirection: "row", alignItems: "center" },
  bubble: {
    alignSelf: "flex-end",
    borderRadius: radius.message,
    paddingHorizontal: 14,
    paddingVertical: 8.75,
  },
  line: { flexDirection: "row", gap: space.sm, paddingHorizontal: space.sm },
  notice: { borderRadius: radius.control, padding: space.md },
})
