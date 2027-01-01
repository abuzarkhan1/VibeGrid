import type { Clock, Http, Keys, Reply, Transport } from "../app/ports"
import { ApiError, asApiError, kindOf } from "./errors"
import type { Action, Contracts, Receipt } from "./generated/contract"
import * as validators from "./generated/validators"
import type { EventLog } from "./log"

export const PROTOCOL = 1
const PROOF = "vibegrid-mobile/v1"
const EXPANDED = 24 * 1024 * 1024

export type HostAddress = { hostId: string; origin: string; deviceId: string; keyId: string }

export const proofMessage = (hostId: string, deviceId: string, audience: string, nonce: string) =>
  [PROOF, hostId, deviceId, audience, nonce].join("\n")

export function check<Name extends keyof Contracts>(name: Name, value: unknown): Contracts[Name] {
  if (!validators[name](value)) throw new ApiError("contract", "contract_mismatch")
  return value as Contracts[Name]
}

export function linked(signal: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController()
  let expired = false
  const stop = () => controller.abort()
  if (signal?.aborted) stop()
  signal?.addEventListener("abort", stop)
  const timer = setTimeout(() => {
    expired = true
    controller.abort()
  }, timeoutMs)
  return {
    signal: controller.signal,
    expired: () => expired,
    done: () => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", stop)
    },
  }
}

type Call = {
  method: "GET" | "POST" | "PUT" | "DELETE"
  path: string
  body?: string | Uint8Array
  headers?: Record<string, string>
  signal?: AbortSignal
  timeoutMs?: number
}

export async function send(http: Http, origin: string, call: Call, log?: EventLog): Promise<Reply> {
  const url = `${origin}/mobile/v1${call.path}`
  const scope = linked(call.signal, call.timeoutMs ?? 15000)
  let reply: Reply
  try {
    reply = await http({
      method: call.method,
      url,
      headers: {
        accept: "application/json",
        "x-vibegrid-protocol": String(PROTOCOL),
        ...(typeof call.body === "string" ? { "content-type": "application/json" } : {}),
        ...call.headers,
      },
      body: call.body,
      signal: scope.signal,
    })
  } catch {
    if (scope.expired()) throw new ApiError("timeout", "timeout")
    if (call.signal?.aborted) throw new ApiError("aborted", "aborted")
    throw new ApiError("network", "network")
  } finally {
    scope.done()
  }
  if (reply.url && !reply.url.startsWith(`${origin}/`)) throw new ApiError("identity", "identity_changed")
  if (reply.status >= 300 && reply.status < 400) throw new ApiError("identity", "identity_changed")
  if (reply.status >= 200 && reply.status < 300) return reply
  let code = reply.status === 503 ? "unavailable" : "rejected"
  let requestId: string | undefined
  let retryAfterMs: number | undefined
  try {
    const failure = check("Failure", JSON.parse(await reply.text()))
    code = failure.code
    requestId = failure.requestId
    retryAfterMs = failure.retryAfterMs
  } catch {
    const header = Number(reply.header("retry-after"))
    if (header > 0) retryAfterMs = header * 1000
  }
  log?.add("warning", code, { id: requestId })
  throw new ApiError(kindOf(reply.status, code), code, requestId, retryAfterMs)
}

export async function json(reply: Reply): Promise<unknown> {
  if (reply.status === 204) return null
  const text = await reply.text()
  if (text.length > EXPANDED) throw new ApiError("too_large", "too_large")
  try {
    return JSON.parse(text)
  } catch {
    throw new ApiError("contract", "contract_mismatch")
  }
}

type Deps = { http: Http; keys: Keys; clock: Clock; log: EventLog }

export class HostClient implements Transport {
  private token: { value: string; expires: number } | null = null
  private proving: Promise<string> | null = null
  private readonly life = new AbortController()
  readonly samples: { at: number; ms: number }[] = []

  constructor(readonly host: HostAddress, private readonly deps: Deps) {}

  get closed() {
    return this.life.signal.aborted
  }

  close() {
    this.token = null
    this.life.abort()
  }

  forgetToken() {
    this.token = null
  }

