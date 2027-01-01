import { type QueryKey, useQuery, useQueryClient } from "@tanstack/react-query"
import { createContext, type ReactNode, useContext, useEffect, useMemo } from "react"
import { useStore } from "zustand"
import { keys } from "../api/connection"
import { statusCopy } from "../api/connectivity"
import type { Bootstrap, Capability, Contracts, Operation } from "../api/generated/contract"
import { holds } from "../security/grants"
import type { Preferences } from "../state/preferences"
import type { AppModel, HostSession } from "./model"

const Model = createContext<AppModel | null>(null)

export const ModelProvider = ({ model, children }: { model: AppModel; children: ReactNode }) => (
  <Model.Provider value={model}>{children}</Model.Provider>
)

export function useApp() {
  const model = useContext(Model)
  if (!model) throw new Error("The app model is missing")
  return model
}

export const usePorts = () => useApp().ports
export const usePrefs = <Value,>(pick: (prefs: Preferences) => Value) => useStore(useApp().prefs.store, pick)
export const useLock = () => useStore(useApp().lock.store)
export const useHosts = () => useStore(useApp().hosts.store)
export const useMaybeSession = () => useStore(useApp().current, view => view.session)

export function useSession(): HostSession {
  const session = useMaybeSession()
  if (!session) throw new Error("No computer is connected")
  return session
}

const empty = { subscribe: () => () => undefined, getState: () => null, getInitialState: () => null } as never

export function useConnection() {
  const session = useMaybeSession()
  return useStore(session?.connection.store ?? empty) as ReturnType<
    HostSession["connection"]["store"]["getState"]
  > | null
}

export function useStatus() {
  const view = useConnection()
  const { clock } = usePorts()
  const paused = useStore(useApp().current, state => state.paused)
  if (!view) return null
  const copy = statusCopy(view, clock)
  return paused
    ? {
        label: "Disconnected",
        detail: `${copy.detail.split(" · ")[0]} · Connect in Settings`,
        good: false,
        view,
      }
    : { ...copy, view }
}

export function useShield(on = true) {
  const app = useApp()
  useEffect(() => (on ? app.shield() : undefined), [app, on])
}

export function useWritable() {
  const session = useMaybeSession()
  return useStore(
    (session?.connection.store ?? empty) as HostSession["connection"]["store"],
    view => view?.state === "ready",
  )
}

export const useBootstrap = () => useBootstrapPart<Bootstrap>(same)
const same = (bootstrap: Bootstrap) => bootstrap

export function useBootstrapPart<Part>(select: (bootstrap: Bootstrap) => Part): Part | undefined {
  const session = useMaybeSession()
  return useQuery<Bootstrap, Error, Part>({
    queryKey: keys.bootstrap(session?.host.hostId ?? "none"),
    queryFn: () => Promise.reject(new Error("The connection loads this")),
    enabled: false,
    select,
  }).data
}

export function useGrant(projectId: string | undefined, capability: Capability) {
  const held = useBootstrapPart(bootstrap => !!projectId && holds(bootstrap, projectId, capability))
  return held ?? false
}

export function useRead<Name extends keyof Contracts>(
  name: Name,
  queryKey: QueryKey,
  path: string,
  options: { enabled?: boolean; staleTime?: number; refetchInterval?: number } = {},
) {
  const session = useSession()
  return useQuery<Contracts[Name]>({
    queryKey,
    queryFn: ({ signal }) => session.client.get(name, path, signal),
    ...options,
  })
}

export function useSubmit() {
  const session = useSession()
  const queries = useQueryClient()
  return useMemo(
    () => async (op: Operation, revision: string, id?: string) => {
      const result = await session.actions.submit(op, revision, id)
      if (result.state === "applied" || result.code === "stale_revision" || result.code === "stale_epoch") {
        void session.connection.refresh().catch(() => undefined)
        void queries.invalidateQueries({ queryKey: ["host", session.host.hostId, "project", op.projectId] })
      }
      return result
    },
    [queries, session],
  )
}
