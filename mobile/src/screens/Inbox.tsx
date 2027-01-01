import { CheckCircle2, CircleHelp, Inbox as Tray, ShieldAlert } from "lucide-react-native"
import { useEffect, useState } from "react"
import { Pressable, StyleSheet, View } from "react-native"
import Animated from "react-native-reanimated"
import { useStore } from "zustand"
import type { Pending } from "../api/generated/contract"
import { useBootstrap, usePorts, useSession } from "../app/context"
import { ago } from "../features/chat/blocks"
import { DecisionActions, DecisionDetail } from "../features/chat/Decision"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { Segments } from "../features/home/Tabs"
import { useRefresh } from "../features/home/useRefresh"
import { useNav, useParams } from "../navigation/routes"
import {
  Button,
  Collapse,
  Empty,
  radius,
  Row,
  Screen,
  Section,
  shuffle,
  size,
  Skeleton,
  space,
  Turn,
  Txt,
  useLook,
  vanish,
} from "../ui"

function RequestCard({ entry, open, onToggle }: { entry: Pending; open: boolean; onToggle: () => void }) {
  const { theme, reduced } = useLook()
  const bootstrap = useBootstrap()
  const { clock } = usePorts()
  const nav = useNav()
  const project = bootstrap?.projects.find(item => item.id === entry.projectId)
  const chat = bootstrap?.sessions.find(item => item.id === entry.sessionId)
  const asks = entry.kind === "question"
  const Icon = asks ? CircleHelp : ShieldAlert
  return (
    <Animated.View
      layout={shuffle(reduced)}
      exiting={vanish(reduced)}
      style={[styles.card, { backgroundColor: theme.card }]}
      testID={`Inbox.${entry.id}`}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${entry.title}, ${project?.name ?? "project"}, ${chat?.title ?? "chat"}`}
        onPress={onToggle}
        style={styles.head}
      >
        <Icon size={20} color={asks ? theme.asking : theme.attention} />
        <View style={styles.text}>
          {open ? null : <Txt strong>{entry.title}</Txt>}
          <Txt as="label" tone="muted" numberOfLines={1}>
            {[project?.name, chat?.title].filter(Boolean).join(" · ")}
          </Txt>
        </View>
        <Txt as="caption" tone="muted">
          {ago(entry.createdAt, clock.now())}
        </Txt>
        <Turn open={open} />
      </Pressable>
      <Collapse open={open}>
        <View style={styles.body}>
          <DecisionDetail entry={entry} />
          <DecisionActions entry={entry} />
          <Button
            label="Open the chat"
            kind="ghost"
            onPress={() => nav.navigate("Thread", { projectId: entry.projectId, sessionId: entry.sessionId })}
          />
        </View>
      </Collapse>
    </Animated.View>
  )
}

export function Inbox() {
  const params = useParams<"InboxRoot">()
  const nav = useNav()
  const session = useSession()
  const bootstrap = useBootstrap()
  const { clock } = usePorts()
  const resolved = useStore(session.resolved, view => view.items)
  const [tab, setTab] = useState<"pending" | "resolved">("pending")
  const [open, setOpen] = useState<string | null>(null)
  const { refreshing, onRefresh } = useRefresh()
  const pending = [...(bootstrap?.pending ?? [])].sort((one, two) => one.createdAt - two.createdAt)
  const wanted = params?.decisionId

  useEffect(() => {
    if (!wanted) return
    setTab("pending")
    setOpen(wanted)
    nav.setParams({ decisionId: undefined } as never)
  }, [wanted, nav])

  const shown = open ?? pending[0]?.id
  return (
    <Screen
      title="Inbox"
      testID="Screen.10"
      onRefresh={onRefresh}
      refreshing={refreshing}
      banner={
        <>
          <ConnectionStrip />
          <Segments
            label="Requests"
            value={tab}
            onChange={setTab}
            options={[
              { value: "pending", label: pending.length ? `Pending ${pending.length}` : "Pending" },
              { value: "resolved", label: "Resolved" },
            ]}
          />
        </>
      }
    >
      {!bootstrap ? (
        <Skeleton rows={3} />
      ) : tab === "pending" ? (
        pending.length ? (
          <View style={styles.list}>
            {pending.map(entry => (
              <RequestCard
                key={entry.id}
                entry={entry}
                open={shown === entry.id}
                onToggle={() => setOpen(shown === entry.id ? "" : entry.id)}
              />
            ))}
          </View>
        ) : (
          <Empty icon={Tray} title="All caught up" />
        )
      ) : resolved.length ? (
        <Section>
          {resolved.map(item => (
            <Row
              key={`${item.id}-${item.at}`}
              icon={CheckCircle2}
              title={item.title}
              detail={item.outcome}
              meta={ago(item.at, clock.now())}
              onPress={() => nav.navigate("Thread", { projectId: item.projectId, sessionId: item.sessionId })}
            />
          ))}
        </Section>
      ) : (
        <Empty icon={CheckCircle2} title="Nothing answered yet" />
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: size.page, gap: space.md },
  card: { borderRadius: radius.group, overflow: "hidden" },
  head: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: size.banner,
    padding: space.lg,
  },
  text: { flex: 1, gap: 2 },
  body: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.md },
})
