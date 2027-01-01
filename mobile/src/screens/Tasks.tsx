import { useState } from "react"
import { StyleSheet, View } from "react-native"
import type { Tasks as TaskList } from "../api/generated/contract"
import { useBootstrap, usePorts } from "../app/context"
import { groupTasks, TASK_LABEL, waitsFor } from "../features/activity/timeline"
import { ago } from "../features/chat/blocks"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { ProjectFilter } from "../features/home/ProjectFilter"
import { useRecord } from "../features/home/useRecord"
import { useNav } from "../navigation/routes"
import { Loaded } from "../app/Loaded"
import { Button, Detail, Empty, Pulse, Row, RUN, Screen, Section, Sheet, size, space, Txt } from "../ui"

type Task = TaskList["tasks"][number]
const LOOK = {
  active: RUN.running,
  stopping: RUN.stopped,
  pending: RUN.queued,
  paused: RUN.idle,
  failed: RUN.failed,
  completed: RUN.completed,
} as const

export function Tasks() {
  const nav = useNav()
  const bootstrap = useBootstrap()
  const { clock } = usePorts()
  const tasks = useRecord("Tasks")
  const [projectId, setProjectId] = useState<string | undefined>()
  const [open, setOpen] = useState<Task | null>(null)
  const names = new Map(bootstrap?.projects.map(item => [item.id, item.name]))
  const waits = open ? waitsFor(open, tasks.data?.tasks ?? []) : []
  const { sessionId } = open ?? {}
  return (
    <View style={styles.fill}>
      <Screen
        title="Tasks"
        testID="Screen.32"
        onBack={() => nav.goBack()}
        onRefresh={() => void tasks.refetch()}
        refreshing={tasks.isRefetching}
        banner={
          <>
            <ConnectionStrip />
            <ProjectFilter value={projectId} onChange={setProjectId} />
          </>
        }
      >
        <Loaded query={tasks}>
          {data => {
            const groups = groupTasks(data.tasks, projectId)
            return (
              <>
                {groups.map(group => (
                  <Section key={group.status} title={`${TASK_LABEL[group.status]} · ${group.tasks.length}`}>
                    {group.tasks.map(task => (
                      <Row
                        key={task.id}
                        icon={LOOK[task.status].icon}
                        leading={
                          LOOK[task.status].tone === "working" ? <Pulse size={size.icon} /> : undefined
                        }
                        iconTone={LOOK[task.status].tone}
                        title={task.title}
                        lines={2}
                        detail={[names.get(task.projectId), task.owner].filter(Boolean).join(" · ")}
                        meta={task.at ? ago(task.at, clock.now()) : undefined}
                        onPress={() => setOpen(task)}
                      />
                    ))}
                  </Section>
                ))}
                {!groups.length ? <Empty title="No tasks here" /> : null}
              </>
            )
          }}
        </Loaded>
      </Screen>
      <Sheet
        open={!!open}
        onClose={() => setOpen(null)}
        title="Task"
        footer={
          open && sessionId ? (
            <Button
              label="Open the chat"
              kind="primary"
              onPress={() => {
                setOpen(null)
                nav.navigate("Thread", { projectId: open.projectId, sessionId })
              }}
            />
          ) : undefined
        }
      >
        {open ? (
          <View style={styles.sheet}>
            <Txt as="section">{open.title}</Txt>
            <Detail label="State" value={TASK_LABEL[open.status]} />
            <Detail label="Project" value={names.get(open.projectId) ?? "Not available"} />
            {open.owner ? <Detail label="Owner" value={open.owner} /> : null}
            {waits.length ? <Detail label="Waiting for" value={waits.join("\n")} /> : null}
            {open.status === "stopping" ? (
              <Txt tone="muted">A stop was asked for. It has not stopped yet.</Txt>
            ) : null}
            {open.status === "failed" ? (
              <Txt tone="muted">Retry it from its chat or on your computer.</Txt>
            ) : null}
          </View>
        ) : null}
      </Sheet>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  sheet: { paddingHorizontal: size.page, gap: space.md },
})
