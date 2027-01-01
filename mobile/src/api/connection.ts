import type { QueryClient, QueryKey } from "@tanstack/react-query"
import { createStore, type StoreApi } from "zustand/vanilla"
import type { Clock, Network } from "../app/ports"
import type { HostClient } from "./client"
import { query } from "./client"
import { ApiError, asApiError } from "./errors"
import type { Bootstrap, Change } from "./generated/contract"
import type { EventLog } from "./log"

export type ConnectionState =
  | "idle"
  | "verifying"
  | "syncing"
  | "ready"
  | "reconnecting"
  | "offline"
  | "owner_missing"
  | "disabled"
  | "identity_changed"
  | "revoked"
  | "update_required"

export type ConnectionView = {
  state: ConnectionState
  generation: number
  lastSync: number | null
  code: string | null
  nextRetryAt: number | null
  failures: number
  degraded: boolean
  network: Network | null
}

export const terminal = (state: ConnectionState) =>
  state === "identity_changed" || state === "revoked" || state === "update_required"

const SYNC_STEP = 15000

export const BACKOFF = [1000, 2000, 4000, 8000, 16000, 30000]

export function backoff(failures: number, jitter: number, retryAfterMs = 0) {
  const base = BACKOFF[Math.min(Math.max(failures, 1), BACKOFF.length) - 1] ?? 30000
  return Math.max(Math.round(base * (0.8 + jitter * 0.4)), retryAfterMs)
}

export const keys = {
  host: (hostId: string) => ["host", hostId] as const,
  bootstrap: (hostId: string) => ["host", hostId, "bootstrap"] as const,
  sessions: (hostId: string, projectId: string, archived = false) =>
    ["host", hostId, "sessions", projectId, archived] as const,
  session: (hostId: string, sessionId: string) => ["host", hostId, "session", sessionId] as const,
  project: (hostId: string, projectId: string, kind: string, ...rest: (string | boolean | number)[]) =>
    ["host", hostId, "project", projectId, kind, ...rest] as const,
  records: (hostId: string, kind: string, ...rest: string[]) =>
    ["host", hostId, "records", kind, ...rest] as const,
}

type Deps = {
  client: HostClient
  queries: QueryClient
  clock: Clock
  log: EventLog
  saver: () => boolean
  onBootstrap?: (next: Bootstrap, previous: Bootstrap | undefined) => void
  onChanges?: (changes: Change[]) => void
  onReady?: () => void
  jitter?: () => number
}

type Timer = ReturnType<typeof setTimeout>

export class Connection {
  readonly store: StoreApi<ConnectionView> = createStore(() => ({
    state: "idle" as ConnectionState,
    generation: 0,
    lastSync: null,
    code: null,
    nextRetryAt: null,
    failures: 0,
    degraded: false,
    network: null as Network | null,
  }))
  private life: AbortController | null = null
  private cursor: string | null = null
  private epoch: string | null = null
  private wake: (() => void) | null = null
  private good = 0
  private readonly timers = new Map<string, { timer: Timer; due: number }>()
  private readonly pulling = new Set<string>()
  private readonly missed = new Set<string>()

  constructor(private readonly deps: Deps) {}

  get hostId() {
    return this.deps.client.host.hostId
  }

  bootstrap = () => this.deps.queries.getQueryData<Bootstrap>(keys.bootstrap(this.hostId))

  writable = () => this.store.getState().state === "ready"

  start() {
    if (this.life) return
    const generation = this.store.getState().generation + 1
    this.life = new AbortController()
    this.store.setState({ generation, state: "verifying", code: null, nextRetryAt: null, failures: 0 })
    void this.run(generation, this.life.signal)
  }

