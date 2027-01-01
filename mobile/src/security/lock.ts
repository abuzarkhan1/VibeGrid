import { createStore, type StoreApi } from "zustand/vanilla"
import type { AuthResult, Clock, Guard } from "../app/ports"
import type { LockTimeout } from "../state/preferences"

export type LockView = {
  locked: boolean
  covered: boolean
  secure: boolean
  asking: boolean
  result: AuthResult | null
}

type Policy = { lock: boolean; lockTimeout: LockTimeout }

export function shouldLock(policy: Policy, leftAt: number | null, now: number) {
  if (!policy.lock) return false
  return leftAt === null || now < leftAt || now - leftAt >= policy.lockTimeout * 1000
}

export class Lock {
  readonly store: StoreApi<LockView> = createStore(() => ({
    locked: true,
    covered: false,
    secure: false,
    asking: false,
    result: null as AuthResult | null,
  }))
  private leftAt: number | null = null

  constructor(
    private readonly guard: Guard,
    private readonly clock: Clock,
    private readonly policy: () => Policy,
    private readonly paired: () => boolean,
  ) {}

  async init() {
    const { secure } = await this.guard.support().catch(() => ({ secure: false }))
    const locked = this.paired() && secure && this.policy().lock
    this.store.setState({ secure, locked, covered: false })
  }

  left() {
    if (this.store.getState().asking) return
    this.leftAt = this.clock.now()
    this.store.setState({ covered: true })
  }

  async returned() {
    if (this.store.getState().asking) return
    const { secure } = await this.guard.support().catch(() => ({ secure: this.store.getState().secure }))
    const lock =
      this.store.getState().locked ||
      (this.paired() && secure && shouldLock(this.policy(), this.leftAt, this.clock.now()))
    this.leftAt = null
    this.store.setState({ covered: false, locked: lock, secure, result: null })
  }

  now() {
    if (this.paired() && this.store.getState().secure) this.store.setState({ locked: true, result: null })
  }

  async unlock() {
    if (this.store.getState().asking) return
    this.store.setState({ asking: true, result: null })
    const result = await this.guard
      .authenticate("Unlock VibeGrid", "Your chats stay hidden until you unlock.")
      .catch((): AuthResult => "cancelled")
    this.store.setState({ asking: false, result, locked: result !== "ok" })
  }

  async confirm(title: string, reason: string): Promise<boolean> {
    if (!this.store.getState().secure) return false
    this.store.setState({ asking: true })
    const result = await this.guard.authenticate(title, reason).catch((): AuthResult => "cancelled")
    this.store.setState({ asking: false, covered: false })
    return result === "ok"
  }
}
