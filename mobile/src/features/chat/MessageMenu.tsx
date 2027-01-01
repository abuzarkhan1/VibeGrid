import {
  Bookmark,
  BookmarkMinus,
  Copy,
  CornerUpLeft,
  FileDown,
  GitBranch,
  Pencil,
  RotateCcw,
} from "lucide-react-native"
import { useState } from "react"
import { View } from "react-native"
import { useStore } from "zustand"
import { explain } from "../../api/errors"
import type { Block, Session } from "../../api/generated/contract"
import { usePorts, useSession, useSubmit, useWritable } from "../../app/context"
import { useNav } from "../../navigation/routes"
import { Button, Field, Row, Section, Sheet, size, useOverlays } from "../../ui"
import { useCopy } from "./useCopy"

export function MessageMenu({
  block,
  target,
  operations,
  onClose,
}: {
  block: Block | null
  target: Session
  operations: string[]
  onClose: () => void
}) {
  const session = useSession()
  const submit = useSubmit()
  const writable = useWritable()
  const { clock } = usePorts()
  const { confirm, toast } = useOverlays()
  const nav = useNav()
  const copy = useCopy()
  const [branch, setBranch] = useState<{ blockId: string; title: string; text?: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const saved = useStore(session.bookmarks.store, view =>
    view.bookmarks.some(item => item.sessionId === target.id && item.blockId === block?.id),
  )
  const can = (kind: string) => operations.includes(kind) && writable
  const idle = target.status !== "running" && target.status !== "waiting"
  const base = { projectId: target.projectId, sessionId: target.id }
  const isOutput = block?.role === "assistant" && (block.text.length > 4000 || /```/.test(block.text))

  const fork = async () => {
    if (!branch) return
    setBusy(true)
    const result = await submit(
      {
        kind: "fork",
        ...base,
        blockId: branch.blockId,
        ...(branch.title.trim() ? { title: branch.title.trim() } : {}),
      },
      target.turnRevision,
    )
    setBusy(false)
    if (result.state === "applied" && result.sessionId) {
      if (branch.text) session.drafts.change(result.sessionId, { text: branch.text })
      setBranch(null)
      nav.push("Thread", { projectId: target.projectId, sessionId: result.sessionId })
    } else toast(explain(result.code))
  }

  const regenerate = async (blockId: string) => {
    const ok = await confirm({
      title: "Run this again?",
      body: "This starts a new run and can use more of your plan. The first answer stays in this chat.",
      host: session.host.name,
      action: "Run again",
    })
    if (!ok) return
    const result = await submit({ kind: "regenerate", ...base, blockId }, target.turnRevision)
    if (result.state !== "applied") toast(explain(result.code))
    else if (result.sessionId && result.sessionId !== target.id) {
      nav.push("Thread", { projectId: target.projectId, sessionId: result.sessionId })
    }
  }

  const choose = (run: () => void) => () => {
    onClose()
    run()
  }

  return (
    <View>
      <Sheet open={!!block} onClose={onClose} title="Message">
        {block ? (
          <Section>
            <Row icon={Copy} title="Copy message" onPress={choose(() => void copy(block.text))} />
            {can("send") ? (
              <Row
                icon={CornerUpLeft}
                title="Reply to this"
                onPress={choose(() =>
                  session.drafts.change(target.id, {
                    reply: { blockId: block.id, preview: block.text.replace(/\s+/g, " ").slice(0, 160) },
                  }),
                )}
              />
            ) : null}
            <Row
              icon={saved ? BookmarkMinus : Bookmark}
              title={saved ? "Remove bookmark" : "Bookmark"}
              onPress={choose(() => {
                const added = session.bookmarks.toggle({ blockId: block.id, ...base, at: clock.now() })
                toast(added ? "Bookmarked on this phone" : "Bookmark removed")
              })}
            />
            {isOutput ? (
              <Row
                icon={FileDown}
                title="Open as document"
                onPress={choose(() => nav.navigate("ArtifactViewer", { ...base, blockId: block.id }))}
              />
            ) : null}
            {block.role === "user" ? (
              can("fork") ? (
                <Row
                  icon={Pencil}
                  title="Edit in a new branch"
                  onPress={choose(() => setBranch({ blockId: block.id, title: "", text: block.text }))}
                />
              ) : (
                <Row
                  icon={Pencil}
                  title="Copy to draft"
                  onPress={choose(() => session.drafts.change(target.id, { text: block.text }))}
                />
              )
            ) : null}
            {can("fork") ? (
              <Row
                icon={GitBranch}
                title="Branch from here"
                detail="Without files or worktrees"
                onPress={choose(() => setBranch({ blockId: block.id, title: "" }))}
              />
            ) : null}
            {can("regenerate") && block.role === "assistant" ? (
              <Row
                icon={RotateCcw}
                title="Run again"
                detail={idle ? "Starts a new run" : "Wait for the current run to finish"}
                disabled={!idle}
                onPress={choose(() => void regenerate(block.id))}
              />
            ) : null}
          </Section>
        ) : null}
      </Sheet>
      <Sheet
        open={!!branch}
        onClose={() => setBranch(null)}
        title="New branch"
        footer={<Button label="Create branch" kind="primary" busy={busy} onPress={() => void fork()} />}
      >
        <View style={{ paddingHorizontal: size.page }}>
          <Field
            label="Name"
            help="Optional"
            value={branch?.title ?? ""}
            maxLength={200}
            onChangeText={title => setBranch(current => current && { ...current, title })}
          />
        </View>
      </Sheet>
    </View>
  )
}
