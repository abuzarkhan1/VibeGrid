import { usePorts } from "../../app/context"
import { useOverlays } from "../../ui"

export function useOpen() {
  const { device } = usePorts()
  const { confirm, toast } = useOverlays()
  return async (url: string, title = "Open this in your browser?") => {
    const ok = await confirm({ title, body: "This leaves the app.", target: url, action: "Open" })
    if (!ok) return
    await device.open(url).catch(() => toast("No app on this phone can open it."))
  }
}
