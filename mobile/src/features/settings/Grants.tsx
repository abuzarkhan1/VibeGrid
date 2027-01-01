import { useState } from "react"
import { Pressable, StyleSheet, View } from "react-native"
import type { Capability } from "../../api/generated/contract"
import { CAPABILITY_COPY } from "../../security/grants"
import { Collapse, radius, size, space, Turn, Txt, useLook } from "../../ui"

const ALL = Object.keys(CAPABILITY_COPY).length

export function Grants({ name, held }: { name: string; held: Capability[] }) {
  const { theme } = useLook()
  const [open, setOpen] = useState(false)
  const brief = held.length === ALL ? "Everything" : `${held.length} of ${ALL}`
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name}, ${brief}`}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [styles.head, pressed && { backgroundColor: theme.pressed }]}
      >
        <Txt numberOfLines={1} style={styles.name}>
          {name}
        </Txt>
        <Txt as="label" tone="muted">
          {brief}
        </Txt>
        <Turn open={open} />
      </Pressable>
      <Collapse open={open}>
        <View style={styles.chips}>
          {held.map(item => (
            <View
              key={item}
              style={[styles.chip, { backgroundColor: theme.subtle, borderColor: theme.line }]}
            >
              <Txt as="meta">{CAPABILITY_COPY[item]?.name ?? item}</Txt>
            </View>
          ))}
        </View>
      </Collapse>
    </View>
  )
}

const styles = StyleSheet.create({
  head: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: size.row,
    paddingHorizontal: size.gutter,
  },
  name: { flex: 1 },
  chips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
    paddingHorizontal: size.gutter,
    paddingBottom: space.lg,
  },
  chip: {
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
})
