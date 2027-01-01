import type { Bootstrap, Pending, Session } from "../../api/generated/contract"

export const byActivity = (one: Session, two: Session) =>
  two.updatedAt - one.updatedAt || (one.id < two.id ? -1 : one.id > two.id ? 1 : 0)

const SETTLES_AFTER = 3 * 86400000

export type Thread = { session: Session; request?: Pending }

export function home(bootstrap: Bootstrap, now: number, isUnread: (session: Session) => boolean) {
  const requests = new Map<string, Pending>()
  for (const entry of [...bootstrap.pending].sort((one, two) => one.createdAt - two.createdAt))
    if (!requests.has(entry.sessionId)) requests.set(entry.sessionId, entry)
  const live = bootstrap.sessions.filter(item => !item.archived).sort(byActivity)
  const settled = (item: Session) =>
    !item.pinned &&
    !requests.has(item.id) &&
    item.status !== "running" &&
    item.status !== "waiting" &&
    now - item.updatedAt > SETTLES_AFTER &&
    !isUnread(item)
  const rank = (item: Session) => (requests.has(item.id) ? 0 : item.pinned ? 1 : 2)
  const thread = (session: Session): Thread => ({ session, request: requests.get(session.id) })
  return {
    active: live
      .filter(item => !settled(item))
      .sort((one, two) => rank(one) - rank(two))
      .map(thread),
    settled: live.filter(settled).map(thread),
  }
}

export type Filters = { status: "all" | "active" | "completed" | "failed"; provider: string; unread: boolean }
export const NO_FILTERS: Filters = { status: "all", provider: "", unread: false }

export const filterCount = ({ status, provider, unread }: Filters) =>
  Number(status !== "all") + Number(!!provider) + Number(unread)

const MATCH: Record<Filters["status"], (status: Session["status"]) => boolean> = {
  all: () => true,
  active: status => status === "running" || status === "waiting",
  completed: status => status === "completed" || status === "idle" || status === "stopped",
  failed: status => status === "failed",
}

export const filtered = (sessions: Session[], filters: Filters, isUnread: (session: Session) => boolean) =>
  sessions
    .filter(
      item =>
        MATCH[filters.status](item.status) &&
        (!filters.provider || item.provider === filters.provider) &&
        (!filters.unread || isUnread(item)),
    )
    .sort((one, two) => Number(two.pinned) - Number(one.pinned) || byActivity(one, two))
