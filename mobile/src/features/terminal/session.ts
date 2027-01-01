import { createStore, type StoreApi } from "zustand/vanilla"
import { query, type HostClient, check } from "../../api/client"
import { fromBase64, Utf8Decoder } from "../../api/encoding"
import { ApiError, asApiError } from "../../api/errors"
import { Terminal } from "./vt"

export type ShellState = "opening" | "live" | "reconnecting" | "closed" | "detached"
export type ShellView = {
  state: ShellState
  frame: number
  expiresAt: number | null
  code: string | null
  gap: boolean
  sending: boolean
}

type Client = Pick<HostClient, "get" | "post">
const CHUNK = 16 * 1024
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

export class ShellSession {
  readonly terminal: Terminal
  readonly store: StoreApi<ShellView> = createStore(() => ({
    state: "opening" as ShellState,
    frame: 0,
    expiresAt: null as number | null,
    code: null as string | null,
    gap: false,
    sending: false,
  }))
  private life: AbortController | null = null
  private cursor: string | undefined
  private sequence = 0
  private waiting = ""
  private pumping = false
  private grid: { cols: number; rows: number } | null = null
  private decoder = new Utf8Decoder()

  constructor(
    private readonly client: Client,
    readonly leaseId: string,
    cols = 80,
    rows = 24,
    private readonly wait: (ms: number) => Promise<void> = pause,
  ) {
    this.terminal = new Terminal(cols, rows)
    this.grid = { cols, rows }
  }

  private draw(change: Partial<ShellView> = {}) {
    this.store.setState(view => ({ ...change, frame: view.frame + 1 }))
  }

  async attach() {
    if (this.life) return
    const life = new AbortController()
    this.life = life
    this.store.setState({ state: this.cursor ? "reconnecting" : "opening", code: null })
    try {
      const { acknowledged } = (await this.client.post(
        "/terminal/input",
        { leaseId: this.leaseId, sequence: 1, data: "", ...this.grid },
        life.signal,
      )) as { acknowledged: number }
      this.sequence = Math.max(1, Number(acknowledged) || 0)
    } catch (error) {
      if (!life.signal.aborted) this.end(asApiError(error))
      return
    }
    void this.poll(life)
    void this.pump()
  }

  detach() {
    this.life?.abort()
    this.life = null
    this.waiting = ""
    if (this.store.getState().state !== "closed") this.store.setState({ state: "detached" })
  }

  private end(error: ApiError) {
    this.life?.abort()
    this.life = null
    this.waiting = ""
    this.store.setState({ state: "closed", code: error.code })
  }

  private async poll(life: AbortController) {
    let failures = 0
    while (!life.signal.aborted) {
      try {
        const part = check(
          "TerminalOutput",
          await this.client.get(
            "TerminalOutput",
            query("/terminal/output", { lease: this.leaseId, after: this.cursor }),
            life.signal,
            35000,
          ),
        )
        if (life.signal.aborted) return
        failures = 0
        this.cursor = part.cursor
        if (part.gap) this.decoder = new Utf8Decoder()
        const bytes = fromBase64(part.data)
        if (bytes.length) this.terminal.write(this.decoder.push(bytes))
        const replies = this.terminal.takeReplies()
        this.draw({
          state: "live",
          expiresAt: part.expiresAt ?? this.store.getState().expiresAt,
          gap: part.gap || this.store.getState().gap,
        })
        if (part.closed) return this.end(new ApiError("conflict", "shell_closed"))
        if (replies) this.type(replies)
      } catch (error) {
        if (life.signal.aborted) return
        const failure = asApiError(error)
        if (failure.kind === "reset") {
          this.cursor = undefined
          this.terminal.reset()
          this.draw({ gap: true })
          continue
        }
        if (failure.kind === "forbidden" || failure.kind === "conflict" || failure.kind === "missing") {
          return this.end(failure)
        }
        if (failure.kind === "unauthorized" || failure.kind === "identity") return this.end(failure)
        failures += 1
        this.waiting = ""
        this.store.setState({ state: "reconnecting", code: failure.code })
        if (failures > 8) return this.end(failure)
        await this.wait(Math.min(500 * 2 ** failures, 15000))
      }
    }
  }

  type(data: string) {
    const { state } = this.store.getState()
    if (state !== "live" && state !== "opening") return false
    this.waiting += data
    void this.pump()
    return true
  }

  resize(cols: number, rows: number) {
    const next = { cols: Math.max(20, Math.min(400, cols)), rows: Math.max(5, Math.min(200, rows)) }
    if (next.cols === this.terminal.cols && next.rows === this.terminal.rows) return
    this.terminal.resize(next.cols, next.rows)
    this.grid = next
    this.draw()
    void this.pump()
  }

  private async pump() {
    const { life } = this
    if (this.pumping || !life) return
    this.pumping = true
    try {
      while (!life.signal.aborted && this.sequence && (this.waiting || this.grid)) {
        const data = this.waiting.slice(0, CHUNK)
        this.waiting = this.waiting.slice(CHUNK)
        const { grid } = this
        this.grid = null
        const sequence = this.sequence + 1
        this.store.setState({ sending: true })
        await this.client.post(
          "/terminal/input",
          { leaseId: this.leaseId, sequence, data, ...grid },
          life.signal,
          10000,
        )
        this.sequence = sequence
      }
    } catch (error) {
      if (!life.signal.aborted) {
        const failure = asApiError(error)
        this.waiting = ""
        if (failure.code === "sequence_gap" || failure.kind === "network" || failure.kind === "timeout") {
          this.store.setState({ state: "reconnecting", code: "sequence_gap" })
          this.life?.abort()
          this.life = null
        } else this.end(failure)
      }
    } finally {
      this.pumping = false
      this.store.setState({ sending: false })
    }
  }
}
