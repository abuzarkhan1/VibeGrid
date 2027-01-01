import { useMemo } from "react"
import { usePorts } from "../app/context"
import type { Feedback } from "../app/ports"
import { useLook } from "./theme"

export type Haptics = Feedback & { select(): void; warn(): void }

export function useFeedback(): Haptics {
  const { haptics } = useLook()
  const { device } = usePorts()
  return useMemo(() => {
    const play = (kind: "select" | "success" | "warning") => () => {
      if (haptics) device.haptic(kind)
    }
    return { select: play("select"), confirm: play("success"), warn: play("warning") }
  }, [device, haptics])
}
