import type { Activity, Tasks } from "../../api/generated/contract"

type Event = Activity["events"][number]
type Task = Tasks["tasks"][number]
export type Group = { sessionId: string; projectId: string; title: string; latest: Event; events: Event[] }

const ACTIVE = new Set(["running", "waiting", "working"])
export const isActive = (status: string) => ACTIVE.has(status)

export function groupActivity(
  events: Event[],
  filter: { projectId?: string; state: "all" | "active" | "finished" },
): Group[] {
  const groups = new Map<string, Group>()
  const ordered = [...events].sort((one, two) => two.at - one.at || (one.id < two.id ? -1 : 1))
  const seen = new Set<string>()
  for (const event of ordered) {
    if (seen.has(event.id)) continue
    seen.add(event.id)
    if (filter.projectId && event.projectId !== filter.projectId) continue
    const group = groups.get(event.sessionId)
    if (!group) {
      groups.set(event.sessionId, {
        sessionId: event.sessionId,
        projectId: event.projectId,
        title: event.title,
        latest: event,
        events: [event],
      })
      continue
    }
    const last = group.events[group.events.length - 1] as Event
    if (last.tool === event.tool && last.status === event.status) {
      group.events[group.events.length - 1] = { ...last, count: (last.count ?? 1) + (event.count ?? 1) }
      if (group.events.length === 1) group.latest = group.events[0] as Event
    } else group.events.push(event)
  }
  return [...groups.values()].filter(
    group => filter.state === "all" || isActive(group.latest.status) === (filter.state === "active"),
  )
}

export const TASK_ORDER = ["active", "stopping", "pending", "paused", "failed", "completed"] as const
export const TASK_LABEL: Record<Task["status"], string> = {
  active: "Working",
  stopping: "Stopping",
  pending: "Waiting to start",
  paused: "Paused",
  failed: "Failed",
  completed: "Completed",
}

export const groupTasks = (tasks: Task[], projectId?: string) =>
  TASK_ORDER.map(status => ({
    status,
    tasks: tasks.filter(task => task.status === status && (!projectId || task.projectId === projectId)),
  })).filter(group => group.tasks.length)

export const waitsFor = (task: Task, tasks: Task[]) =>
  (task.dependsOn ?? []).flatMap(id => {
    const other = tasks.find(item => item.id === id)
    return other && other.status !== "completed" ? [other.title] : []
  })
