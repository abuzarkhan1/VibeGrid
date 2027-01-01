import { Archive, ArchiveRestore, Trash2 } from "lucide-react-native"
import { useState } from "react"
import { StyleSheet, View } from "react-native"
import { explain } from "../api/errors"
import type { Session } from "../api/generated/contract"
import { useBootstrap, useGrant, usePorts, useSubmit, useWritable } from "../app/context"
import { ago } from "../features/chat/blocks"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { ProjectFilter } from "../features/home/ProjectFilter"
import { Segments } from "../features/home/Tabs"
import { useSessions } from "../features/home/useSessions"
import { useNav, useParams } from "../navigation/routes"
import { Loaded } from "../app/Loaded"
import {
  Button,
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
  useOverlays,
} from "../ui"

const DAY = 86400000
type Age = "any" | "week" | "month"
const LIMIT: Record<Age, number> = { any: Infinity, week: 7 * DAY, month: 30 * DAY }

export function Archived() {
  const params = useParams<"Archived">()
  const nav = useNav()
  const bootstrap = useBootstrap()
  const submit = useSubmit()
  const writable = useWritable()
  const { clock } = usePorts()
  const { toast } = useOverlays()
  const [picked, setPicked] = useState(params?.projectId)
  const [text, setText] = useState("")
  const [age, setAge] = useState<Age>("any")
  const [open, setOpen] = useState<Session | null>(null)
  const [typed, setTyped] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const projectId = picked ?? bootstrap?.projects[0]?.id
  const manage = useGrant(projectId, "manage")
  const query = useSessions(projectId, true)
  const wanted = text.trim().toLowerCase()
  const now = clock.now()
  const list = query.sessions.filter(
    item => item.title.toLowerCase().includes(wanted) && now - item.updatedAt <= LIMIT[age],
  )
  const close = () => {
    setOpen(null)
    setTyped(null)
  }
  const act = async (kind: "restoreSession" | "deleteSession") => {
    if (!open) return
    setBusy(true)
    const result = await submit(
      {
        kind,
        projectId: open.projectId,
        sessionId: open.id,
        ...(kind === "deleteSession" ? { confirmTitle: open.title } : {}),
      } as Parameters<typeof submit>[0],
      open.turnRevision,
    )
    setBusy(false)
    if (result.state === "applied") {
      toast(kind === "deleteSession" ? "Deleted" : "Restored to its project")
      close()
      void query.refetch()
    } else
      toast(
        result.state === "unknown" ? "Check on your computer whether this finished." : explain(result.code),
      )
  }
  return (
    <View style={styles.fill}>
      <Screen
        title="Archived chats"
        testID="Screen.37"
        onBack={() => nav.goBack()}
        onRefresh={() => void query.refetch()}
        refreshing={query.isRefetching}
        banner={
          <>
            <ConnectionStrip />
            <ProjectFilter
              required
              value={projectId}
              onChange={id => setPicked(id ?? bootstrap?.projects[0]?.id)}
            />
            <Segments
              label="Last used"
              value={age}
              onChange={setAge}
              options={[
                { value: "any", label: "Any time" },
                { value: "week", label: "Last week" },
                { value: "month", label: "Last month" },
              ]}
            />
          </>
        }
      >
        <View style={styles.search}>
          <Field label="Search by name" value={text} onChangeText={setText} autoCorrect={false} />
        </View>
        <Loaded query={query}>
          {() => (
            <Section>
              {list.map(item => (
                <Row
                  key={item.id}
                  icon={Archive}
                  title={item.title}
                  detail={item.providerLabel}
                  meta={ago(item.updatedAt, now)}
                  onPress={() => setOpen(item)}
                />
              ))}
              {!list.length ? (
                <Empty
                  title={wanted || age !== "any" ? "No archived chat matches" : "Nothing is archived here"}
                  detail={query.hasNextPage ? "There are more to load." : undefined}
                />
              ) : null}
              {query.hasNextPage ? (
                <Button
                  label="Load more"
                  busy={query.isFetchingNextPage}
                  onPress={() => void query.fetchNextPage()}
                />
              ) : null}
            </Section>
          )}
        </Loaded>
      </Screen>
      <Sheet
        open={!!open}
        onClose={close}
        title={typed === null ? open?.title ?? "" : "Delete this chat?"}
        footer={
          open && typed !== null ? (
            <Button
              label="Ask your computer to delete it"
              kind="danger"
              busy={busy}
              disabled={typed.trim() !== open.title || !writable}
              onPress={() => void act("deleteSession")}
            />
          ) : (
            <Button
              label="Restore"
              icon={ArchiveRestore}
              kind="primary"
              busy={busy}
              disabled={!manage || !writable}
              reason={manage ? "Your computer is not connected." : "Allow Manage chats on your computer."}
              onPress={() => void act("restoreSession")}
            />
          )
        }
      >
        {open && typed === null ? (
          <>
            <Row
              title="Read it"
              chevron
              onPress={() => {
                const { projectId: project, id } = open
                close()
                nav.navigate("Thread", { projectId: project, sessionId: id })
              }}
            />
            <Row
              icon={Trash2}
              iconTone="danger"
              title="Delete"
              disabled={!manage || !writable}
              onPress={() => setTyped("")}
            />
          </>
        ) : null}
        {open && typed !== null ? (
          <View style={styles.sheet}>
            <Txt>
              The messages can not be brought back. Your computer asks for a confirmation too. Someone needs
              to be there within a minute.
            </Txt>
            <Detail label="Name" value={open.title} />
            <Field
              label="Type the name to continue"
              value={typed}
              onChangeText={setTyped}
              autoCorrect={false}
            />
          </View>
        ) : null}
      </Sheet>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  search: { paddingHorizontal: size.page, paddingVertical: space.sm },
  sheet: { paddingHorizontal: size.page, gap: space.md },
})
