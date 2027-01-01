import { Bookmark as Mark, BookmarkX, Bookmark as Ribbon } from "lucide-react-native"
import { useStore } from "zustand"
import { useBootstrap, usePorts, useSession } from "../app/context"
import type { Block } from "../api/generated/contract"
import { ago } from "../features/chat/blocks"
import { useCached } from "../features/chat/useTranscript"
import { useNav } from "../navigation/routes"
import type { Bookmark } from "../state/bookmarks"
import { Empty, IconButton, Row, Screen, Section, useOverlays } from "../ui"

const WHO: Partial<Record<Block["role"], string>> = {
  user: "Your message",
  assistant: "Agent’s message",
  plan: "Plan",
}

function Saved({ item }: { item: Bookmark }) {
  const nav = useNav()
  const session = useSession()
  const { clock } = usePorts()
  const { toast } = useOverlays()
  const block = useCached(item.sessionId, item.blockId)
  return (
    <Row
      icon={Mark}
      title={block?.text.trim() || "Saved message"}
      lines={2}
      detail={block ? WHO[block.role] : "Open the chat to load it"}
      meta={ago(item.at, clock.now())}
      onPress={() =>
        nav.navigate("Thread", {
          projectId: item.projectId,
          sessionId: item.sessionId,
          blockId: item.blockId,
        })
      }
      control={
        <IconButton
          icon={BookmarkX}
          label="Remove bookmark"
          tone="muted"
          onPress={() => {
            session.bookmarks.toggle(item)
            toast({
              text: "Bookmark removed",
              action: "Undo",
              onAction: () => session.bookmarks.toggle(item),
            })
          }}
        />
      }
    />
  )
}

export function Bookmarks() {
  const nav = useNav()
  const session = useSession()
  const bootstrap = useBootstrap()
  const bookmarks = useStore(session.bookmarks.store, view => view.bookmarks)
  const groups = new Map<string, Bookmark[]>()
  for (const item of bookmarks) groups.set(item.sessionId, [...(groups.get(item.sessionId) ?? []), item])
  return (
    <Screen title="Bookmarks" testID="Screen.38" onBack={() => nav.goBack()}>
      {[...groups].map(([sessionId, items]) => {
        const chat = bootstrap?.sessions.find(item => item.id === sessionId)
        const project = bootstrap?.projects.find(item => item.id === items[0]?.projectId)
        return (
          <Section key={sessionId} title={[project?.name, chat?.title ?? "Chat"].filter(Boolean).join(" · ")}>
            {items.map(item => (
              <Saved key={item.blockId} item={item} />
            ))}
          </Section>
        )
      })}
      {!bookmarks.length ? (
        <Empty icon={Ribbon} title="No bookmarks yet" detail="Hold a message to bookmark it." />
      ) : null}
    </Screen>
  )
}
