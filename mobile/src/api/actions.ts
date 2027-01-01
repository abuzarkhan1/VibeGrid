import { createStore, type StoreApi } from "zustand/vanilla"
import type { Clock, Vault } from "../app/ports"
import { allows } from "../security/grants"
import type { HostClient } from "./client"
import { ApiError, asApiError } from "./errors"
import type { Bootstrap, Operation, OperationKind, Receipt } from "./generated/contract"

export type DeliveryState =
  | "sending"
  | "checking"
  | "accepted"
  | "applied"
  | "rejected"
  | "unknown"
  | "undelivered"

export type Delivery = {
  id: string
  kind: OperationKind
  projectId: string
  sessionId?: string
  state: DeliveryState
  code?: string
  resultId?: string
  runId?: string
  at: number
}

export const settled = (state: DeliveryState) =>
  state === "applied" || state === "rejected" || state === "undelivered" || state === "unknown"

type Kept = Pick<Delivery, "id" | "kind" | "projectId" | "sessionId" | "at">

type Deps = {
  client: Pick<HostClient, "submit" | "receipt" | "host">
  clock: Clock
  vault: Vault
  uuid: () => string
  bootstrap: () => Bootstrap | undefined
  writable: () => boolean
  wait?: (ms: number) => Promise<void>
}

const KEEP_MS = 24 * 60 * 60 * 1000
const LOOKUPS = [400, 800, 1500, 2500, 4000, 6000, 8000, 10000, 15000, 15000]

export const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

export class Actions {
  readonly store: StoreApi<{ deliveries: Record<string, Delivery> }> = createStore(() => ({ deliveries: {} }))
  private writing: Promise<void> = Promise.resolve()

  constructor(private readonly deps: Deps) {}

  private get key() {
    return `pending/${this.deps.client.host.hostId}`
  }

  private set(delivery: Delivery) {
    this.store.setState(({ deliveries }) => {
      const next = { ...deliveries, [delivery.id]: delivery }
      const ids = Object.keys(next)
      if (ids.length > 100) for (const id of ids.slice(0, ids.length - 100)) delete next[id]
      return { deliveries: next }
    })
    return delivery
  }

  private remember(change: (kept: Kept[]) => Kept[]) {
    this.writing = this.writing
      .then(async () => {
        const next = change(await this.kept())
        if (next.length) await this.deps.vault.write(this.key, JSON.stringify(next))
        else await this.deps.vault.remove(this.key)
      })
      .catch(() => undefined)
    return this.writing
  }

  private async kept(): Promise<Kept[]> {
    try {
      const list = JSON.parse((await this.deps.vault.read(this.key)) ?? "[]") as Kept[]
      return list.filter(item => this.deps.clock.now() - item.at < KEEP_MS)
    } catch {
      return []
    }
  }

  private merge(delivery: Delivery, receipt: Receipt): Delivery {
    return this.set({
      ...delivery,
      state: receipt.state,
      ...(receipt.code ? { code: receipt.code } : {}),
      ...(receipt.sessionId ? { sessionId: receipt.sessionId } : {}),
      ...(receipt.resultId ? { resultId: receipt.resultId } : {}),
      ...(receipt.runId ? { runId: receipt.runId } : {}),
    })
  }

  async submit(op: Operation, expectedRevision: string, id: string = this.deps.uuid()): Promise<Delivery> {
    const bootstrap = this.deps.bootstrap()
    const base: Delivery = {
      id,
      kind: op.kind,
      projectId: op.projectId,
      ...("sessionId" in op ? { sessionId: op.sessionId } : {}),
      state: "sending",
      at: this.deps.clock.now(),
    }
    if (!bootstrap || !this.deps.writable())
      return this.set({ ...base, state: "undelivered", code: "network" })
    if (!allows(bootstrap, op)) return this.set({ ...base, state: "rejected", code: "forbidden" })
    this.set(base)
    await this.remember(kept => [
      ...kept.filter(item => item.id !== id),
      { id, kind: base.kind, projectId: base.projectId, sessionId: base.sessionId, at: base.at },
    ])
    let result: Delivery
    try {
      const receipt = await this.deps.client.submit({ id, epoch: bootstrap.epoch, expectedRevision, op })
      const merged = this.merge(base, receipt)
      result = receipt.state === "accepted" ? await this.follow(merged) : merged
    } catch (error) {
      const failure = asApiError(error)
      result = uncertain(failure)
        ? await this.follow(this.set({ ...base, state: "checking" }))
        : this.set({ ...base, state: "rejected", code: failure.code })
    }
    if (result.state !== "unknown") await this.remember(kept => kept.filter(item => item.id !== id))
    return result
  }

  private async follow(delivery: Delivery): Promise<Delivery> {
    const wait = this.deps.wait ?? pause
    let missing = 0
    let last = delivery
    for (const delay of LOOKUPS) {
      await wait(delay)
      try {
        const receipt = await this.deps.client.receipt(delivery.id)
        if (receipt.state !== "accepted") return this.merge(last, receipt)
        last = this.merge(last, receipt)
        missing = 0
      } catch (error) {
        const failure = asApiError(error)
        if (failure.kind === "missing") {
          missing += 1
          if (missing >= 3) return this.set({ ...last, state: "undelivered", code: "network" })
        } else if (!uncertain(failure)) {
          return this.set({ ...last, state: "unknown", code: failure.code })
        }
      }
    }
    return this.set({ ...last, state: "unknown" })
  }

  recheck(id: string): Promise<Delivery> | undefined {
    const delivery = this.store.getState().deliveries[id]
    if (!delivery || (delivery.state !== "unknown" && delivery.state !== "undelivered")) return undefined
    return this.follow(this.set({ ...delivery, state: "checking" })).then(async result => {
      if (result.state !== "unknown") await this.remember(kept => kept.filter(item => item.id !== id))
      return result
    })
  }

  async reconcile() {
    const running = this.store.getState().deliveries
    const waiting = (await this.kept()).filter(item => {
      const state = running[item.id]?.state
      return !state || state === "unknown"
    })
    await Promise.all(
      waiting.map(async item => {
        const result = await this.follow(this.set({ ...item, state: "checking" }))
        if (result.state !== "unknown")
          await this.remember(kept => kept.filter(entry => entry.id !== item.id))
      }),
    )
  }
}

const uncertain = (failure: ApiError) =>
  failure.kind === "network" ||
  failure.kind === "timeout" ||
  failure.kind === "contract" ||
  (failure.kind === "aborted" && failure.code === "aborted")
