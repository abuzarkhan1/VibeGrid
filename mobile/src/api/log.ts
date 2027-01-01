import type { Clock } from "../app/ports"

export type LogEvent = {
  at: number
  severity: "info" | "warning" | "error"
  code: string
  durationMs?: number
  id?: string
}

const CODE = /^[a-z][a-z0-9_.]{0,47}$/
const ID = /^[A-Za-z0-9-]{1,40}$/
const SIZE = 200

export class EventLog {
  private events: LogEvent[] = []

  constructor(private readonly clock: Clock) {}

  add(severity: LogEvent["severity"], code: string, extra: { durationMs?: number; id?: string } = {}) {
    const event: LogEvent = { at: this.clock.now(), severity, code: CODE.test(code) ? code : "other" }
    if (Number.isFinite(extra.durationMs)) event.durationMs = Math.round(extra.durationMs as number)
    if (extra.id && ID.test(extra.id)) event.id = extra.id
    this.events.push(event)
    if (this.events.length > SIZE) this.events.splice(0, this.events.length - SIZE)
  }

  recent = () => [...this.events]
  clear = () => {
    this.events = []
  }
}
