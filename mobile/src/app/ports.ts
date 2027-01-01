import type { Action, Receipt } from "../api/generated/contract"

export interface Transport {
  read(path: string, signal: AbortSignal): Promise<unknown>
  submit(action: Action): Promise<Receipt>
}
export type Clock = { now(): number }
export type Keys = { sign(hostId: string, challenge: string): Promise<string> }
export type Connectivity = { subscribe(fn: (online: boolean) => void): () => void }
export type Feedback = { confirm(): void }
export const enabled = (...checks: (boolean | undefined)[]) =>
  checks.length > 0 && checks.every(flag => flag === true)

export type Network = { online: boolean; metered: boolean; vpn: boolean; id: string }
export type Probe = { dns: boolean; tcp: boolean; tls: boolean; detail: string }
export type Hinge = { left: number; top: number; right: number; bottom: number; separating: boolean }
export type PublicKey = { x: string; y: string; hardware: boolean }
export type Picked = {
  id: string
  name: string
  mimeType: string
  size: number
  width: number
  height: number
  thumbnail: string
}
export type Shared = { text: string; files: Picked[] }
export type Unsubscribe = () => void

export interface DeviceKeys extends Keys {
  create(hostId: string): Promise<PublicKey>
  exists(hostId: string): Promise<boolean>
  remove(hostId: string): Promise<void>
}

export interface Vault {
  read(name: string): Promise<string | null>
  write(name: string, value: string): Promise<void>
  remove(name: string): Promise<void>
  names(prefix: string): Promise<string[]>
  size(prefix: string): Promise<number>
}

export type AuthResult = "ok" | "cancelled" | "locked_out" | "unavailable"

export interface Guard {
  support(): Promise<{ secure: boolean; biometric: boolean }>
  authenticate(title: string, reason: string): Promise<AuthResult>
  setProtected(on: boolean): void
  integrity(): Promise<string[]>
  copy(text: string, sensitive: boolean): Promise<string>
  clearCopy(id: string): Promise<boolean>
  paste(): Promise<string>
}

export type Build = {
  flavor: "fixture" | "beta" | "production"
  applicationId: string
  versionName: string
  versionCode: number
  sdk: number
  model: string
  fingerprint: string
}

export interface Device {
  build: Build
  network(): Promise<Network>
  onNetwork(fn: (network: Network) => void): Unsubscribe
  onHinge(fn: (hinge: Hinge) => void): Unsubscribe
  onMemory(fn: () => void): Unsubscribe
  onShortcut(fn: (name: string) => void): Unsubscribe
  probe(host: string, port: number): Promise<Probe>
  tailscaleInstalled(): Promise<boolean>
  haptic(kind: "select" | "success" | "warning"): void
  systemColors(): Promise<{
    accent: string
    accentLight: string
    neutral: string
    neutralLight: string
  } | null>
  powerSaver(): Promise<boolean>
  setBars(light: boolean): void
  updateGlance(waiting: number, syncedAt: number): void
  holdKeys(on: boolean): void
  clearGlance(): void
  launchLink(): Promise<string | null>
  onLink(fn: (link: string) => void): Unsubscribe
  open(url: string): Promise<void>
}

export interface Picker {
  photos(limit: number): Promise<Picked[]>
  files(limit: number): Promise<Picked[]>
  camera(): Promise<Picked[]>
  read(id: string, offset: number, length: number): Promise<string>
  release(id: string): Promise<void>
  releaseAll(): Promise<void>
  size(): Promise<number>
  takeShared(): Promise<Shared | null>
  onShared(fn: () => void): Unsubscribe
  save(name: string, mimeType: string, text: string): Promise<boolean>
  share(name: string, mimeType: string, text: string): Promise<boolean>
}

export type VoiceEvent = { kind: "partial" | "final" | "error" | "level"; text: string }

export interface Voice {
  onDevice(): Promise<boolean>
  start(locale: string): Promise<void>
  stop(): void
  cancel(): void
  subscribe(fn: (event: VoiceEvent) => void): Unsubscribe
}

export type Channel = "pending" | "completed" | "failed"

export interface Alerts {
  allowed(): Promise<boolean>
  request(): Promise<boolean>
  show(channel: Channel, key: string, title: string, body: string, link: string): Promise<boolean>
  cancel(key: string): void
  cancelAll(): void
}

export interface Updater {
  download(url: string, sha256: string, bytes: number, versionCode: number): Promise<void>
  stop(): void
  ready(sha256: string, bytes: number): Promise<boolean>
  clear(): Promise<void>
  canInstall(): Promise<boolean>
  allow(): Promise<void>
  install(sha256: string, versionCode: number): Promise<void>
  onProgress(fn: (received: number) => void): Unsubscribe
  onOutcome(fn: (outcome: string) => void): Unsubscribe
}

export type Permission = "camera" | "microphone"

export type Request = {
  method: "GET" | "POST" | "PUT" | "DELETE"
  url: string
  headers: Record<string, string>
  body?: string | Uint8Array
  signal?: AbortSignal
}
export type Reply = {
  status: number
  url: string
  header(name: string): string | null
  text(): Promise<string>
  bytes(): Promise<Uint8Array>
}
export type Http = (request: Request) => Promise<Reply>

export interface Ports {
  clock: Clock
  http: Http
  keys: DeviceKeys
  vault: Vault
  guard: Guard
  device: Device
  picker: Picker
  voice: Voice
  alerts: Alerts
  updater: Updater
  permit(permission: Permission): Promise<"granted" | "denied" | "blocked">
  openSettings(): Promise<void>
  uuid(): string
}
