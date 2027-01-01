import { ChevronDown, ChevronUp, Copy, WrapText } from "lucide-react-native"
import { memo, useMemo, useState } from "react"
import { ScrollView, StyleSheet, View } from "react-native"
import { usePrefs } from "../../app/context"
import { IconButton, radius, space, Txt, useLook } from "../../ui"
import { highlight, languageName, type Span } from "./highlight"
import { useCopy } from "./useCopy"

const COLLAPSED = 24

export const Spans = memo(function Spans({ spans }: { spans: Span[] }) {
  const { theme } = useLook()
  return spans.map((span, at) => (
    <Txt key={at} as="code" style={{ color: theme[span.tint] }}>
      {span.text}
    </Txt>
  ))
})

export const CodeBlock = memo(function CodeBlock({
  text,
  language,
  live,
}: {
  text: string
  language: string
  live?: boolean
}) {
  const { theme } = useLook()
  const wrapDefault = usePrefs(prefs => prefs.wrapCode)
  const [wrap, setWrap] = useState(wrapDefault)
  const [open, setOpen] = useState(false)
  const copy = useCopy()
  const lines = useMemo(() => text.split("\n"), [text])
  const long = lines.length > COLLAPSED
  const shown = long && !open ? lines.slice(0, COLLAPSED).join("\n") : text
  const spans = useMemo(
    () => (live ? [{ text: shown, tint: "code" as const }] : highlight(shown, language)),
    [shown, language, live],
  )
  const code = (
    <Txt as="code" selectable style={styles.code}>
      <Spans spans={spans} />
    </Txt>
  )
  return (
    <View style={[styles.block, { backgroundColor: theme.surface, borderColor: theme.line }]}>
      <View style={styles.head}>
        <Txt as="caption" medium tone="muted" style={styles.flex}>
          {languageName(language)}
        </Txt>
        <IconButton
          small
          icon={WrapText}
          label="Wrap lines"
          selected={wrap}
          tone="muted"
          onPress={() => setWrap(!wrap)}
        />
        <IconButton
          small
          icon={Copy}
          label="Copy code"
          tone="muted"
          onPress={() => void copy(text, "code")}
        />
      </View>
      {wrap ? code : <ScrollView horizontal>{code}</ScrollView>}
      {long ? (
        <View style={styles.more}>
          <IconButton
            icon={open ? ChevronUp : ChevronDown}
            label={open ? "Show less code" : `Show all ${lines.length} lines`}
            tone="muted"
            onPress={() => setOpen(!open)}
          />
        </View>
      ) : null}
    </View>
  )
})

const styles = StyleSheet.create({
  block: { borderRadius: radius.control, borderWidth: 1, overflow: "hidden" },
  head: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minHeight: 36,
    paddingStart: space.md,
    paddingEnd: space.sm,
  },
  flex: { flex: 1 },
  code: { paddingHorizontal: space.md, paddingBottom: space.md },
  more: { alignItems: "center" },
})
