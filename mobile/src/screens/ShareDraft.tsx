import { FileText, Laptop, MessageSquare, MessageSquarePlus } from "lucide-react-native"
import { useState } from "react"
import { StyleSheet, View } from "react-native"
import { useStore } from "zustand"
import { refusal } from "../api/uploads"
import { useApp, useBootstrap, useSession } from "../app/context"
import { useCatalog } from "../features/chat/ModelPicker"
import { bytes } from "../features/files/text"
import { byActivity } from "../features/home/group"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { ProjectFilter } from "../features/home/ProjectFilter"
import { useNav } from "../navigation/routes"
import { holds } from "../security/grants"
import { draftKey } from "../state/composer"
import { Banner, Button, Empty, Row, Screen, Section, size, space, Txt } from "../ui"

const TEXT = 100_000
const FALLBACK = { attachments: 4, fileBytes: 10 * 1024 * 1024, turnBytes: 20 * 1024 * 1024 }

export function ShareDraft() {
  const nav = useNav()
  const app = useApp()
  const session = useSession()
  const bootstrap = useBootstrap()
  const shared = useStore(app.shared, view => view.value)
  const projects = bootstrap?.projects.filter(item => holds(bootstrap, item.id, "chat")) ?? []
  const [picked, setPicked] = useState<string | undefined>()
  const projectId = picked ?? projects[0]?.id
  const project = projects.find(item => item.id === projectId)
  const limits = useCatalog(projectId).data?.limits ?? FALLBACK
  const [problems, setProblems] = useState<string[]>([])
  const chats =
    bootstrap?.sessions
      .filter(item => item.projectId === projectId && !item.archived)
      .sort(byActivity)
      .slice(0, 12) ?? []

  const discard = () => {
    for (const file of shared?.files ?? []) void app.ports.picker.release(file.id).catch(() => undefined)
    app.shared.setState({ value: null })
    nav.goBack()
  }
  const place = (sessionId?: string) => {
    if (!shared || !projectId) return
    const key = draftKey(projectId, sessionId)
    const existing = session.uploads.of(key)
    const refused: string[] = []
    if (shared.files.length && !holds(bootstrap, projectId, "attach")) {
      setProblems(["Allow attachments for this project on your computer."])
      return
    }
    const accepted: typeof shared.files = []
    for (const file of shared.files) {
      const queued = accepted.map(item => ({
        id: item.id,
        draftKey: key,
        projectId,
        file: item,
        state: "waiting" as const,
        sent: 0,
      }))
      const problem = refusal(file, [...existing, ...queued], limits)
      if (problem) refused.push(problem)
      else accepted.push(file)
    }
    if (refused.length && !problems.length) {
      setProblems(refused)
      return
    }
    if (accepted.length) session.uploads.add(key, projectId, accepted)
    const { text } = session.drafts.draft(key)
    const added = shared.text.slice(0, TEXT)
    if (added) session.drafts.change(key, { text: text ? `${text}\n\n${added}` : added })
    app.shared.setState({ value: null })
    if (sessionId) nav.replace("Thread", { projectId, sessionId })
    else nav.replace("NewChat", { projectId })
  }

  if (!shared) {
    return (
      <Screen title="Shared with VibeGrid" onBack={() => nav.goBack()} testID="ShareDraft">
        <Empty title="Nothing is waiting to be added" />
      </Screen>
    )
  }
  return (
    <Screen
      title="Add to a chat"
      testID="ShareDraft"
      onBack={discard}
      banner={
        <>
          <ConnectionStrip />
          <ProjectFilter required value={projectId} onChange={id => setPicked(id ?? projects[0]?.id)} />
        </>
      }
      footer={<Button label="Discard" kind="ghost" onPress={discard} />}
    >
      {problems.length ? (
        <Banner
          tone="attention"
          title="Some of it can not be added"
          detail={`${problems.join(" ")} Choose a chat again to add the rest.`}
        />
      ) : null}
      <Section title="From another app">
        {shared.text ? (
          <View style={styles.text}>
            <Txt numberOfLines={6}>{shared.text}</Txt>
          </View>
        ) : null}
        {shared.files.map(file => (
          <Row key={file.id} icon={FileText} title={file.name} detail={bytes(file.size)} />
        ))}
      </Section>
      <Section title="Goes to">
        <Row
          icon={Laptop}
          title={session.host.name}
          detail={project ? `${project.name}${project.branch ? ` · ${project.branch}` : ""}` : undefined}
        />
        {project ? (
          <>
            <Row icon={MessageSquarePlus} title="A new chat" chevron onPress={() => place()} />
            {chats.map(item => (
              <Row
                key={item.id}
                icon={MessageSquare}
                title={item.title}
                detail={item.providerLabel}
                chevron
                onPress={() => place(item.id)}
              />
            ))}
          </>
        ) : bootstrap ? (
          <Empty title="This phone can not write to any project" detail="Allow Chat on your computer." />
        ) : null}
      </Section>
      <Txt as="label" tone="muted" style={styles.text}>
        Saved as a draft. You press Send.
      </Txt>
    </Screen>
  )
}

const styles = StyleSheet.create({ text: { paddingHorizontal: size.gutter, paddingVertical: space.sm } })
