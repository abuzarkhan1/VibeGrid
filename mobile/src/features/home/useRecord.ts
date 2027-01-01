import { keys } from "../../api/connection"
import { query } from "../../api/client"
import type { Contracts } from "../../api/generated/contract"
import { useRead, useSession } from "../../app/context"

const PATHS = {
  Activity: "activity",
  Crew: "crew",
  Tasks: "tasks",
  Usage: "usage",
  Automations: "automations",
} as const

export function useRecord<Name extends keyof typeof PATHS & keyof Contracts>(name: Name) {
  const session = useSession()
  const path = PATHS[name]
  return useRead(name, keys.records(session.host.hostId, path), query(`/${path}`, {}), { staleTime: 15000 })
}
