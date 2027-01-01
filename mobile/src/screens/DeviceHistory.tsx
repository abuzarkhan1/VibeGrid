import { CircleAlert, CircleCheck } from "lucide-react-native"
import { useState } from "react"
import { StyleSheet, View } from "react-native"
import { keys } from "../api/connection"
import type { History } from "../api/generated/contract"
import { useBootstrap, usePorts, useRead, useSession } from "../app/context"
import { when } from "../features/activity/when"
import { ago } from "../features/chat/blocks"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { Segments } from "../features/home/Tabs"
import { filterHistory, type HistoryFilter, operationLabel, refused } from "../features/settings/history"
import { useNav } from "../navigation/routes"
import { Loaded } from "../app/Loaded"
import { Detail, Empty, Row, Screen, Section, Sheet, size, space, Txt } from "../ui"

export function DeviceHistory() {
  const nav = useNav()
  const session = useSession()
  const bootstrap = useBootstrap()
  const { clock } = usePorts()
  const [filter, setFilter] = useState<HistoryFilter>("all")
  const [open, setOpen] = useState<History["events"][number] | null>(null)
  const history = useRead("History", keys.records(session.host.hostId, "history"), "/devices/self/history")
  const names = new Map(bootstrap?.projects.map(item => [item.id, item.name]))
  return (
    <View style={styles.fill}>
      <Screen
        title="History of this phone"
        testID="Screen.43"
        onBack={() => nav.goBack()}
        onRefresh={() => void history.refetch()}
        refreshing={history.isRefetching}
        banner={
          <>
            <ConnectionStrip />
            <Segments
              label="Show"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: "All" },
                { value: "access", label: "Access" },
                { value: "refused", label: "Refused" },
              ]}
            />
          </>
        }
      >
        <Loaded query={history}>
          {data => {
            const events = filterHistory(data.events, filter)
            return (
              <Section>
                {events.map((event, at) => (
                  <Row
                    key={`${event.at}-${event.operation}-${at}`}
                    icon={refused(event.result) ? CircleAlert : CircleCheck}
                    iconTone={refused(event.result) ? "attention" : "positive"}
                    title={operationLabel(event.operation)}
                    detail={[
                      event.projectId ? names.get(event.projectId) : null,
                      refused(event.result) ? "Refused" : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    meta={ago(event.at, clock.now())}
                    onPress={() => setOpen(event)}
                  />
                ))}
                {!events.length ? <Empty title="Nothing here" /> : null}
                <Txt as="caption" tone="muted" style={styles.note}>
                  Kept on your computer, without message text.
                </Txt>
              </Section>
            )
          }}
        </Loaded>
      </Screen>
      <Sheet open={!!open} onClose={() => setOpen(null)} title={open ? operationLabel(open.operation) : ""}>
        {open ? (
          <View style={styles.sheet}>
            <Detail label="When" value={when(open.at)} />
            <Detail label="Result" value={open.result.replace(/_/g, " ")} />
            {open.projectId ? (
              <Detail label="Project" value={names.get(open.projectId) ?? "No longer shared"} />
            ) : null}
          </View>
        ) : null}
      </Sheet>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  note: { padding: size.gutter },
  sheet: { paddingHorizontal: size.page, gap: space.md },
})
