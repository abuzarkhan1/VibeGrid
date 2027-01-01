import { useCallback } from "react"
import { useApp } from "../../app/context"
import { useFeedback, useOverlays } from "../../ui"

export function useCopy() {
  const app = useApp()
  const { confirm, toast } = useOverlays()
  const feedback = useFeedback()
  return useCallback(
    async (text: string, kind: "text" | "code" = "text") => {
      if (kind === "code" && app.prefs.get().warnCodeCopy) {
        const ok = await confirm({
          title: "Copy this code?",
          body: "Other apps on this phone may read what you copy.",
          action: "Copy",
        })
        if (!ok) return
      }
      await app.clipboard.copy(text)
      feedback.select()
      toast("Copied")
    },
    [app, confirm, feedback, toast],
  )
}
