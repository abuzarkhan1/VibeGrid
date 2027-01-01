import { Pressable, ScrollView, StyleSheet } from "react-native"
import { useBootstrap } from "../../app/context"
import { radius, size, space, Txt, useLook } from "../../ui"

export function ProjectFilter({
  value,
  onChange,
  required,
}: {
  value?: string
  onChange: (id?: string) => void
  required?: boolean
}) {
  const { theme } = useLook()
  const projects = useBootstrap()?.projects ?? []
  if (projects.length < 2) return null
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.bar}
      contentContainerStyle={styles.row}
      accessibilityLabel="Project"
    >
      {[...(required ? [] : [{ id: undefined, name: "All projects" }]), ...projects].map(item => {
        const on = item.id === value
        return (
          <Pressable
            key={item.id ?? "all"}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            hitSlop={6}
            onPress={() => onChange(item.id)}
            style={[styles.chip, { backgroundColor: on ? theme.prominent : theme.raised }]}
          >
            <Txt as="button" numberOfLines={1} style={{ color: on ? theme.onProminent : theme.text }}>
              {item.name}
            </Txt>
          </Pressable>
        )
      })}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  bar: { flexGrow: 0, flexShrink: 0 },
  row: { gap: space.sm, paddingHorizontal: size.page, paddingTop: space.sm, paddingBottom: space.md },
  chip: {
    borderRadius: radius.control,
    paddingHorizontal: space.md,
    minHeight: 36,
    justifyContent: "center",
  },
})
