import { useCallback } from "react"
import { useStore } from "zustand"
import { explain } from "../../api/errors"
import type { Pending } from "../../api/generated/contract"
import { useSession, useSubmit } from "../../app/context"
import type { DecisionState } from "../../app/model"
import { useFeedback } from "../../ui"

export const answerValue = (questionId: string, choice: { option: string } | { text: string }) =>
  "option" in choice ? `${questionId}=${choice.option}` : `${questionId}~${choice.text}`

export function useDecision(id: string): DecisionState | undefined {
  return useStore(useSession().decisions, view => view.entries[id])
}

export function useDecide() {
  const session = useSession()
  const submit = useSubmit()
  const feedback = useFeedback()
  return useCallback(
    async (entry: Pending, reply: "once" | "deny" | string[]) => {
      const set = (state: DecisionState) =>
        session.decisions.setState(({ entries }) => ({ entries: { ...entries, [entry.id]: state } }))
      const current = session.decisions.getState().entries[entry.id]
      if (current && current.step !== "failed") return
      set({ step: "sending", text: "Sending your answer" })
      const target = { projectId: entry.projectId, sessionId: entry.sessionId, runId: entry.runId }
      const outcome = Array.isArray(reply)
        ? "Answered from this phone"
        : reply === "once"
        ? "Allowed once"
        : "Denied"
      session.answered.set(entry.id, outcome)
      const watch = session.actions.store.subscribe(view => {
        const last = Object.values(view.deliveries).at(-1)
        if (last?.state === "checking")
          set({ step: "checking", text: "Checking whether your answer arrived" })
      })
      const result = await submit(
        Array.isArray(reply)
          ? { kind: "answer", ...target, questionId: entry.id, values: reply }
          : { kind: "decide", ...target, decisionId: entry.id, answer: reply },
        entry.id,
      )
      watch()
      if (result.state === "applied") {
        set({ step: "done", text: outcome })
        feedback.confirm()
        return
      }
      session.answered.delete(entry.id)
      if (result.code === "already_resolved" || result.code === "already_finished") {
        set({ step: "done", text: "Already answered on your computer" })
        return
      }
      set({
        step: "failed",
        text:
          result.state === "unknown"
            ? "It is not clear whether your answer arrived. Check the chat before you answer again."
            : explain(result.code),
      })
      feedback.warn()
    },
    [feedback, session, submit],
  )
}
