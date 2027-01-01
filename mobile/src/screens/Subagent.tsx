import { CornerDownRight, MessageSquare, Square } from "lucide-react-native"
import { StyleSheet, View } from "react-native"
import { useState } from "react"
import { explain } from "../api/errors"
import { useBootstrap, useGrant, usePorts, useSession, useSubmit, useWritable } from "../app/context"
import { elapsed } from "../features/chat/blocks"
import { useModelName } from "../features/chat/ModelPicker"
import { crewStatus } from "../features/crew/tree"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { useRecord } from "../features/home/useRecord"
import { useNav, useParams } from "../navigation/routes"
import { Loaded } from "../app/Loaded"
import {
  Button,
  Detail,
  Empty,
  Row,
  Screen,
  Section,
  size,
  space,
  StatusPill,
  type RunStatus,
  RUN,
  useOverlays,
} from "../ui"

export function Subagent() {
  const { memberId } = useParams<"Subagent">()
  const nav = useNav()
  const host = useSession().host
  const bootstrap = useBootstrap()
  const submit = useSubmit()
  const writable = useWritable()
  const { clock } = usePorts()
  const { confirm, toast } = useOverlays()
  const crew = useRecord("Crew")
  const [busy, setBusy] = useState(false)
  const member = crew.data?.members.find(item => item.id === memberId)
  const child = bootstrap?.sessions.find(item => item.id === (member?.sessionId ?? memberId))
  const model = useModelName(child?.projectId ?? member?.projectIds[0], member?.model ?? child?.model)
  const parent = bootstrap?.sessions.find(item => item.id === (child?.parentId ?? member?.parentId))
  const canStop = useGrant(child?.projectId, "chat") && !!child?.runId && child.status === "running"
  const kids = crew.data?.members.filter(item => item.parentId === memberId) ?? []

  const stop = async () => {
    if (!child?.runId) return
    const ok = await confirm({
      title: "Stop this subagent?",
      body: "Only this one stops. The chat that started it keeps going.",
      target: member?.name,
      host: host.name,
      action: "Stop",
      danger: true,
    })
    if (!ok) return
    setBusy(true)
    const result = await submit(
      { kind: "stop", projectId: child.projectId, sessionId: child.id, runId: child.runId },
      child.turnRevision,
    )
    setBusy(false)
    if (result.state !== "applied") toast(explain(result.code))
  }

  return (
    <Screen
      title={member?.name ?? "Subagent"}
      subtitle={parent ? `Started by ${parent.title}` : undefined}
      testID="Screen.31"
      onBack={() => nav.goBack()}
      banner={<ConnectionStrip />}
      onRefresh={() => void crew.refetch()}
      refreshing={crew.isRefetching}
      footer={
        canStop ? (
          <Button
            label="Stop this subagent"
            icon={Square}
            kind="danger"
            busy={busy}
            disabled={!writable}
            onPress={() => void stop()}
          />
        ) : undefined
      }
    >
      <Loaded query={crew}>
        {() =>
          !member ? (
            <Empty
              title="This subagent is no longer listed"
              detail="Its work stays in the chat that started it."
            />
          ) : (
            <>
              <View style={styles.facts}>
                {member.status in RUN ? (
                  <StatusPill status={member.status as RunStatus} />
                ) : (
                  <Detail label="Status" value={crewStatus(member.status)} />
                )}
                <Detail label="Current step" value={child?.lastTool ?? "Not reported"} />
                <Detail
                  label="Time"
                  value={
                    child?.startedAt && child.status === "running"
                      ? elapsed(Math.floor((clock.now() - child.startedAt) / 1000))
                      : "Not running"
                  }
                />
                <Detail label="Model" value={model ?? "Not reported"} />
              </View>
              <Section>
                {parent ? (
                  <Row
                    icon={MessageSquare}
                    title={parent.title}
                    detail="The chat that started it"
                    chevron
                    onPress={() =>
                      nav.navigate("Thread", { projectId: parent.projectId, sessionId: parent.id })
                    }
                  />
                ) : null}
                {member.sessionId && member.projectIds[0] ? (
                  <Row
                    icon={MessageSquare}
                    title="Open its messages"
                    chevron
                    onPress={() =>
                      nav.navigate("Thread", {
                        projectId: member.projectIds[0] as string,
                        sessionId: member.sessionId as string,
                      })
                    }
                  />
                ) : null}
              </Section>
              {kids.length ? (
                <Section title="Started by this one">
                  {kids.map(item => (
                    <Row
                      key={item.id}
                      icon={CornerDownRight}
                      title={item.name}
                      detail={crewStatus(item.status)}
                      chevron
                      onPress={() => nav.push("Subagent", { memberId: item.id })}
                    />
                  ))}
                </Section>
              ) : null}
            </>
          )
        }
      </Loaded>
    </Screen>
  )
}

const styles = StyleSheet.create({
  facts: { paddingHorizontal: size.page, paddingBottom: space.lg, gap: space.lg },
})
