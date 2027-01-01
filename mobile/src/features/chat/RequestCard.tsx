import { CircleHelp, ShieldAlert } from "lucide-react-native"
import { useState } from "react"
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native"
import Animated from "react-native-reanimated"
import type { Pending } from "../../api/generated/contract"
import { Collapse, radius, rise, size, Turn, Txt, useLook, vanish } from "../../ui"
import { DecisionActions, DecisionDetail } from "./Decision"

export function RequestCard({ entry, count }: { entry: Pending; count: number }) {
  const { theme, reduced } = useLook()
  const { height } = useWindowDimensions()
  const [open, setOpen] = useState(true)
  const asks = entry.kind === "question"
  const Icon = asks ? CircleHelp : ShieldAlert
  const tone = asks ? "asking" : "attention"
  return (
    <Animated.View entering={rise(reduced)} exiting={vanish(reduced)} style={styles.wrap}>
      <View
        testID="Thread.request"
        style={[styles.card, { backgroundColor: theme.composer, borderColor: theme.composerLine }]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={`${entry.title}, ${open ? "hide" : "show"} the request`}
          hitSlop={8}
          onPress={() => setOpen(!open)}
          style={styles.head}
        >
          <Icon size={16} color={theme[tone]} />
          <Txt as="label" strong tone={open ? tone : "text"} numberOfLines={1} style={styles.flex}>
            {open ? `${asks ? "Question" : "Approval"}${count > 1 ? ` · 1 of ${count}` : ""}` : entry.title}
          </Txt>
          <Turn open={open} />
        </Pressable>
        <Collapse open={open}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            style={{ maxHeight: height * 0.5 }}
            contentContainerStyle={styles.body}
          >
            <DecisionDetail entry={entry} />
            <DecisionActions entry={entry} />
          </ScrollView>
        </Collapse>
      </View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: size.dock },
  card: {
    width: "100%",
    maxWidth: size.readable - size.dock * 2,
    alignSelf: "center",
    marginTop: 7,
    padding: 14,
    borderWidth: 1,
    borderRadius: radius.card,
  },
  head: { flexDirection: "row", alignItems: "center", gap: 7, minHeight: 24 },
  body: { gap: 14, paddingTop: 8.75 },
  flex: { flex: 1 },
})
