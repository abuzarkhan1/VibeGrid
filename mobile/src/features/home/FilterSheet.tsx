import { StyleSheet, View } from "react-native"
import { useBootstrap } from "../../app/context"
import { Button, Choice, Section, Sheet, space, ToggleRow } from "../../ui"
import { type Filters, NO_FILTERS } from "./group"

export type HomeFilters = Filters & { projectId: string }
export const ALL: HomeFilters = { ...NO_FILTERS, projectId: "" }

export function FilterSheet({
  open,
  value,
  onChange,
  onClose,
}: {
  open: boolean
  value: HomeFilters
  onChange: (value: HomeFilters) => void
  onClose: () => void
}) {
  const projects = useBootstrap()?.projects ?? []
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Filter chats"
      footer={<Button label="Show every chat" onPress={() => onChange(ALL)} />}
    >
      <View style={styles.stack}>
        <Section title="Status">
          <Choice
            label="Status"
            value={value.status}
            options={[
              { value: "all", label: "Any status" },
              { value: "active", label: "Working" },
              { value: "completed", label: "Done" },
              { value: "failed", label: "Failed" },
            ]}
            onChange={status => onChange({ ...value, status })}
          />
        </Section>
        <Section title="Project">
          <Choice
            label="Project"
            value={value.projectId}
            options={[
              { value: "", label: "All projects" },
              ...projects.map(item => ({ value: item.id, label: item.name, detail: item.branch })),
            ]}
            onChange={projectId => onChange({ ...value, projectId })}
          />
        </Section>
        <Section>
          <ToggleRow
            title="Unread only"
            value={value.unread}
            onChange={unread => onChange({ ...value, unread })}
          />
        </Section>
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({ stack: { paddingTop: space.sm } })
