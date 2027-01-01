import type { Build, Picked, Ports, Reply, VoiceEvent } from "../app/ports"
import { FEED } from "../app/updates"
import { FakeHost, type FakeOptions } from "./fakeHost"

export const FIXTURE_ORIGIN = "https://studio.fixture.ts.net"

const build: Build = {
  flavor: "fixture",
  applicationId: "com.vibegrid.mobile.fixture",
  versionName: "0.1.0",
  versionCode: 1,
  sdk: 36,
  model: "Pixel 9",
  fingerprint: "FIXTURE",
}

const photo: Picked = {
  id: "photo-1",
  name: "cart-total.png",
  mimeType: "image/png",
  size: 400000,
  width: 1280,
  height: 800,
  thumbnail: "",
}

const reply = (value: unknown): Reply => {
  const text = JSON.stringify(value)
  return {
    status: 200,
    url: FEED,
    header: () => "application/json",
    text: async () => text,
    bytes: async () => new TextEncoder().encode(text),
  }
}

export const NEXT_RELEASE = {
  applicationId: build.applicationId,
  version: "0.2.0",
  versionCode: 20099,
  url: "https://thevibegrid.com/updates/android/VibeGrid-0.2.0.apk",
  sha256: "5".repeat(64),
  bytes: 41943040,
  minimumSdk: 29,
  minimumDesktop: "0.22.0",
  notes: [
    "Chats open faster",
    "Reply to a request from the alert",
    "Terminal keeps its size when you rotate",
  ],
}

export type FakePorts = Ports & {
  host: FakeHost
  memory: Map<string, string>
  feedback: string[]
  copied: string[]
}

type Options = FakeOptions & { paired?: boolean; secure?: boolean; update?: boolean }

export function fakePorts(options: Options = {}): FakePorts {
  const host = new FakeHost(options)
  const memory = new Map<string, string>()
  const now = options.now ?? (() => Date.now())
  const voice = new Set<(event: VoiceEvent) => void>()
  const feedback: string[] = []
  const copied: string[] = []
  const progress = new Set<(received: number) => void>()
  const outcome = new Set<(name: string) => void>()
  const pause = (ms: number) => new Promise<void>(done => setTimeout(done, options.stepMs ?? ms))
  let halted = false
  let finished = false
  let permitted = false
  let count = 0
  if (options.paired !== false) {
    const paired = {
      hostId: host.hostId,
      name: "Studio Mac",
      origin: FIXTURE_ORIGIN,
      deviceId: host.deviceId,
      keyId: "fixture-key",
      pairedAt: now() - 172800000,
      lastSeen: now(),
    }
    memory.set("hosts", JSON.stringify({ hosts: [paired], activeId: host.hostId }))
  }
  const hear = (event: VoiceEvent) => voice.forEach(fn => fn(event))
  return {
    host,
    memory,
    feedback,
    copied,
    clock: { now },
    http: request =>
      request.url === FEED
        ? Promise.resolve(reply({ schema: 1, release: options.update ? NEXT_RELEASE : null }))
        : host.http(request),
    keys: {
      create: async () => ({ x: "A".repeat(43), y: "B".repeat(43), hardware: true }),
      sign: async () => "MEUCIQDfixtureSignatureThatIsLongEnoughForTheSchemaToAcceptItAAAA",
      exists: async () => true,
      remove: async () => undefined,
    },
    vault: {
      read: async name => memory.get(name) ?? null,
      write: async (name, value) => void memory.set(name, value),
      remove: async name => void memory.delete(name),
      names: async prefix => [...memory.keys()].filter(name => name.startsWith(prefix)),
      size: async prefix =>
        [...memory]
          .filter(([name]) => name.startsWith(prefix))
          .reduce((sum, [, value]) => sum + value.length, 0),
    },
    guard: {
      support: async () => ({ secure: options.secure !== false, biometric: true }),
      authenticate: async () => "ok",
      setProtected: () => undefined,
      integrity: async () => [],
      copy: async text => {
        copied.push(text)
        return `clip-${copied.length}`
      },
      clearCopy: async () => true,
      paste: async () => copied.at(-1) ?? "",
    },
    device: {
      build,
      network: async () => ({ online: true, metered: false, vpn: true, id: "wifi" }),
      onNetwork: () => () => undefined,
      onHinge: () => () => undefined,
      onShortcut: () => () => undefined,
      onMemory: () => () => undefined,
      probe: async () => ({ dns: true, tcp: true, tls: true, detail: "" }),
      tailscaleInstalled: async () => true,
      haptic: kind => void feedback.push(kind),
      systemColors: async () => ({
        accent: "#3F5F90",
        accentLight: "#A9C7FF",
        neutral: "#44474E",
        neutralLight: "#E2E2E9",
      }),
      powerSaver: async () => false,
      setBars: () => undefined,
      updateGlance: () => undefined,
      holdKeys: () => undefined,
      clearGlance: () => undefined,
      launchLink: async () => null,
      onLink: () => () => undefined,
      open: async () => undefined,
    },
    picker: {
      photos: async () => [{ ...photo, id: `photo-${(count += 1)}` }],
      files: async () => [
        {
          ...photo,
          id: `file-${(count += 1)}`,
          name: "notes.md",
          mimeType: "text/markdown",
          size: 900,
          width: 0,
          height: 0,
        },
      ],
      camera: async () => [
        { ...photo, id: `camera-${(count += 1)}`, name: "Photo.jpg", mimeType: "image/jpeg" },
      ],
      read: async () => "AAAA",
      release: async () => undefined,
      releaseAll: async () => undefined,
      size: async () => 0,
      takeShared: async () => null,
      onShared: () => () => undefined,
      save: async () => true,
      share: async () => true,
    },
    voice: {
      onDevice: async () => true,
      start: async () => {
        setTimeout(() => hear({ kind: "partial", text: "Check the cart" }), 300)
        setTimeout(() => hear({ kind: "final", text: "Check the cart totals" }), 900)
      },
      stop: () => undefined,
      cancel: () => undefined,
      subscribe: fn => {
        voice.add(fn)
        return () => voice.delete(fn)
      },
    },
    alerts: {
      allowed: async () => true,
      request: async () => true,
      show: async () => true,
      cancel: () => undefined,
      cancelAll: () => undefined,
    },
    updater: {
      download: async (_url, _sha256, total) => {
        halted = false
        for (let part = 1; part <= 40; part += 1) {
          await pause(110)
          if (halted) throw Object.assign(new Error("stopped"), { code: "stopped" })
          progress.forEach(fn => fn((total * part) / 40))
        }
        await pause(900)
        finished = true
      },
      stop: () => {
        halted = true
      },
      ready: async () => finished,
      clear: async () => {
        finished = false
      },
      canInstall: async () => permitted,
      allow: async () => {
        permitted = true
      },
      install: async () => undefined,
      onProgress: fn => {
        progress.add(fn)
        return () => progress.delete(fn)
      },
      onOutcome: fn => {
        outcome.add(fn)
        return () => outcome.delete(fn)
      },
    },
    permit: async () => "granted",
    openSettings: async () => undefined,
    uuid: () => {
      count += 1
      return `00000000-0000-4000-8000-${String(count).padStart(12, "0")}`
    },
  }
}
