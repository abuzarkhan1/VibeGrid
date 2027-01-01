import { createStore, type StoreApi } from "zustand/vanilla"
import type { Clock, DeviceKeys, Http, PublicKey } from "../app/ports"
import { check, HostClient, json, PROTOCOL, send } from "./client"
import { ApiError, asApiError } from "./errors"
import type { PairStarted } from "./generated/contract"
import type { HostRecord } from "./hosts"
import type { EventLog } from "./log"

export type Invite = { origin: string; hostId?: string; inviteId?: string; secret?: string; code?: string }

const PORTS = [443, 8443, 10000]
const HOST = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
const CODE = /^[A-Z2-7]{10}$/

export function originOf(host: string, port: number): string | null {
  const name = host.trim().toLowerCase().replace(/\.$/, "")
  if (!HOST.test(name) || !name.endsWith(".ts.net") || !PORTS.includes(port)) return null
  return port === 443 ? `https://${name}` : `https://${name}:${port}`
}

export function parseOrigin(value: string): string | null {
  const match = /^https:\/\/([a-zA-Z0-9.-]+)(?::(\d{1,5}))?\/?$/.exec(value.trim())
  return match ? originOf(match[1] as string, Number(match[2] ?? 443)) : null
}

export type InviteProblem = "not_vibegrid" | "newer_version" | "bad_address"

export function parseInvite(text: string): Invite | InviteProblem {
  if (text.length > 1024) return "not_vibegrid"
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return "not_vibegrid"
  }
  const invite = value as { v?: unknown; h?: unknown; o?: unknown; i?: unknown; s?: unknown } | null
  if (!invite || typeof invite !== "object" || typeof invite.v !== "number") return "not_vibegrid"
  if (invite.v !== PROTOCOL) return "newer_version"
  const parts = [invite.h, invite.o, invite.i, invite.s]
  if (!parts.every((part): part is string => typeof part === "string" && part.length > 0))
    return "not_vibegrid"
  const [hostId, address, inviteId, secret] = parts as [string, string, string, string]
  const origin = parseOrigin(address)
  if (!origin) return "bad_address"
  return { origin, hostId, inviteId, secret }
}

export const cleanCode = (text: string) =>
  text
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 10)
export const groupCode = (text: string) => {
  const code = cleanCode(text)
  return code.length > 5 ? `${code.slice(0, 5)} ${code.slice(5)}` : code
}

export function manualInvite(host: string, port: string, code: string) {
  const pasted = parseOrigin(host)
  const origin = pasted ?? originOf(host, Number(port || 443))
  const clean = cleanCode(code)
  return {
    hostError: origin ? null : "Enter the full address from your computer. It ends in .ts.net.",
    portError: PORTS.includes(Number(port || 443)) ? null : "Use 443, 8443 or 10000.",
    codeError: CODE.test(clean) ? null : "The code has 10 letters and numbers.",
    invite: origin && CODE.test(clean) ? ({ origin, code: clean } satisfies Invite) : null,
  }
}

export type PairingState =
  | { step: "idle" }
  | { step: "contacting"; origin: string }
  | { step: "waiting"; origin: string; started: PairStarted }
  | { step: "verifying"; started: PairStarted }
  | { step: "paired"; host: HostRecord }
  | { step: "denied" | "cancelled" | "expired" }
  | { step: "failed"; code: string; retryAfterMs?: number }

type Deps = {
  http: Http
  keys: DeviceKeys
  clock: Clock
  log: EventLog
  uuid: () => string
  label: string
  known: () => HostRecord[]
  save: (host: HostRecord, replaced: HostRecord | undefined) => Promise<void>
  wait?: (ms: number) => Promise<void>
}

export class Pairing {
  readonly store: StoreApi<{ state: PairingState }> = createStore(() => ({
    state: { step: "idle" } as PairingState,
  }))
  private life = new AbortController()
  private open: { origin: string; started: PairStarted } | null = null

  constructor(private readonly deps: Deps) {}

  private show(state: PairingState) {
    this.store.setState({ state })
  }

  reset() {
    this.life.abort()
    this.life = new AbortController()
    this.open = null
    this.show({ step: "idle" })
  }

  private async post(origin: string, path: string, body: unknown, signal: AbortSignal) {
    const call = { method: "POST" as const, path, body: JSON.stringify(body), signal }
    return json(await send(this.deps.http, origin, call, this.deps.log))
  }

  async start(invite: Invite) {
    this.reset()
    const { signal } = this.life
    const { keys, uuid, label } = this.deps
    const { origin } = invite
    const keyId = uuid()
    let saved = false
    this.show({ step: "contacting", origin })
    try {
      const key: PublicKey = await keys.create(keyId)
      const started = check(
        "PairStarted",
        await this.post(
          origin,
          "/pair/start",
          {
            ...(invite.code ? { code: invite.code } : { inviteId: invite.inviteId, secret: invite.secret }),
            publicJwk: { kty: "EC", crv: "P-256", x: key.x, y: key.y },
            label: label.slice(0, 60),
            protocol: PROTOCOL,
          },
          signal,
        ),
      )
      if (invite.hostId && invite.hostId !== started.hostId)
        throw new ApiError("identity", "identity_changed")
      this.open = { origin, started }
      this.show({ step: "waiting", origin, started })
      const deviceId = await this.poll(origin, started, signal)
      this.open = null
      if (!deviceId) return
      this.show({ step: "verifying", started })
      const host: HostRecord = {
        hostId: started.hostId,
        name: started.hostName,
        origin,
        deviceId,
        keyId,
        pairedAt: this.deps.clock.now(),
        lastSeen: this.deps.clock.now(),
      }
      const client = new HostClient(host, this.deps)
      const bootstrap = await client.get("Bootstrap", "/bootstrap", signal)
      client.close()
      if (bootstrap.hostId !== host.hostId) throw new ApiError("identity", "identity_changed")
      const replaced = this.deps.known().find(item => item.hostId === host.hostId)
      await this.deps.save(host, replaced)
      saved = true
      this.show({ step: "paired", host })
    } catch (error) {
      if (signal.aborted) return
      const failure = asApiError(error)
      this.show({ step: "failed", code: failure.code, retryAfterMs: failure.retryAfterMs })
    } finally {
      if (!saved) await keys.remove(keyId).catch(() => undefined)
    }
  }

  private async poll(origin: string, started: PairStarted, signal: AbortSignal) {
    const wait = this.deps.wait ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
    const body = { pendingId: started.pendingId, pollSecret: started.pollSecret }
    while (this.deps.clock.now() < started.expiresAt) {
      await wait(1500)
      if (signal.aborted) return null
      let answer
      try {
        answer = check("PairStatus", await this.post(origin, "/pair/status", body, signal))
      } catch (error) {
        const failure = asApiError(error)
        if (failure.kind === "network" || failure.kind === "timeout" || failure.kind === "throttled") continue
        throw failure
      }
      if (answer.state === "approved" && answer.deviceId) return answer.deviceId
      if (answer.state === "denied" || answer.state === "cancelled" || answer.state === "expired") {
        this.show({ step: answer.state })
        return null
      }
    }
    this.show({ step: "expired" })
    return null
  }

  async cancel() {
    const open = this.open
    this.life.abort()
    this.open = null
    this.show({ step: "cancelled" })
    if (!open) return
    const body = { pendingId: open.started.pendingId, pollSecret: open.started.pollSecret }
    await this.post(open.origin, "/pair/cancel", body, new AbortController().signal).catch(() => undefined)
  }
}
