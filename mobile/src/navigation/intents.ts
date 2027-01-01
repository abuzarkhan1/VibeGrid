import { holds } from "../security/grants"
import type { Bootstrap } from "../api/generated/contract"

export type Link =
  | { view: "thread" | "decision"; hostId: string; id: string }
  | { view: "home" | "inbox" | "connection" | "new" }

const SCHEME = "vibegrid-mobile://open/"
const ID = /^[A-Za-z0-9._:~=-]{1,512}$/
const PLAIN = ["home", "inbox", "connection", "new"] as const

export const linkTo = (link: Link) =>
  "id" in link
    ? `${SCHEME}${link.view}/${encodeURIComponent(link.hostId)}/${encodeURIComponent(link.id)}`
    : `${SCHEME}${link.view}`

export function parseLink(value: string | null | undefined): Link | null {
  if (!value?.startsWith(SCHEME) || value.length > 1200) return null
  const rest = value.slice(SCHEME.length)
  if (/[?#\\]/.test(rest)) return null
  const [view, ...parts] = rest.split("/")
  const plain = PLAIN.find(name => name === view)
  if (plain) return parts.length ? null : { view: plain }
  if ((view !== "thread" && view !== "decision") || parts.length !== 2) return null
  try {
    const [hostId, id] = parts.map(decodeURIComponent) as [string, string]
    return ID.test(hostId) && ID.test(id) ? { view, hostId, id } : null
  } catch {
    return null
  }
}

export type Destination =
  | { screen: "Home" | "Inbox" | "Connection" | "NewChat" }
  | { screen: "Thread"; projectId: string; sessionId: string }
  | { screen: "Inbox"; decisionId: string }
  | { screen: "Unavailable"; reason: "other_host" | "gone" | "waiting" }

export function resolveLink(
  link: Link,
  hostId: string | null,
  bootstrap: Bootstrap | undefined,
): Destination {
  if (!("id" in link)) {
    const screens = { home: "Home", inbox: "Inbox", connection: "Connection", new: "NewChat" } as const
    return { screen: screens[link.view] }
  }
  if (link.hostId !== hostId) return { screen: "Unavailable", reason: "other_host" }
  if (!bootstrap) return { screen: "Unavailable", reason: "waiting" }
  if (link.view === "decision") {
    const entry = bootstrap.pending.find(item => item.id === link.id)
    return entry && holds(bootstrap, entry.projectId, "view")
      ? { screen: "Inbox", decisionId: entry.id }
      : { screen: "Unavailable", reason: "gone" }
  }
  const session = bootstrap.sessions.find(item => item.id === link.id)
  return session && holds(bootstrap, session.projectId, "view")
    ? { screen: "Thread", projectId: session.projectId, sessionId: session.id }
    : { screen: "Unavailable", reason: "gone" }
}
