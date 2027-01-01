import type { Alerts, Channel } from "../app/ports"
import type { Bootstrap, Session } from "../api/generated/contract"
import type { Preferences } from "../state/preferences"
import { linkTo } from "../navigation/intents"

export type Alert = { channel: Channel; key: string; title: string; body: string; link: string }

const FINISHED: Partial<Record<Session["status"], Channel>> = { completed: "completed", failed: "failed" }

export function newAlerts(
  next: Bootstrap,
  previous: Bootstrap | undefined,
  policy: Preferences["alerts"],
  hostId: string,
): Alert[] {
  if (!policy.enabled || !previous) return []
  const known = new Set(previous.pending.map(entry => entry.id))
  const projects = new Map(next.projects.map(project => [project.id, project.name]))
  const alerts: Alert[] = []
  if (policy.pending) {
    for (const entry of next.pending) {
      if (known.has(entry.id)) continue
      alerts.push({
        channel: "pending",
        key: `pending:${entry.id}`,
        title: "An agent needs you",
        body: policy.detailed
          ? `${projects.get(entry.projectId) ?? "Project"}: ${
              entry.kind === "question" ? "a question" : "a request"
            }`
          : "Open VibeGrid to see it.",
        link: linkTo({ view: "decision", hostId, id: entry.id }),
      })
    }
  }
  const before = new Map(previous.sessions.map(session => [session.id, session.status]))
  for (const session of next.sessions) {
    const was = before.get(session.id)
    const channel = FINISHED[session.status]
    if (!channel || !policy[channel] || (was !== "running" && was !== "waiting")) continue
    alerts.push({
      channel,
      key: `session:${session.id}`,
      title: channel === "completed" ? "An agent finished" : "An agent stopped with an error",
      body: policy.detailed ? projects.get(session.projectId) ?? "Project" : "Open VibeGrid to see it.",
      link: linkTo({ view: "thread", hostId, id: session.id }),
    })
  }
  return alerts
}

export async function deliver(alerts: Alerts, list: Alert[]) {
  for (const { channel, key, title, body, link } of list) await alerts.show(channel, key, title, body, link)
}
