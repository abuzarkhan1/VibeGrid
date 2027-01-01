import { ListTodo } from "lucide-react-native"
import { useState } from "react"
import { useBootstrap, usePorts } from "../app/context"
import { groupActivity } from "../features/activity/timeline"
import { ago, elapsed } from "../features/chat/blocks"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { ProjectFilter } from "../features/home/ProjectFilter"
import { Segments } from "../features/home/Tabs"
import { useRecord } from "../features/home/useRecord"
import { useNav } from "../navigation/routes"
import { Loaded } from "../app/Loaded"
import { Empty, IconButton, Pulse, Row, RUN, Screen, Section, size, type RunStatus } from "../ui"

export function AgentActivity() {
  const nav = useNav()
  const bootstrap = useBootstrap()
  const { clock } = usePorts()
  const [state, setState] = useState<"all" | "active" | "finished">("active")
  const [projectId, setProjectId] = useState<string | undefined>()
  const activity = useRecord("Activity")
  const names = new Map(bootstrap?.projects.map(item => [item.id, item.name]))
  const now = clock.now()
  return (
    <Screen
      title="Agent activity"
      testID="Screen.27"
      onBack={() => nav.goBack()}
      trailing={<IconButton icon={ListTodo} label="Tasks" onPress={() => nav.navigate("Tasks")} />}
      onRefresh={() => void activity.refetch()}
      refreshing={activity.isRefetching}
      banner={
        <>
          <ConnectionStrip />
          <Segments
            label="Show"
            value={state}
            onChange={setState}
            options={[
              { value: "active", label: "Working" },
              { value: "finished", label: "Finished" },
              { value: "all", label: "All" },
            ]}
          />
          <ProjectFilter value={projectId} onChange={setProjectId} />
        </>
      }
    >
      <Loaded query={activity}>
        {data => {
          const groups = groupActivity(data.events, { projectId, state })
          return (
            <>
              {groups.map(group => {
                const session = bootstrap?.sessions.find(item => item.id === group.sessionId)
                return (
                  <Section key={group.sessionId} title={names.get(group.projectId) ?? "Project"}>
                    {group.events.slice(0, 6).map((event, at) => {
                      const look = RUN[event.status as RunStatus] ?? RUN.unknown
                      return (
                        <Row
                          key={event.id}
                          icon={look.icon}
                          leading={look.tone === "working" ? <Pulse size={size.icon} /> : undefined}
                          iconTone={look.tone}
                          title={at === 0 ? group.title : event.tool ?? look.label}
                          strong={at === 0}
                          detail={
                            at === 0
                              ? [
                                  event.tool,
                                  event.count && event.count > 1 ? `${event.count} times` : null,
                                  look.label,
                                  session?.providerLabel,
                                  session?.startedAt && session.status === "running"
                                    ? elapsed(Math.floor((now - session.startedAt) / 1000))
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")
                              : event.count && event.count > 1
                              ? `${event.count} times`
                              : undefined
                          }
                          meta={ago(event.at, now)}
                          onPress={() =>
                            nav.navigate("Thread", { projectId: group.projectId, sessionId: group.sessionId })
                          }
                        />
                      )
                    })}
                  </Section>
                )
              })}
              {!groups.length ? (
                <Empty
                  title={state === "active" ? "No agent is working" : "Nothing to show"}
                  action={state === "all" ? undefined : "Show everything"}
                  onAction={() => setState("all")}
                />
              ) : null}
            </>
          )
        }}
      </Loaded>
    </Screen>
  )
}
