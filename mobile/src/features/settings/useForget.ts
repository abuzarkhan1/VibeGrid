import { useApp } from "../../app/context"
import type { HostRecord } from "../../api/hosts"
import { displayName } from "../../api/hosts"
import { useOverlays } from "../../ui"

export function useForget() {
  const app = useApp()
  const { confirm, toast } = useOverlays()
  return async (host: HostRecord) => {
    const name = displayName(host, app.hosts.store.getState().hosts)
    const ok = await confirm({
      title: "Forget this computer?",
      body: "Drafts, bookmarks and the key for this computer are deleted from this phone. Your chats stay on the computer.",
      target: name,
      action: "Forget",
      danger: true,
    })
    if (!ok) return false
    const { revoked } = await app.forget(host.hostId)
    if (revoked) toast(`${name} was forgotten and removed this phone.`)
    else {
      await confirm({
        title: "Finish on your computer",
        body: "This phone deleted its key, but the computer could not be reached. Open Settings, then Mobile, on that computer and remove this phone there.",
        target: name,
        action: "I understand",
      })
    }
    return true
  }
}
