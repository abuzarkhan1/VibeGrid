import { Bot, CornerDownRight, Send, User, Users } from "lucide-react-native"
import { useState } from "react"
import { StyleSheet, View } from "react-native"
import { explain } from "../api/errors"
import { useBootstrap, useSession, useSubmit, useWritable } from "../app/context"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { ProjectFilter } from "../features/home/ProjectFilter"
import { useRecord } from "../features/home/useRecord"
import { useModelName } from "../features/chat/ModelPicker"
import { crewStatus, crewTree, type Member } from "../features/crew/tree"
import { useNav, useParams } from "../navigation/routes"
import { holds } from "../security/grants"
import { Loaded } from "../app/Loaded"
import {
  Button,
  Choice,
  Detail,
  Empty,
  Field,
  Row,
  Screen,
  Section,
  Sheet,
  size,
  space,
  Txt,
  useFeedback,
  useOverlays,
} from "../ui"

const TASK = 4000

export function Crew() {
  const params = useParams<"Crew">()
  const nav = useNav()
  const session = useSession()
  const bootstrap = useBootstrap()
  const submit = useSubmit()
  const writable = useWritable()
  const feedback = useFeedback()
  const { toast } = useOverlays()
  const crew = useRecord("Crew")
  const [projectId, setProjectId] = useState(params?.projectId)
  const [open, setOpen] = useState<Member | null>(null)
  const model = useModelName(open?.projectIds[0], open?.model)
  const [giving, setGiving] = useState<Member | null>(null)
  const [task, setTask] = useState("")
  const [target, setTarget] = useState("")
  const [busy, setBusy] = useState(false)
  const projects = bootstrap?.projects ?? []
  const names = new Map(projects.map(item => [item.id, item.name]))
  const targets = (member: Member) =>
    projects.filter(item => member.projectIds.includes(item.id) && holds(bootstrap, item.id, "delegate"))

  const delegate = async () => {
    if (!giving || !target) return
    setBusy(true)
    const result = await submit(
      { kind: "delegate", projectId: target, teammateId: giving.id, task: task.trim() },
      projects.find(item => item.id === target)?.revision ?? "0",
    )
    setBusy(false)
    if (result.state === "applied") {
      feedback.confirm()
      toast(`${giving.name} has the task`)
      setGiving(null)
      setTask("")
      void crew.refetch()
    } else
      toast(
        result.state === "unknown"
          ? "Delivery unknown. Check the tasks before you try again."
          : explain(result.code),
      )
  }

  return (
    <View style={styles.fill}>
      <Screen
        title="Crew"
        testID="Screen.30"
        onBack={() => nav.goBack()}
        onRefresh={() => void crew.refetch()}
        refreshing={crew.isRefetching}
        banner={
          <>
            <ConnectionStrip />
            <ProjectFilter value={projectId} onChange={setProjectId} />
          </>
        }
      >
        <Loaded query={crew}>
          {data => {
            const { top, children } = crewTree(data.members, projectId)
            const parents = [...children.keys()]
            return (
              <>
                {top.length ? (
                  <Section title="Members">
                    {top.map(member => (
                      <Row
                        key={member.id}
                        icon={member.kind === "bot" ? Bot : User}
                        title={member.name}
                        detail={[
                          member.role,
                          crewStatus(member.status),
                          member.tasks ? `${member.tasks} open tasks` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                        chevron
                        onPress={() => setOpen(member)}
                      />
                    ))}
                  </Section>
                ) : null}
                {parents.length ? (
                  <Section title="Subagents">
                    {parents.flatMap(parent =>
                      (children.get(parent) ?? []).map(member => (
                        <Row
                          key={member.id}
                          icon={CornerDownRight}
                          title={member.name}
                          detail={[
                            bootstrap?.sessions.find(item => item.id === parent)?.title,
                            crewStatus(member.status),
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                          chevron
                          onPress={() => nav.navigate("Subagent", { memberId: member.id })}
                        />
                      )),
                    )}
                  </Section>
                ) : null}
                {!top.length && !parents.length ? <Empty icon={Users} title="No crew here" /> : null}
              </>
            )
          }}
        </Loaded>
      </Screen>
      <Sheet
        open={!!open}
        onClose={() => setOpen(null)}
        title={open?.name ?? ""}
        footer={
          open?.kind === "teammate" && targets(open).length ? (
            <Button
              label="Give a task"
              icon={Send}
              kind="primary"
              disabled={!writable}
              onPress={() => {
                setGiving(open)
                setTarget(targets(open)[0]?.id ?? "")
                setOpen(null)
              }}
            />
          ) : undefined
        }
      >
        {open ? (
          <View style={styles.sheet}>
            <Detail label="Role" value={open.role || "None"} />
            <Detail label="Status" value={crewStatus(open.status)} />
            {open.model ? <Detail label="Model" value={model ?? open.model} /> : null}
            <Detail
              label="Projects"
              value={open.projectIds.map(id => names.get(id) ?? "Project").join(", ")}
            />
            {open.kind === "bot" ? (
              <Txt tone="muted">Its memory, personality and accounts stay on your computer.</Txt>
            ) : null}
            {open.sessionId && open.projectIds[0] ? (
              <Button
                label="Open its chat"
                onPress={() => {
                  const { sessionId, projectIds } = open
                  setOpen(null)
                  nav.navigate("Thread", {
                    projectId: projectIds[0] as string,
                    sessionId: sessionId as string,
                  })
                }}
              />
            ) : null}
          </View>
        ) : null}
      </Sheet>
      <Sheet
        open={!!giving}
        onClose={() => setGiving(null)}
        title={`Task for ${giving?.name ?? ""}`}
        footer={
          <Button
            label="Send the task"
            kind="primary"
            busy={busy}
            disabled={!writable || !task.trim() || !target}
            onPress={() => void delegate()}
          />
        }
      >
        <View style={styles.sheet}>
          <Field label="Task" value={task} onChangeText={setTask} multiline maxLength={TASK} />
          {giving ? (
            <View style={styles.bleed}>
              <Choice
                label="Project"
                value={target}
                onChange={setTarget}
                options={targets(giving).map(item => ({
                  value: item.id,
                  label: item.name,
                  detail: item.branch,
                }))}
              />
            </View>
          ) : null}
          <Txt as="label" tone="muted">
            {`This starts work on ${session.host.name} and can use your plan. Budget limits set there still apply.`}
          </Txt>
        </View>
      </Sheet>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  sheet: { paddingHorizontal: size.page, gap: space.md },
  bleed: { marginHorizontal: -size.page },
})
