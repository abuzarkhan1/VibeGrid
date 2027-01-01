import { History, Workflow } from "lucide-react-native"
import { useState } from "react"
import { StyleSheet, View } from "react-native"
import { useBootstrap, useConnection, usePorts } from "../app/context"
import { ago } from "../features/chat/blocks"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { ProjectFilter } from "../features/home/ProjectFilter"
import { useRecord } from "../features/home/useRecord"
import { useNav, useParams } from "../navigation/routes"
import { when } from "../features/activity/when"
import { Loaded } from "../app/Loaded"
import { Banner, Empty, Row, RUN, type RunStatus, Screen, Section, size, space, Txt } from "../ui"

export function Automations() {
  const params = useParams<"Automations">()
  const nav = useNav()
  const bootstrap = useBootstrap()
  const online = useConnection()?.state === "ready"
  const { clock } = usePorts()
  const [projectId, setProjectId] = useState(params?.projectId)
  const automations = useRecord("Automations")
  const names = new Map(bootstrap?.projects.map(item => [item.id, item.name]))
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return (
    <Screen
      title="Automations"
      testID="Screen.46"
      onBack={() => nav.goBack()}
      onRefresh={() => void automations.refetch()}
      refreshing={automations.isRefetching}
      banner={
        <>
          <ConnectionStrip />
          <ProjectFilter value={projectId} onChange={setProjectId} />
        </>
      }
    >
      <Loaded query={automations}>
        {data => {
          const list = data.automations.filter(item => !projectId || item.projectId === projectId)
          return (
            <>
              {!online ? (
                <Banner
                  title="Your computer is not connected"
                  detail={`This is what it reported ${ago(
                    data.observedAt,
                    clock.now(),
                  )} ago. Schedules only run while it is on.`}
                />
              ) : null}
              {list.map(item => (
                <Section key={item.id} title={names.get(item.projectId) ?? "Project"}>
                  <View style={styles.head}>
                    <Txt as="section">{item.name}</Txt>
                    <Txt tone="muted">{`${item.schedule} (${item.timezone})`}</Txt>
                    <Txt tone={item.enabled ? "text" : "muted"}>
                      {!item.enabled
                        ? "Turned off"
                        : item.nextRunAt
                        ? `Next run ${when(item.nextRunAt, item.timezone)}${
                            zone && zone !== item.timezone
                              ? `, which is ${when(item.nextRunAt, zone)} on this phone`
                              : ""
                          }`
                        : "No next run planned"}
                    </Txt>
                  </View>
                  {item.runs.map(run => {
                    const look = RUN[run.status as RunStatus] ?? RUN.unknown
                    const chat = bootstrap?.sessions.find(entry => entry.id === run.sessionId)
                    return (
                      <Row
                        key={run.id}
                        icon={look.icon}
                        iconTone={look.tone}
                        title={look === RUN.unknown ? run.status : look.label}
                        meta={ago(run.at, clock.now())}
                        chevron={!!chat}
                        onPress={
                          chat
                            ? () => nav.navigate("Thread", { projectId: chat.projectId, sessionId: chat.id })
                            : undefined
                        }
                      />
                    )
                  })}
                  {!item.runs.length ? <Row icon={History} title="It has not run yet" /> : null}
                </Section>
              ))}
              {!list.length ? (
                <Empty icon={Workflow} title="No automations here" detail="Make them on your computer." />
              ) : (
                <Txt as="caption" tone="muted" style={styles.note}>
                  Change them on your computer.
                </Txt>
              )}
            </>
          )
        }}
      </Loaded>
    </Screen>
  )
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: size.gutter, paddingBottom: space.sm, gap: 2 },
  note: { padding: size.page },
})
