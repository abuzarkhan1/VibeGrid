import { QueryClient } from "@tanstack/react-query"
import { createStore, type StoreApi } from "zustand/vanilla"
import { deliver, newAlerts } from "../alerts/local"
import { Actions } from "../api/actions"
import { HostClient } from "../api/client"
import { Connection } from "../api/connection"
import { ApiError } from "../api/errors"
import type { Bootstrap } from "../api/generated/contract"
import { type HostRecord, Hosts } from "../api/hosts"
import { EventLog } from "../api/log"
import { Pairing } from "../api/pairing"
import { Uploads } from "../api/uploads"
import { Clipboard } from "../security/clipboard"
import { Lock } from "../security/lock"
import { Bookmarks } from "../state/bookmarks"
import { DraftBook } from "../state/composer"
import { ScopedBook } from "../state/scoped"
import { SeenBook } from "../state/seen"
import { preferences } from "../state/preferences"
import type { Ports, Shared } from "./ports"
import { Updates } from "./updates"

export type Resolution = {
  id: string
  title: string
  projectId: string
  sessionId: string
  outcome: string
  at: number
}

export type DecisionState = { step: "sending" | "checking" | "done" | "failed"; text: string }

export class HostSession {
  readonly client: HostClient
  readonly connection: Connection
  readonly actions: Actions
  readonly uploads: Uploads
  readonly drafts: DraftBook
  readonly bookmarks: Bookmarks
  readonly seen: SeenBook
  readonly scoped: ScopedBook
  readonly resolved: StoreApi<{ items: Resolution[] }> = createStore(() => ({ items: [] as Resolution[] }))
  readonly answered = new Map<string, string>()
  readonly decisions: StoreApi<{ entries: Record<string, DecisionState> }> = createStore(() => ({
    entries: {} as Record<string, DecisionState>,
  }))

  constructor(readonly host: HostRecord, private readonly app: AppModel) {
    const { ports, log, queries } = app
    this.client = new HostClient(host, { http: ports.http, keys: ports.keys, clock: ports.clock, log })
    this.connection = new Connection({
      client: this.client,
      queries,
      clock: ports.clock,
      log,
      saver: app.saving,
      onBootstrap: (next, previous) => this.synced(next, previous),
      onReady: () => void this.actions.reconcile(),
    })
    this.actions = new Actions({
      client: this.client,
      clock: ports.clock,
      vault: ports.vault,
      uuid: ports.uuid,
      bootstrap: this.connection.bootstrap,
      writable: this.connection.writable,
    })
    this.uploads = new Uploads(this.client, ports.picker)
    this.drafts = new DraftBook(ports.vault, host.hostId, ports.clock)
    this.bookmarks = new Bookmarks(ports.vault, host.hostId)
    this.seen = new SeenBook(ports.vault, host.hostId, ports.clock.now())
    this.scoped = new ScopedBook(ports.vault, host.hostId)
  }

  private synced(next: Bootstrap, previous: Bootstrap | undefined) {
    const { ports, prefs, hosts } = this.app
    const now = ports.clock.now()
    const open = new Set(next.pending.map(entry => entry.id))
    const closed = (previous?.pending ?? []).filter(entry => !open.has(entry.id))
    if (closed.length) {
      const items = closed.map(entry => ({
        id: entry.id,
        title: entry.title,
        projectId: entry.projectId,
        sessionId: entry.sessionId,
        outcome: this.answered.get(entry.id) ?? "Answered on your computer or expired",
        at: now,
      }))
      this.resolved.setState(state => ({ items: [...items, ...state.items].slice(0, 100) }))
      for (const entry of closed) ports.alerts.cancel(`pending:${entry.id}`)
    }
    void deliver(ports.alerts, newAlerts(next, previous, prefs.get().alerts, this.host.hostId)).catch(
      () => undefined,
    )
    void hosts.seen(this.host.hostId, next.hostName, now)
    ports.device.updateGlance(next.pending.length, now)
    const projects = new Set(next.projects.map(project => project.id))
    this.bookmarks.retain(projects)
    this.scoped.retain(projects)
  }

  async load() {
    await Promise.all([this.drafts.load(), this.bookmarks.load(), this.seen.load(), this.scoped.load()])
    this.seen.set({})
  }

  close() {
    this.connection.stop()
    this.client.close()
    this.uploads.clear()
    void this.drafts.flush()
    void this.seen.flush()
  }
}

