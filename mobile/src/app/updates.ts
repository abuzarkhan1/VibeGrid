import { createStore, type StoreApi } from "zustand/vanilla"
import { Stored } from "../state/stored"
import type { Build, Ports } from "./ports"

export const FEED = "https://thevibegrid.com/updates/android.json"
const FILES = "https://thevibegrid.com/updates/android/"
const DAY = 86400000
const HOUR = 3600000
const PATIENCE = 15000
const LIMIT = 100 * 1024 * 1024

export type Offer = {
  version: string
  versionCode: number
  url: string
  sha256: string
  bytes: number
  minimumSdk: number
  minimumDesktop: string
  notes: string[]
}

export type Step =
  | "idle"
  | "checking"
  | "downloading"
  | "verifying"
  | "ready"
  | "allow"
  | "installing"
  | "done"

const PROBLEMS = {
  unreachable: { title: "Could not check for updates", detail: "thevibegrid.com did not answer. Try again." },
  feed: { title: "Could not check for updates", detail: "The answer was not valid. Try again later." },
  network: { title: "The download stopped", detail: "It continues from here when you try again." },
  space: { title: "Not enough space", detail: "Free some storage on this phone, then try again." },
  damaged: { title: "The file was not complete", detail: "It was deleted. Download it again." },
  gone: { title: "This version was replaced", detail: "Check again for the newest one." },
  signature: {
    title: "This is not the same app",
    detail: "It was signed with a different key. Get VibeGrid from the website.",
  },
  blocked: { title: "This phone blocks installs", detail: "Ask whoever manages it, or check its settings." },
  incompatible: { title: "This phone can not run it", detail: "The new version needs another device." },
  failed: { title: "Android did not install it", detail: "Nothing changed. Try again." },
} as const
export type ProblemCode = keyof typeof PROBLEMS
export const problemCopy = (code: ProblemCode) => PROBLEMS[code]

const ALIASES: Record<string, ProblemCode | null> = {
  stopped: null,
  cancelled: null,
  hidden: null,
  missing: "damaged",
  other: "signature",
  old: "gone",
}

export function problemOf(code: unknown): ProblemCode | null {
  const name = typeof code === "string" ? code : ""
  const alias = ALIASES[name]
  if (alias !== undefined) return alias
  return name in PROBLEMS ? (name as ProblemCode) : "failed"
}

const codeOf = (error: unknown) => (error as { code?: unknown } | null)?.code
const whole = (value: unknown, most: number): value is number =>
  Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= most

function parseOffer(value: unknown, applicationId?: string): Offer | null {
  const source = value as (Offer & { applicationId?: unknown }) | null
  if (!source || typeof source !== "object") return null
  const { version, versionCode, url, sha256, bytes, minimumSdk, minimumDesktop, notes } = source
  const valid =
    (applicationId === undefined || source.applicationId === applicationId) &&
    /^\d{1,3}\.\d{1,3}\.\d{1,3}(-beta\.\d{1,3})?$/.test(version) &&
    url === `${FILES}VibeGrid-${version}.apk` &&
    /^[0-9a-f]{64}$/.test(sha256) &&
    /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(minimumDesktop) &&
    whole(versionCode, 2100000000) &&
    whole(bytes, LIMIT) &&
    whole(minimumSdk, 1000) &&
    Array.isArray(notes)
  if (!valid) return null
  const lines = notes.filter((note): note is string => typeof note === "string" && !!note.trim())
  return {
    version,
    versionCode,
    url,
    sha256,
    bytes,
    minimumSdk,
    minimumDesktop,
    notes: lines.slice(0, 12).map(note => note.trim().slice(0, 200)),
  }
}

export function parseFeed(value: unknown, applicationId: string): { offer: Offer | null } | null {
  const source = value as { schema?: unknown; release?: unknown } | null
  if (source?.schema !== 1) return null
  if (source.release === null) return { offer: null }
  const offer = parseOffer(source.release, applicationId)
  return offer && { offer }
}

export const newer = (offer: Offer | null, build: Build) =>
  offer && offer.versionCode > build.versionCode && offer.minimumSdk <= build.sdk ? offer : null

export function versionLabel({ versionName, versionCode }: Pick<Build, "versionName" | "versionCode">) {
  const beta = versionCode % 100
  return versionCode > 100 && beta > 0 && beta < 99 ? `${versionName}-beta.${beta}` : versionName
}

export function olderThan(version: string | undefined, minimum: string) {
  const parts = (text: string) => text.split(/[-+]/)[0]?.split(".").map(Number) ?? []
  if (!version || !/^\d+\.\d+\.\d+/.test(version)) return false
  const have = parts(version)
  for (const [at, want] of parts(minimum).entries()) {
    const got = have[at] ?? 0
    if (got !== want) return got < want
  }
  return false
}

type Memory = { automatic: boolean; checkedAt: number; hidden: number; offer: Offer | null }
const BLANK: Memory = { automatic: true, checkedAt: 0, hidden: 0, offer: null }

function parseMemory(value: unknown): Memory {
  const source = (value ?? {}) as Partial<Record<keyof Memory, unknown>>
  const number = (key: "checkedAt" | "hidden") =>
    Number.isSafeInteger(source[key]) ? (source[key] as number) : 0
  return {
    automatic: source.automatic !== false,
    checkedAt: number("checkedAt"),
    hidden: number("hidden"),
    offer: parseOffer(source.offer),
  }
}

export type Progress = { step: Step; received: number; problem: ProblemCode | null }

export class Updates {
  readonly memory: Stored<Memory>
  readonly store: StoreApi<Progress> = createStore(
    (): Progress => ({ step: "idle", received: 0, problem: null }),
  )
  readonly supported: boolean
  private tried = Number.NEGATIVE_INFINITY
  private drops: (() => void)[] = []

