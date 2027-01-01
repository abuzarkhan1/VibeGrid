import { useCallback, useState } from "react"
import { useStore } from "zustand"
import type { Delivery } from "../../api/actions"
import { explain } from "../../api/errors"
import type { Operation, Session } from "../../api/generated/contract"
import { useBootstrap, useSession, useSubmit, useWritable } from "../../app/context"
import { usePorts } from "../../app/context"
import { useFeedback } from "../../ui"
import type { Draft } from "../../state/composer"

export type SendStatus = {
  tone: "muted" | "positive" | "danger" | "attention"
  text: string
  retry?: string
} | null

export function sendCopy(delivery: Delivery | undefined): SendStatus {
  if (!delivery) return null
  switch (delivery.state) {
    case "sending":
      return { tone: "muted", text: "Sending" }
    case "checking":
    case "accepted":
      return { tone: "attention", text: "Checking delivery" }
    case "applied":
      return { tone: "positive", text: "Sent" }
    case "undelivered":
      return { tone: "danger", text: "Not sent. Your message is still here." }
    case "unknown":
      return {
        tone: "attention",
        text: "Delivery unknown. Check the chat before you send it again.",
        retry: delivery.id,
      }
    case "rejected":
      return { tone: "danger", text: explain(delivery.code) }
  }
}

export function useDraft(key: string): Draft {
  const { drafts } = useSession()
  useStore(drafts.store, view => view.drafts[key])
  return drafts.draft(key)
}

export function useUploads(key: string) {
  const { uploads } = useSession()
  return useStore(uploads.store, view => view.uploads).filter(item => item.draftKey === key)
}

export function useSend(key: string) {
  const session = useSession()
  const submit = useSubmit()
  const bootstrap = useBootstrap()
  const writable = useWritable()
  const { uuid } = usePorts()
  const feedback = useFeedback()
  const [attempt, setAttempt] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const delivery = useStore(session.actions.store, view => (attempt ? view.deliveries[attempt] : undefined))
  const uploads = useUploads(key)
  const draft = useDraft(key)
  const uploading = uploads.some(item => item.state === "waiting" || item.state === "uploading")
  const failed = uploads.some(item => item.state === "failed")
  const blocked = !writable
    ? "Reconnect to send. Your draft is saved."
    : uploading
    ? "Wait for the upload to finish."
    : failed
    ? "Remove or retry the failed attachment."
    : null

  const run = useCallback(
    async (op: Operation, revision: string): Promise<Delivery | null> => {
      if (busy || !bootstrap) return null
      const { drafts } = session
      const body = JSON.stringify(op)
      const kept = drafts.draft(key).attempt
      const again = kept && kept.body === body && kept.epoch === bootstrap.epoch ? kept : null
      const next = again ?? { id: uuid(), body, revision, epoch: bootstrap.epoch }
      drafts.change(key, { attempt: next })
      setAttempt(next.id)
      setBusy(true)
      const result = await submit(op, next.revision, next.id)
      setBusy(false)
      if (result.state === "applied") {
        feedback.confirm()
        drafts.discard(key)
        session.uploads.clear(key)
      } else if (result.state === "rejected") {
        drafts.change(key, { attempt: undefined })
        feedback.warn()
      }
      return result
    },
    [bootstrap, busy, feedback, key, session, submit, uuid],
  )

  const extras = {
    ...(uploads.length
      ? { resourceIds: uploads.flatMap(item => (item.resourceId ? [item.resourceId] : [])) }
      : {}),
    ...(draft.context.length ? { contextIds: draft.context.map(item => item.id) } : {}),
    ...(draft.skills.length ? { skillIds: draft.skills.map(item => item.id) } : {}),
  }

  const send = (target: Session) =>
    run(
      {
        kind: "send",
        projectId: target.projectId,
        sessionId: target.id,
        text: draft.text.trim(),
        ...(draft.reply ? { replyBlockId: draft.reply.blockId } : {}),
        ...extras,
      },
      target.turnRevision,
    )

  const steer = (target: Session) =>
    target.runId
      ? run(
          {
            kind: "steer",
            projectId: target.projectId,
            sessionId: target.id,
            runId: target.runId,
            text: draft.text.trim(),
          },
          target.turnRevision,
        )
      : Promise.resolve(null)

  return { send, steer, run, extras, busy, blocked, draft, uploads, status: sendCopy(delivery) }
}
