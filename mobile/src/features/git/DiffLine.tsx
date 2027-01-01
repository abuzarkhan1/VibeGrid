import { memo } from "react"
import { Pressable, StyleSheet, View } from "react-native"
import { size, space, Txt, useLook } from "../../ui"
import { type DiffRow, MARK } from "./diffLines"

const SPOKEN = { context: "unchanged", add: "added", del: "removed" } as const

export const DiffLine = memo(function DiffLine({
  row,
  wrap,
  picked,
  onPick,
}: {
  row: DiffRow
  wrap: boolean
  picked?: boolean
  onPick?: (key: string) => void
}) {
  const { theme } = useLook()
  if (row.kind === "hunk") {
    return (
      <View style={[styles.hunk, { backgroundColor: theme.raised }]}>
        <Txt as="caption" tone="muted" numberOfLines={1}>
          {row.header}
        </Txt>
      </View>
    )
  }
  const back = row.kind === "add" ? theme.inserted : row.kind === "del" ? theme.removed : theme.canvas
  const tone = row.kind === "add" ? "positive" : row.kind === "del" ? "danger" : "muted"
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: picked }}
      accessibilityLabel={`Line ${row.new ?? row.old ?? ""}, ${SPOKEN[row.kind]}: ${row.text}`}
      accessibilityHint="Selects this line to copy"
      onPress={() => onPick?.(row.key)}
      disabled={!onPick}
      style={[styles.line, { backgroundColor: picked ? theme.selection : back }]}
    >
      <Txt as="caption" tone="muted" style={styles.number}>
        {row.old ?? ""}
      </Txt>
      <Txt as="caption" tone="muted" style={styles.number}>
        {row.new ?? ""}
      </Txt>
      <Txt as="code" tone={tone} style={styles.mark}>
        {MARK[row.kind]}
      </Txt>
      <Txt
        as="code"
        numberOfLines={wrap ? undefined : 1}
        style={[{ color: theme.code }, wrap && styles.wrap]}
      >
        {row.text || " "}
      </Txt>
    </Pressable>
  )
})

const styles = StyleSheet.create({
  hunk: { paddingHorizontal: size.gutter, paddingVertical: space.sm },
  line: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingEnd: space.md,
    minHeight: 24,
    direction: "ltr",
  },
  number: { width: 36, textAlign: "right", paddingTop: 3 },
  mark: { width: 20, textAlign: "center" },
  wrap: { flex: 1 },
})