  constructor(
    private readonly ports: Pick<Ports, "http" | "clock" | "vault" | "updater"> & {
      device: Pick<Ports["device"], "build">
    },
    private readonly present: () => boolean,
  ) {
    this.memory = new Stored(ports.vault, "updates", BLANK, parseMemory)
    this.supported = ports.device.build.flavor !== "beta"
  }

  private set(change: Partial<Progress>) {
    this.store.setState(change)
  }

  private get step() {
    return this.store.getState().step
  }

  private get busy() {
    return this.step !== "idle" && this.step !== "ready" && this.step !== "allow"
  }

  async load() {
    await this.memory.load()
    if (!this.supported) return
    const { updater, device } = this.ports
    if (!this.drops.length)
      this.drops = [
        updater.onProgress(received => {
          const total = this.memory.get().offer?.bytes ?? 0
          if (this.step !== "downloading" && this.step !== "verifying") return
          this.set({ received, step: received >= total ? "verifying" : "downloading" })
        }),
        updater.onOutcome(outcome => this.settle(outcome)),
      ]
    const { offer } = this.memory.get()
    const next = newer(offer, device.build)
    if (!next) {
      if (offer) {
        this.memory.set({ offer: null })
        void updater.clear().catch(() => undefined)
      }
      this.set({ step: "idle", received: 0, problem: null })
      return
    }
    const ready = await updater.ready(next.sha256, next.bytes).catch(() => false)
    this.set({ step: ready ? "ready" : "idle", received: ready ? next.bytes : 0, problem: null })
  }

  dispose() {
    this.drops.forEach(drop => drop())
    this.drops = []
  }

  async reset() {
    if (this.supported) await this.ports.updater.clear().catch(() => undefined)
    await this.load()
  }

  async returned() {
    if (!this.supported) return
    if (this.step === "allow") {
      if (await this.ports.updater.canInstall().catch(() => false)) {
        this.set({ step: "ready" })
        if (this.present()) await this.install()
      }
      return
    }
    await this.glance()
  }

  async glance() {
    const { automatic, checkedAt } = this.memory.get()
    const now = this.ports.clock.now()
    const since = now - checkedAt
    if (!this.supported || !automatic || (since >= 0 && since < DAY)) return
    if (now - this.tried >= 0 && now - this.tried < HOUR) return
    await this.check(true)
  }

  async check(quiet = false) {
    if (!this.supported || this.busy) return
    const before = this.step
    const { clock, http, device, updater } = this.ports
    this.tried = clock.now()
    if (!quiet) this.set({ step: "checking", problem: null })
    const stop = new AbortController()
    const timer = setTimeout(() => stop.abort(), PATIENCE)
    let problem: ProblemCode = "unreachable"
    try {
      const reply = await http({
        method: "GET",
        url: FEED,
        headers: { Accept: "application/json" },
        signal: stop.signal,
      })
      if (reply.status !== 200) throw new Error("status")
      const text = await reply.text()
      problem = "feed"
      const feed = text.length < 20000 ? parseFeed(JSON.parse(text), device.build.applicationId) : null
      if (!feed) throw new Error("feed")
      if (quiet && this.step !== before) return
      const old = this.memory.get().offer
      const next = newer(feed.offer, device.build)
      this.memory.set({ offer: next, checkedAt: clock.now() })
      if (next && old?.sha256 === next.sha256) this.set({ step: before, problem: null })
      else {
        if (old) await updater.clear().catch(() => undefined)
        this.set({ step: "idle", received: 0, problem: null })
      }
    } catch {
      if (!quiet) this.set({ step: before, problem })
    } finally {
      clearTimeout(timer)
    }
  }

  async download() {
    const { offer } = this.memory.get()
    if (!offer || this.busy) return
    if (this.step === "ready" || this.step === "allow") return this.install()
    this.set({ step: "downloading", received: 0, problem: null })
    try {
      await this.ports.updater.download(offer.url, offer.sha256, offer.bytes, offer.versionCode)
    } catch (error) {
      const code = codeOf(error)
      this.set({ step: "idle", received: 0, problem: problemOf(code) })
      if (code === "gone" || code === "old") await this.check(true)
      return
    }
    this.set({ step: "ready", received: offer.bytes })
    if (this.present()) await this.install()
  }

  stop() {
    if (this.step === "downloading" || this.step === "verifying") this.ports.updater.stop()
  }

  async install() {
    const { offer } = this.memory.get()
    const { updater } = this.ports
    if (!offer || (this.busy && this.step !== "installing")) return
    if (!(await updater.canInstall().catch(() => false))) {
      this.set({ step: "allow", problem: null })
      return
    }
    this.set({ step: "installing", problem: null })
    try {
      await updater.install(offer.sha256, offer.versionCode)
    } catch (error) {
      const code = codeOf(error)
      this.settle(typeof code === "string" ? code : "failed")
    }
  }

  async allow() {
    try {
      await this.ports.updater.allow()
    } catch (error) {
      const problem = problemOf(codeOf(error))
      if (problem) this.set({ step: "ready", problem })
    }
  }

  hide() {
    this.memory.set({ hidden: this.memory.get().offer?.versionCode ?? 0 })
  }

  private settle(outcome: string) {
    if (outcome === "done") {
      this.set({ step: "done", problem: null })
      return
    }
    const problem = problemOf(outcome)
    const lost = problem === "damaged" || problem === "gone" || problem === "signature"
    this.set({ step: lost ? "idle" : "ready", received: 0, problem })
  }
}
