import type { Crew } from "../../api/generated/contract"

export type Member = Crew["members"][number]
const RANK = { bot: 0, teammate: 1, subagent: 2 } as const

export function crewTree(members: Member[], projectId?: string) {
  const unique = [...new Map(members.map(item => [item.id, item])).values()].filter(
    item => !projectId || item.projectIds.includes(projectId),
  )
  const top = unique
    .filter(item => item.kind !== "subagent")
    .sort((one, two) => RANK[one.kind] - RANK[two.kind] || one.name.localeCompare(two.name))
  const children = new Map<string, Member[]>()
  for (const item of unique) {
    if (item.kind !== "subagent") continue
    const key = item.parentId ?? ""
    children.set(key, [...(children.get(key) ?? []), item])
  }
  return { top, children, all: unique }
}

const WORDS: Record<string, string> = {
  idle: "Free",
  working: "Working",
  running: "Working",
  waiting: "Needs you",
  completed: "Finished",
  failed: "Failed",
  stopped: "Stopped",
  paused: "Paused",
  active: "Available",
  archived: "Not available",
}
export const crewStatus = (status: string) =>
  WORDS[status] ?? status.charAt(0).toUpperCase() + status.slice(1)
