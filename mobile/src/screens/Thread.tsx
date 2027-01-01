import { ChevronDown, MoreVertical, MessageSquare } from "lucide-react-native"
import { type ComponentProps, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { KeyboardAvoidingView, Pressable, StyleSheet } from "react-native"
import { describe, explain } from "../api/errors"
import type { Block, Session } from "../api/generated/contract"
import { useBootstrap, useGrant, useSession, useSubmit } from "../app/context"
import { Composer } from "../features/chat/Composer"
import type { MessageHandlers } from "../features/chat/Message"
import { MessageMenu } from "../features/chat/MessageMenu"
import { useCatalog, useModelName } from "../features/chat/ModelPicker"
import { RequestCard } from "../features/chat/RequestCard"
import { ToolSheet } from "../features/chat/ToolRow"
import { Transcript, type TranscriptRef } from "../features/chat/Transcript"
import { contextWarning, tokens } from "../features/chat/blocks"
import { QueueTray } from "../features/chat/Trays"
import { useSend } from "../features/chat/useSend"
import { useTranscript } from "../features/chat/useTranscript"
import { WorkingPill } from "../features/chat/WorkingPill"
import { ChatList } from "../features/home/ChatList"
import { MasterDetail } from "../navigation/MasterDetail"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { useNav, useParams } from "../navigation/routes"
import { Banner, Empty, Header, IconButton, Skeleton, Txt, useBack, useLook, useOverlays } from "../ui"

function Dock({
  session,
  onSent,
  ...rest
}: Omit<
  ComponentProps<typeof Composer>,
  "testPrefix" | "draftKey" | "projectId" | "sending" | "onSend" | "onSteer"
> & { session: Session; onSent: () => void }) {
  const sending = useSend(session.id)
  return (
    <Composer
      {...rest}
      testPrefix="Thread"
      draftKey={session.id}
      projectId={session.projectId}
      sending={sending}
      onSend={() => {
        void sending.send(session)
        onSent()
      }}
      onSteer={() => void sending.steer(session)}
    />
  )
}

export function ThreadPane({
  projectId,
  sessionId,
  blockId,
  onBack,
}: {
  projectId: string
  sessionId: string
  blockId?: string
  onBack?: () => void
}) {
  const { theme } = useLook()
  const session = useSession()
  const bootstrap = useBootstrap()
  const nav = useNav()
  const submit = useSubmit()
  const { confirm, toast } = useOverlays()
  const transcript = useTranscript(sessionId)
  const catalog = useCatalog(projectId)
  const list = useRef<TranscriptRef>(null)
  const { loadOlder } = transcript
  const older = useCallback(() => void loadOlder(), [loadOlder])
  const [tool, setTool] = useState<Block | null>(null)
  const [menu, setMenu] = useState<Block | null>(null)
  const [stopping, setStopping] = useState(false)
  const chat = useGrant(projectId, "chat")
  const attach = useGrant(projectId, "attach")
  const page = transcript.page.data
  const live = bootstrap?.sessions.find(item => item.id === sessionId) ?? page?.session
  const project = bootstrap?.projects.find(item => item.id === projectId)
  const requests = bootstrap?.pending.filter(item => item.sessionId === sessionId) ?? []
  const request = requests[0]
  const running = live?.status === "running" || live?.status === "waiting"
  const model = useModelName(projectId, live?.model)
  const provider = catalog.data?.providers.find(item => item.id === live?.provider)
  const operations = useMemo(() => {
    const allowed = catalog.data?.operations ?? []
    const own = new Set(provider?.operations ?? allowed)
    const everyProvider = new Set(["send", "stop", "steer", "fork", "regenerate", "compact", "create"])
    return allowed.filter(name => !everyProvider.has(name) || own.has(name))
  }, [catalog.data, provider])

  useBack(() => {
    if (!onBack) return false
    onBack()
    return true
  }, !!onBack && !tool && !menu)

  const handlers = useMemo<MessageHandlers>(
    () => ({
      onMenu: setMenu,
      onTool: setTool,
      onAttachment: (block, resourceId, picture) =>
        picture
          ? nav.navigate("ImageViewer", { projectId, sessionId, resourceId, blockId: block.id })
          : nav.navigate("ArtifactViewer", { projectId, sessionId, blockId: block.id, resourceId }),
    }),
    [nav, projectId, sessionId],
  )

  const stop = useCallback(async () => {
    if (!live?.runId) return
    const ok = await confirm({
      title: "Stop this agent?",
      body: "Work that is already saved stays. Queued messages wait until you resume them.",
      target: live.title,
      host: session.host.name,
      action: "Stop",
      danger: true,
    })
    if (!ok) return
    setStopping(true)
    const result = await submit({ kind: "stop", projectId, sessionId, runId: live.runId }, live.turnRevision)
    setStopping(false)
    if (result.state !== "applied") toast(explain(result.code))
  }, [confirm, live, projectId, session.host.name, sessionId, submit, toast])

  const command = async (name: string) => {
    if (!live) return
    if (name === "stop") return stop()
    if (name === "goal" || name === "rename") return nav.navigate("SessionDetails", { projectId, sessionId })
    if (name === "fork") {
      const last = transcript.blocks
        .filter(block => block.role === "assistant" || block.role === "user")
        .at(-1)
      if (last) setMenu(last)
      return
    }
    if (name === "compact") {
      const ok = await confirm({
        title: "Compact the context?",
        body: "The agent keeps a summary and drops older detail from its context. The chat you see does not change.",
        host: session.host.name,
        action: "Compact",
      })
      if (!ok) return
      const result = await submit({ kind: "compact", projectId, sessionId }, live.turnRevision)
      toast(result.state === "applied" ? "Compacting started" : explain(result.code))
    }
  }

  const missing = useCallback(() => toast("That message is no longer in this chat."), [toast])
  const seenAt = live?.updatedAt
  useEffect(() => {
    if (seenAt) session.seen.mark(sessionId, seenAt)
  }, [seenAt, session, sessionId])

  const gone = transcript.page.isError && !page
  const context = page?.context
  const warning = context ? contextWarning(context.used, context.limit) : null
  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={[styles.fill, { backgroundColor: theme.canvas }]}
      testID="Screen.09"
    >
      <Header
        title={live?.title ?? "Chat"}
        onBack={onBack}
        subtitle={
          live ? [project?.name, live.branch, live.providerLabel].filter(Boolean).join(" · ") : undefined
        }
        trailing={
          <IconButton
            icon={MoreVertical}
            label="Chat details"
            onPress={() => nav.navigate("SessionDetails", { projectId, sessionId })}
          />
        }
      />
      <ConnectionStrip />
      {gone ? (
        <Empty
          title="This chat can not be opened"
          detail={describe(transcript.page.error)}
          action="Try again"
          onAction={() => void transcript.page.refetch()}
        />
      ) : !page || !live ? (
        <Skeleton rows={5} />
      ) : transcript.blocks.length === 0 ? (
        <Empty icon={MessageSquare} title="Say something to begin" />
      ) : (
        <Transcript
          ref={list}
          blocks={transcript.blocks}
          session={live}
          handlers={handlers}
          more={transcript.more}
          loadingOlder={transcript.older.busy}
          onOlder={older}
          target={blockId}
          onMissing={missing}
        />
      )}
      {transcript.older.error ? (
        <Banner
          title="Older messages did not load"
          detail={explain(transcript.older.error.code)}
          action="Retry"
          onAction={() => void transcript.loadOlder()}
        />
      ) : null}
      {live?.status === "running" && !request && page ? <WorkingPill session={live} /> : null}
      {request ? <RequestCard key={request.id} entry={request} count={requests.length} /> : null}
      {page && live ? <QueueTray session={live} page={page} /> : null}
      {warning && context?.limit ? (
        <Banner
          tone={warning}
          title={`Context ${Math.round((context.used / context.limit) * 100)}% full`}
          detail="Compact this chat to make room."
          action={operations.includes("compact") && !running ? "Compact" : undefined}
          onAction={() => void command("compact")}
        />
      ) : null}
      {live ? (
        <Dock
          session={live}
          running={running}
          canChat={chat}
          canAttach={attach && (!catalog.data || !!catalog.data.limits.attachments)}
          canSteer={!!live.canSteer && operations.includes("steer")}
          operations={operations}
          limits={catalog.data?.limits}
          placeholder={running ? "Queue a message" : "Ask for more"}
          stopping={stopping}
          onSent={() => list.current?.latest()}
          onStop={() => void stop()}
          onCommand={name => void command(name)}
          extra={
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={[
                `Model and context, ${model}`,
                context?.limit ? `${tokens(context.used)} of ${tokens(context.limit)} used` : null,
              ]
                .filter(Boolean)
                .join(", ")}
              onPress={() => nav.navigate("SessionDetails", { projectId, sessionId })}
              style={styles.model}
            >
              <Txt as="label" medium tone="muted" numberOfLines={1} style={styles.shrink}>
                {model}
              </Txt>
              <ChevronDown size={10} strokeWidth={3} color={theme.muted} />
            </Pressable>
          }
        />
      ) : null}
      <ToolSheet block={tool} onClose={() => setTool(null)} />
      {live ? (
        <MessageMenu block={menu} target={live} operations={operations} onClose={() => setMenu(null)} />
      ) : null}
    </KeyboardAvoidingView>
  )
}

export function Thread() {
  const params = useParams<"Thread">()
  const nav = useNav()
  return (
    <MasterDetail
      master={
        <ChatList
          selected={params.sessionId}
          onOpen={({ projectId, id }) =>
            nav.setParams({ projectId, sessionId: id, blockId: undefined } as never)
          }
        />
      }
    >
      <ThreadPane key={params.sessionId} {...params} onBack={() => nav.goBack()} />
    </MasterDetail>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  shrink: { flexShrink: 1 },
  model: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minHeight: 44,
    paddingHorizontal: 7,
    flexShrink: 1,
  },
})