export class AppModel {
  readonly log: EventLog
  readonly hosts: Hosts
  readonly prefs: ReturnType<typeof preferences>
  readonly lock: Lock
  readonly clipboard: Clipboard
  readonly pairing: Pairing
  readonly updates: Updates
  readonly queries = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30000,
        gcTime: 5 * 60000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        networkMode: "always",
        retry: (count, error) =>
          count < 2 &&
          error instanceof ApiError &&
          (error.kind === "network" || error.kind === "timeout" || error.code === "owner_busy"),
      },
      mutations: { retry: false, networkMode: "always" },
    },
  })
  readonly current: StoreApi<{
    session: HostSession | null
    ready: boolean
    metered: boolean
    paused: boolean
  }> = createStore(() => ({
    session: null as HostSession | null,
    ready: false,
    metered: false,
    paused: false,
  }))
  readonly shared: StoreApi<{ value: Shared | null }> = createStore(() => ({ value: null as Shared | null }))
  readonly links: StoreApi<{ next: string | null }> = createStore(() => ({ next: null as string | null }))
  private visible = true
  private readonly drops: (() => void)[] = []

  constructor(readonly ports: Ports) {
    this.log = new EventLog(ports.clock)
    this.hosts = new Hosts(ports.vault, ports.keys)
    this.prefs = preferences(ports.vault)
    this.lock = new Lock(
      ports.guard,
      ports.clock,
      this.prefs.get,
      () => this.hosts.store.getState().hosts.length > 0,
    )
    this.clipboard = new Clipboard(ports.guard, () => this.prefs.get().clearClipboard)
    this.updates = new Updates(ports, () => this.visible && !this.lock.store.getState().locked)
    this.pairing = new Pairing({
      http: ports.http,
      keys: ports.keys,
      clock: ports.clock,
      log: this.log,
      uuid: ports.uuid,
      label: ports.device.build.model || "Android phone",
      known: () => this.hosts.store.getState().hosts,
      save: async (host, replaced) => {
        await this.hosts.add(host, replaced)
        await this.open(host)
      },
    })
  }

  saving = () => {
    const { dataSaver } = this.prefs.get()
    return dataSaver === "on" || (dataSaver === "auto" && (this.current.getState().metered || this.lowPower))
  }

  async boot() {
    const { device } = this.ports
    await Promise.all([this.prefs.load(), this.hosts.load(), this.updates.load()])
    await this.lock.init()
    this.protect()
    this.drops.push(
      device.onNetwork(network => {
        this.current.setState({ metered: network.metered })
        this.current.getState().session?.connection.networkChanged(network)
      }),
      device.onMemory(() => {
        this.queries.removeQueries({ type: "inactive" })
      }),
      this.lock.store.subscribe((view, before) => {
        if (view.locked !== before.locked) this.follow()
      }),
    )
    this.drops.push(
      device.onLink(next => this.links.setState({ next })),
      this.ports.picker.onShared(() => void this.receive()),
    )
    const host = this.hosts.active()
    if (host) await this.open(host)
    this.current.setState({ ready: true })
    this.links.setState({ next: await device.launchLink().catch(() => null) })
    void this.receive()
    void this.updates.glance()
    const network = await device.network().catch(() => null)
    if (network) {
      this.current.setState({ metered: network.metered })
      this.current.getState().session?.connection.networkChanged(network)
    }
  }

  private async receive() {
    const value = await this.ports.picker.takeShared().catch(() => null)
    if (value) this.shared.setState({ value })
  }

  dispose() {
    this.drops.forEach(drop => drop())
    this.updates.dispose()
    this.current.getState().session?.close()
    this.queries.clear()
  }

  private lowPower = false

  private follow() {
    const { session, paused } = this.current.getState()
    if (this.visible)
      void this.ports.device.powerSaver().then(
        on => {
          this.lowPower = on
        },
        () => undefined,
      )
    if (this.visible && !paused && !this.lock.store.getState().locked) session?.connection.start()
    else {
      session?.connection.stop()
      session?.client.forgetToken()
    }
  }

  private shields = 0

  shield() {
    this.shields += 1
    this.protect()
    let held = true
    return () => {
      if (!held) return
      held = false
      this.shields -= 1
      this.protect()
    }
  }

  protect() {
    this.ports.guard.setProtected(this.shields > 0 || this.prefs.get().protectScreen)
  }

  pause(paused: boolean) {
    this.current.setState({ paused })
    this.follow()
  }

  background() {
    this.visible = false
    this.lock.left()
    this.follow()
    const { session } = this.current.getState()
    void session?.drafts.flush()
  }

  async foreground() {
    await this.lock.returned()
    this.visible = true
    this.follow()
    void this.updates.returned()
  }

  async open(host: HostRecord) {
    const previous = this.current.getState().session
    if (previous) {
      previous.close()
      this.queries.clear()
      this.ports.alerts.cancelAll()
    }
    const session = new HostSession(host, this)
    await session.load()
    this.current.setState({ session, paused: false })
    this.follow()
  }

  async activate(hostId: string) {
    if (this.current.getState().session?.host.hostId === hostId) return
    await this.hosts.activate(hostId)
    const host = this.hosts.active()
    if (host) await this.open(host)
  }

  async forget(hostId: string): Promise<{ revoked: boolean }> {
    const { session } = this.current.getState()
    let revoked = false
    const host = this.hosts.store.getState().hosts.find(item => item.hostId === hostId)
    if (host) {
      const active =
        session?.host.hostId === hostId
          ? session.client
          : new HostClient(host, { ...this.ports, log: this.log })
      try {
        await active.post("/devices/forget", {}, undefined, 8000)
        revoked = true
      } catch {
        revoked = false
      }
      if (active !== session?.client) active.close()
    }
    if (session?.host.hostId === hostId) {
      session.close()
      this.current.setState({ session: null })
      this.queries.clear()
      this.ports.alerts.cancelAll()
      this.ports.device.clearGlance()
      await this.ports.picker.releaseAll().catch(() => undefined)
    }
    await this.hosts.forget(hostId)
    const next = this.hosts.active()
    if (next) await this.open(next)
    return { revoked }
  }

  async reset() {
    this.current.getState().session?.close()
    this.current.setState({ session: null })
    this.queries.clear()
    this.ports.alerts.cancelAll()
    this.ports.device.clearGlance()
    await this.ports.picker.releaseAll().catch(() => undefined)
    await this.hosts.reset()
    await this.prefs.load()
    await this.updates.reset()
    await this.lock.init()
  }
}