  stop() {
    this.life?.abort()
    this.life = null
    this.wake?.()
    for (const { timer } of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    this.missed.clear()
    if (!terminal(this.store.getState().state)) this.store.setState({ state: "idle", nextRetryAt: null })
  }

  retry() {
    if (!this.life) return this.start()
    if (terminal(this.store.getState().state)) return this.restart()
    this.wake?.()
  }

  private restart() {
    this.life?.abort()
    this.life = null
    this.start()
  }

  networkChanged(network: Network) {
    const before = this.store.getState().network
    this.store.setState({ network })
    if (!this.life || !before || (before.id === network.id && before.online === network.online)) return
    if (terminal(this.store.getState().state)) return
    this.deps.client.forgetToken()
    this.restart()
  }

  async refresh() {
    const signal = this.life?.signal ?? new AbortController().signal
    await this.load(signal, this.store.getState().generation)
  }

  private current(generation: number) {
    return this.life !== null && this.store.getState().generation === generation
  }

  private async load(signal: AbortSignal, generation: number) {
    const { client, queries, clock, onBootstrap, onReady } = this.deps
    const next = await client.get("Bootstrap", "/bootstrap", signal)
    if (!this.current(generation)) return
    if (next.hostId !== this.hostId) throw identity()
    const previous = this.bootstrap()
    if (this.epoch && this.epoch !== next.epoch) {
      queries.removeQueries({
        queryKey: keys.host(this.hostId),
        predicate: entry => entry.queryKey[2] !== "bootstrap",
      })
    }
    if (previous && scopeOf(previous) !== scopeOf(next)) this.dropLostScope(next)
    this.epoch = next.epoch
    this.cursor ??= next.cursor
    queries.setQueryData(keys.bootstrap(this.hostId), { ...next, cursor: previous?.cursor ?? next.cursor })
    const wasReady = this.store.getState().state === "ready"
    this.settle({
      state: next.ownerReady ? "ready" : "owner_missing",
      lastSync: clock.now(),
      code: next.ownerReady ? null : "owner_unavailable",
      nextRetryAt: null,
      failures: 0,
    })
    onBootstrap?.(next, previous)
    if (next.ownerReady && !wasReady) {
      void queries.invalidateQueries({
        queryKey: keys.host(this.hostId),
        predicate: entry => entry.queryKey[2] !== "bootstrap",
      })
      onReady?.()
    }
  }

  private dropLostScope(next: Bootstrap) {
    const kept = new Set(next.grants.map(grant => grant.projectId))
    this.deps.queries.removeQueries({
      queryKey: keys.host(this.hostId),
      predicate: ({ queryKey, state }) => {
        const [, , kind, scope] = queryKey as string[]
        if (kind === "bootstrap") return false
        if (kind === "sessions" || kind === "project") return !kept.has(scope as string)
        if (kind === "session") {
          const projectId = (state.data as { session?: { projectId?: string } } | undefined)?.session
            ?.projectId
          return !projectId || !kept.has(projectId)
        }
        return true
      },
    })
  }

  private async run(generation: number, signal: AbortSignal) {
    while (this.current(generation) && !signal.aborted) {
      try {
        if (!this.cursor || this.store.getState().state !== "ready") {
          this.cursor = null
          if (this.store.getState().state === "verifying") this.store.setState({ state: "syncing" })
          await this.load(signal, generation)
        }
        if (!this.current(generation) || !this.cursor) continue
        const page = await this.deps.client.get(
          "ChangePage",
          query("/events", { after: this.cursor }),
          signal,
          30000,
        )
        if (!this.current(generation)) return
        this.cursor = page.cursor
        this.healthy()
        this.apply(page.changes)
      } catch (error) {
        if (!this.current(generation) || signal.aborted) return
        const failure = asApiError(error)
        if (failure.kind === "reset") {
          this.cursor = null
          continue
        }
        const failures = this.failed(failure)
        if (terminal(this.store.getState().state)) return
        const delay = backoff(failures, (this.deps.jitter ?? Math.random)(), failure.retryAfterMs)
        this.store.setState({ nextRetryAt: this.deps.clock.now() + delay })
        await this.sleep(delay)
        this.store.setState({ nextRetryAt: null })
      }
    }
  }

  private sleep(ms: number) {
    return new Promise<void>(resolve => {
      let timer: ReturnType<typeof setTimeout>
      const done = () => {
        clearTimeout(timer)
        this.wake = null
        resolve()
      }
      timer = setTimeout(done, ms)
      this.wake = done
    })
  }

  private settle(change: Partial<ConnectionView>) {
    const view = this.store.getState()
    const { lastSync, ...rest } = change
    const recent = !!lastSync && !!view.lastSync && Math.abs(lastSync - view.lastSync) < SYNC_STEP
    const same = Object.entries(rest).every(([name, value]) => view[name as keyof ConnectionView] === value)
    if (!recent || !same) this.store.setState(change)
  }

  private healthy() {
    this.good += 1
    const view = this.store.getState()
    this.settle({
      lastSync: this.deps.clock.now(),
      failures: 0,
      code: view.state === "ready" ? null : view.code,
      degraded: view.degraded && this.good < 2,
    })
  }

  private failed(failure: ApiError) {
    this.good = 0
    this.cursor = null
    const failures = this.store.getState().failures + 1
    const state: ConnectionState =
      failure.kind === "identity"
        ? "identity_changed"
        : failure.kind === "unauthorized" || failure.kind === "forbidden"
        ? "revoked"
        : failure.kind === "update" || failure.kind === "contract"
        ? "update_required"
        : failure.code === "disabled"
        ? "disabled"
        : failures >= 3
        ? "offline"
        : "reconnecting"
    this.deps.log.add(terminal(state) ? "error" : "warning", failure.code)
    this.store.setState({ state, failures, code: failure.code, degraded: failures >= 3 })
    if (state === "revoked") {
      this.deps.queries.removeQueries({ queryKey: keys.host(this.hostId) })
    }
    return failures
  }

  private apply(changes: Change[]) {
    if (!changes.length) return
    this.deps.onChanges?.(changes)
    const fast = this.deps.saver() ? 500 : 200
    for (const change of changes) {
      switch (change.kind) {
        case "block":
          if (change.sessionId)
            this.soon(`session:${change.sessionId}`, fast, () => this.session(change.sessionId))
          break
        case "summary":
          this.soon("bootstrap", 1000, () => this.refresh())
          this.soon(`sessions:${change.projectId}`, 1000, () => this.sessions(change.projectId))
          break
        case "pending":
        case "resolved":
          this.soon("bootstrap", 50, () => this.refresh())
          if (change.sessionId)
            this.soon(`session:${change.sessionId}`, 50, () => this.session(change.sessionId))
          break
        case "finished":
          this.soon("bootstrap", 50, () => this.refresh())
          if (change.sessionId)
            this.soon(`session:${change.sessionId}`, 0, () => this.session(change.sessionId))
          this.soon(`sessions:${change.projectId}`, 200, () => this.sessions(change.projectId))
          this.soon(`project:${change.projectId}`, 200, () => this.project(change.projectId))
          break
        case "invalidate":
          this.soon("bootstrap", 50, () => this.refresh())
          this.soon(`sessions:${change.projectId}`, 200, () => this.sessions(change.projectId))
          this.soon(`project:${change.projectId}`, 200, () => this.project(change.projectId))
          if (change.sessionId)
            this.soon(`session:${change.sessionId}`, fast, () => this.session(change.sessionId))
          break
      }
    }
  }

  private soon(name: string, ms: number, work: () => unknown) {
    const current = this.timers.get(name)
    const due = Date.now() + ms
    if (current && current.due <= due) return
    if (current) clearTimeout(current.timer)
    const timer = setTimeout(() => {
      this.timers.delete(name)
      void this.once(name, work)
    }, ms)
    this.timers.set(name, { timer, due })
  }

  private async once(name: string, work: () => unknown) {
    if (this.pulling.has(name)) {
      this.missed.add(name)
      return
    }
    this.pulling.add(name)
    try {
      do {
        this.missed.delete(name)
        await Promise.resolve(work()).catch(() => undefined)
      } while (this.missed.has(name) && this.life)
    } finally {
      this.pulling.delete(name)
    }
  }

  private async pull(queryKey: QueryKey) {
    const { queries } = this.deps
    const behind = queries.isFetching({ queryKey }) > 0
    await queries.invalidateQueries({ queryKey }, { cancelRefetch: false })
    if (behind) await queries.invalidateQueries({ queryKey }, { cancelRefetch: false })
  }

  private session = (sessionId: string | undefined) =>
    sessionId ? this.pull(keys.session(this.hostId, sessionId)) : undefined
  private sessions = (projectId: string) => this.pull(["host", this.hostId, "sessions", projectId])
  private project = (projectId: string) =>
    Promise.all([
      this.pull(["host", this.hostId, "project", projectId]),
      this.pull(["host", this.hostId, "records"]),
    ])
}

const scopeOf = (bootstrap: Bootstrap) =>
  bootstrap.grants
    .map(grant => `${grant.projectId}:${[...grant.capabilities].sort().join(",")}`)
    .sort()
    .join("|")

const identity = () => new ApiError("identity", "identity_changed")