  private async prove(signal: AbortSignal): Promise<string> {
    const { http, keys, clock, log } = this.deps
    const { hostId, origin, deviceId, keyId } = this.host
    const post = async (path: string, body: unknown) =>
      json(await send(http, origin, { method: "POST", path, body: JSON.stringify(body), signal }, log))
    const challenge = check("Challenged", await post("/auth/challenge", { deviceId }))
    if (challenge.hostId !== hostId || challenge.audience !== origin) {
      throw new ApiError("identity", "identity_changed")
    }
    const signature = await keys.sign(
      keyId,
      proofMessage(hostId, deviceId, challenge.audience, challenge.nonce),
    )
    const token = check("Token", await post("/auth/prove", { deviceId, nonce: challenge.nonce, signature }))
    this.token = { value: token.token, expires: clock.now() + token.expiresInMs - 30000 }
    return token.token
  }

  private bearer() {
    if (this.token && this.token.expires > this.deps.clock.now()) return Promise.resolve(this.token.value)
    this.proving ??= this.prove(this.life.signal).finally(() => {
      this.proving = null
    })
    return this.proving
  }

  private async call(call: Call, measured = false): Promise<Reply> {
    if (this.closed) throw new ApiError("aborted", "aborted")
    const both = linked(call.signal, call.timeoutMs ?? 15000)
    const stop = () => both.done()
    const relay = new AbortController()
    const abort = () => relay.abort()
    both.signal.addEventListener("abort", abort)
    this.life.signal.addEventListener("abort", abort)
    const attempt = async () => {
      const token = await this.bearer()
      const started = this.deps.clock.now()
      const reply = await send(
        this.deps.http,
        this.host.origin,
        { ...call, signal: relay.signal, headers: { ...call.headers, authorization: `Bearer ${token}` } },
        this.deps.log,
      )
      if (measured) this.sample(this.deps.clock.now() - started)
      return reply
    }
    try {
      try {
        return await attempt()
      } catch (error) {
        if (asApiError(error).kind !== "unauthorized") throw error
        this.token = null
        return await attempt()
      }
    } catch (error) {
      const failure = asApiError(error)
      if (failure.kind === "aborted" && both.expired()) throw new ApiError("timeout", "timeout")
      throw failure
    } finally {
      stop()
      both.signal.removeEventListener("abort", abort)
      this.life.signal.removeEventListener("abort", abort)
    }
  }

  private sample(ms: number) {
    this.samples.push({ at: this.deps.clock.now(), ms })
    if (this.samples.length > 5) this.samples.shift()
  }

  async read(path: string, signal: AbortSignal): Promise<unknown> {
    return json(await this.call({ method: "GET", path, signal }, !path.startsWith("/events")))
  }

  async get<Name extends keyof Contracts>(name: Name, path: string, signal: AbortSignal, timeoutMs?: number) {
    const measured = !path.startsWith("/events") && !path.startsWith("/terminal")
    return check(name, await json(await this.call({ method: "GET", path, signal, timeoutMs }, measured)))
  }

  async post(path: string, body: unknown, signal?: AbortSignal, timeoutMs?: number) {
    return json(await this.call({ method: "POST", path, body: JSON.stringify(body), signal, timeoutMs }))
  }

  async put(path: string, body: Uint8Array, headers: Record<string, string>, signal?: AbortSignal) {
    return json(
      await this.call({
        method: "PUT",
        path,
        body,
        headers: { "content-type": "application/octet-stream", ...headers },
        signal,
        timeoutMs: 60000,
      }),
    )
  }

  async remove(path: string) {
    await this.call({ method: "DELETE", path })
  }

  async bytes(path: string, signal: AbortSignal) {
    const reply = await this.call({ method: "GET", path, signal, timeoutMs: 30000 })
    return {
      type: reply.header("content-type") ?? "application/octet-stream",
      total: Number(reply.header("x-total-size") ?? 0),
      bytes: await reply.bytes(),
    }
  }

  async submit(action: Action): Promise<Receipt> {
    check("Action", action)
    return check("Receipt", await this.post("/actions", action, undefined, 30000))
  }

  async receipt(id: string, signal?: AbortSignal): Promise<Receipt> {
    return check("Receipt", await json(await this.call({ method: "GET", path: `/actions/${id}`, signal })))
  }
}

export function query(path: string, params: Record<string, string | number | boolean | undefined>) {
  const parts = Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== false)
    .map(([key, value]) => `${key}=${encodeURIComponent(value === true ? "1" : String(value))}`)
  return parts.length ? `${path}?${parts.join("&")}` : path
}
