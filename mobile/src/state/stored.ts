import { createStore, type StoreApi } from "zustand/vanilla"
import type { Vault } from "../app/ports"

export class Stored<Value extends object> {
  readonly store: StoreApi<Value & { loaded: boolean }>
  private timer: ReturnType<typeof setTimeout> | null = null
  private writing: Promise<void> = Promise.resolve()

  constructor(
    private readonly vault: Vault,
    private readonly name: string,
    private readonly initial: Value,
    private readonly parse: (value: unknown) => Value,
    private readonly delay = 0,
  ) {
    this.store = createStore(() => ({ ...initial, loaded: false }))
  }

  async load() {
    let value = this.initial
    try {
      const text = await this.vault.read(this.name)
      if (text) value = this.parse(JSON.parse(text))
    } catch {
      value = this.initial
    }
    this.store.setState({ ...value, loaded: true })
  }

  get = (): Value => this.store.getState()

  set(change: Partial<Value>) {
    this.store.setState(change as Partial<Value & { loaded: boolean }>)
    if (this.timer) clearTimeout(this.timer)
    if (this.delay) this.timer = setTimeout(() => void this.flush(), this.delay)
    else void this.flush()
  }

  flush() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const { loaded, ...value } = this.store.getState()
    if (!loaded) return this.writing
    this.writing = this.writing
      .then(() => this.vault.write(this.name, JSON.stringify(value)))
      .catch(() => undefined)
    return this.writing
  }

  async clear() {
    if (this.timer) clearTimeout(this.timer)
    this.store.setState(this.initial as Partial<Value & { loaded: boolean }>)
    await this.vault.remove(this.name)
  }
}
