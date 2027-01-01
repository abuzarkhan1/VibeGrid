import { Activity, FileText, Paperclip, Trash2 } from "lucide-react-native"
import { useCallback, useEffect, useState } from "react"
import { StyleSheet } from "react-native"
import { useStore } from "zustand"
import { useApp, useBootstrap, usePorts, useSession } from "../app/context"
import { ago } from "../features/chat/blocks"
import { bytes } from "../features/files/text"
import { useNav } from "../navigation/routes"
import { Button, IconButton, Row, Screen, Section, size, Txt, useOverlays } from "../ui"

export function StorageCache() {
  const nav = useNav()
  const app = useApp()
  const session = useSession()
  const bootstrap = useBootstrap()
  const { vault, picker, clock } = usePorts()
  const { confirm, toast } = useOverlays()
  const drafts = useStore(session.drafts.store, view => view.drafts)
  const uploads = useStore(session.uploads.store, view => view.uploads)
  const [sizes, setSizes] = useState<{ drafts: number; files: number } | null>(null)
  const [events, setEvents] = useState(() => app.log.recent().length)

  const measure = useCallback(async () => {
    await session.drafts.flush()
    const [text, files] = await Promise.all([
      vault.size(`drafts/${session.host.hostId}`).catch(() => 0),
      picker.size().catch(() => 0),
    ])
    setSizes({ drafts: text, files })
  }, [picker, session, vault])
  useEffect(() => void measure(), [measure, uploads.length])

  const place = (key: string) => {
    if (key.startsWith("new:")) {
      const name = bootstrap?.projects.find(item => item.id === key.slice(4))?.name
      return name ? `New chat in ${name}` : "New chat"
    }
    return bootstrap?.sessions.find(item => item.id === key)?.title ?? "A chat that is not loaded"
  }
  const list = Object.entries(drafts).filter(([, draft]) => draft.text)
  return (
    <Screen title="Storage" testID="Screen.44" onBack={() => nav.goBack()}>
      <Txt tone="muted" style={styles.note}>
        Chats and files stay on your computer. What is kept here is encrypted.
      </Txt>
      <Section title={`Unsent drafts${sizes && list.length ? ` · ${bytes(sizes.drafts)}` : ""}`}>
        {list.map(([key, draft]) => (
          <Row
            key={key}
            icon={FileText}
            title={draft.text}
            detail={`${place(key)} · ${ago(draft.at, clock.now())}`}
            control={
              <IconButton
                icon={Trash2}
                label={`Delete the draft for ${place(key)}`}
                tone="muted"
                onPress={async () => {
                  const ok = await confirm({
                    title: "Delete this draft?",
                    body: draft.text.length > 400 ? `${draft.text.slice(0, 400)}…` : draft.text,
                    target: place(key),
                    action: "Delete",
                    danger: true,
                  })
                  if (!ok) return
                  session.uploads.clear(key)
                  session.drafts.discard(key)
                  await measure()
                }}
              />
            }
          />
        ))}
        {!list.length ? <Row icon={FileText} title="No drafts" detail="Deleted after a day" /> : null}
      </Section>
      <Section title="Waiting attachments">
        <Row
          icon={Paperclip}
          title={sizes ? bytes(sizes.files) : "Measuring"}
          detailLines={5}
          detail={`${uploads.length} attached`}
          control={
            <Button
              label="Clear"
              kind="ghost"
              disabled={!uploads.length && !sizes?.files}
              onPress={async () => {
                const ok = await confirm({
                  title: "Remove all waiting attachments?",
                  body: `${uploads.length} attachments are taken off their drafts. The originals on this phone stay.`,
                  action: "Remove",
                  danger: true,
                })
                if (!ok) return
                session.uploads.clear()
                await picker.releaseAll().catch(() => undefined)
                await measure()
              }}
            />
          }
        />
      </Section>
      <Section title="Diagnostics">
        <Row
          icon={Activity}
          title={`${events} entries`}
          detailLines={5}
          detail="Gone when the app closes"
          control={
            <Button
              label="Clear"
              kind="ghost"
              disabled={!events}
              onPress={() => {
                app.log.clear()
                setEvents(0)
                toast("Cleared")
              }}
            />
          }
        />
      </Section>
    </Screen>
  )
}

const styles = StyleSheet.create({ note: { padding: size.page } })
