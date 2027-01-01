import type { Ports } from "../src/app/ports"
import {
  FEED,
  newer,
  olderThan,
  parseFeed,
  problemCopy,
  problemOf,
  Updates,
  versionLabel,
} from "../src/app/updates"
import { fakePorts, NEXT_RELEASE } from "../src/dev/fakePorts"

const DAY = 86400000
const APP = NEXT_RELEASE.applicationId
const feed = (change: object = {}) => ({ schema: 1, release: { ...NEXT_RELEASE, ...change } })
const coded = (code: string) => Object.assign(new Error(code), { code })

function setup(change: { update?: boolean; flavor?: "beta" } = {}) {
  const time = { now: 1000 * DAY }
  const fake = fakePorts({ stepMs: 0, now: () => time.now, update: change.update !== false })
  const asked: string[] = []
  const http = jest.fn<ReturnType<Ports["http"]>, Parameters<Ports["http"]>>(request => {
    asked.push(request.url)
    return fake.http(request)
  })
  const updater = {
    ...fake.updater,
    canInstall: jest.fn(async () => true),
    install: jest.fn(async () => undefined),
  }
  let outcome: (name: string) => void = () => undefined
  updater.onOutcome = fn => {
    outcome = fn
    return () => undefined
  }
  const device = { build: { ...fake.device.build, ...(change.flavor ? { flavor: change.flavor } : {}) } }
  const view = { present: true }
  const ports = { ...fake, http, updater, device }
  const make = () => new Updates(ports, () => view.present)
  return {
    make,
    updater,
    http,
    asked,
    time,
    view,
    device,
    tell: (name: string) => outcome(name),
    memory: fake.memory,
  }
}

test("only a complete release for this app is accepted", () => {
  expect(parseFeed(feed(), APP)?.offer?.version).toBe("0.2.0")
  expect(parseFeed({ schema: 1, release: null }, APP)).toEqual({ offer: null })
  for (const change of [
    { applicationId: "com.vibegrid.mobile" },
    { url: "https://example.com/VibeGrid-0.2.0.apk" },
    { url: "http://thevibegrid.com/updates/android/VibeGrid-0.2.0.apk" },
    { url: "https://thevibegrid.com/updates/android/VibeGrid-0.1.0.apk" },
    { version: "latest" },
    { sha256: "abc" },
    { bytes: 0 },
    { bytes: 1e9 },
    { versionCode: "20099" },
    { minimumDesktop: undefined },
    { notes: "text" },
  ])
    expect(parseFeed(feed(change), APP)).toBeNull()
  for (const value of [null, "", [], { schema: 2, release: null }]) expect(parseFeed(value, APP)).toBeNull()
})

test("an update must be newer and run on this Android version", () => {
  const { device } = setup()
  const offer = parseFeed(feed(), APP)?.offer ?? null
  expect(newer(offer, device.build)).toBe(offer)
  expect(newer(offer, { ...device.build, versionCode: 20099 })).toBeNull()
  expect(newer(offer, { ...device.build, sdk: 28 })).toBeNull()
  expect(newer(null, device.build)).toBeNull()
})

test("versions are named and compared as people read them", () => {
  expect(versionLabel({ versionName: "0.2.0", versionCode: 20003 })).toBe("0.2.0-beta.3")
  expect(versionLabel({ versionName: "0.2.0", versionCode: 20099 })).toBe("0.2.0")
  expect(versionLabel({ versionName: "0.1.0", versionCode: 1 })).toBe("0.1.0")
  expect(olderThan("0.21.0", "0.22.0")).toBe(true)
  expect(olderThan("0.22.0-beta.1", "0.22.0")).toBe(false)
  expect(olderThan("1.0.0", "0.22.0")).toBe(false)
  expect(olderThan("unknown", "0.22.0")).toBe(false)
  expect(olderThan(undefined, "0.22.0")).toBe(false)
})

test("the website is asked once a day, and never when that is off", async () => {
  const { make, asked, time } = setup()
  const updates = make()
  await updates.load()
  await updates.glance()
  await updates.glance()
  expect(asked).toEqual([FEED])
  time.now += DAY + 1
  updates.memory.set({ automatic: false })
  await updates.glance()
  expect(asked).toHaveLength(1)
  updates.memory.set({ automatic: true })
  await updates.glance()
  expect(asked).toHaveLength(2)
})

test("the request carries nothing about the phone", async () => {
  const { make, http } = setup()
  const updates = make()
  await updates.load()
  await updates.check()
  const [request] = http.mock.calls[0] ?? []
  expect(request).toMatchObject({ method: "GET", url: FEED, headers: { Accept: "application/json" } })
  expect(request?.body).toBeUndefined()
})

test("a quiet check fails silently and waits an hour, a check by hand says why", async () => {
  const { make, http, time } = setup()
  http.mockRejectedValue(new Error("offline"))
  const updates = make()
  await updates.load()
  await updates.glance()
  await updates.glance()
  expect(http).toHaveBeenCalledTimes(1)
  expect(updates.store.getState().problem).toBeNull()
  time.now += 3600001
  await updates.glance()
  expect(http).toHaveBeenCalledTimes(2)
  await updates.check()
  expect(updates.store.getState()).toMatchObject({ step: "idle", problem: "unreachable" })
})

test("one tap downloads, checks and opens the installer", async () => {
  const { make, updater } = setup()
  const updates = make()
  await updates.load()
  await updates.check()
  const steps = new Set<string>()
  updates.store.subscribe(view => steps.add(view.step))
  await updates.download()
  expect([...steps]).toEqual(["downloading", "verifying", "ready", "installing"])
  expect(updater.install).toHaveBeenCalledWith(NEXT_RELEASE.sha256, NEXT_RELEASE.versionCode)
})

test("nothing opens over another app, and the file is kept", async () => {
  const { make, updater, view } = setup()
  const updates = make()
  await updates.load()
  await updates.check()
  view.present = false
  await updates.download()
  expect(updater.install).not.toHaveBeenCalled()
  expect(updates.store.getState().step).toBe("ready")
})

test("the install continues after Android allowed it", async () => {
  const { make, updater } = setup()
  updater.canInstall.mockResolvedValue(false)
  const updates = make()
  await updates.load()
  await updates.check()
  await updates.download()
  expect(updates.store.getState().step).toBe("allow")
  await updates.returned()
  expect(updates.store.getState().step).toBe("allow")
  updater.canInstall.mockResolvedValue(true)
  await updates.returned()
  expect(updater.install).toHaveBeenCalledTimes(1)
})

test("a finished download survives a restart, an installed one is cleaned up", async () => {
  const world = setup()
  const first = world.make()
  await first.load()
  await first.check()
  world.view.present = false
  await first.download()
  await first.memory.flush()
  const second = world.make()
  await second.load()
  expect(second.store.getState().step).toBe("ready")
  world.device.build.versionCode = NEXT_RELEASE.versionCode
  const clear = jest.spyOn(world.updater, "clear")
  const third = world.make()
  await third.load()
  expect(third.memory.get().offer).toBeNull()
  expect(clear).toHaveBeenCalled()
})

test("stopping is not an error and other failures say what to do", async () => {
  const { make, updater, tell } = setup()
  const updates = make()
  await updates.load()
  await updates.check()
  for (const [code, problem] of [
    ["stopped", null],
    ["network", "network"],
    ["space", "space"],
    ["damaged", "damaged"],
    ["signature", "signature"],
    ["surprise", "failed"],
  ] as const) {
    updater.download = async () => Promise.reject(coded(code))
    await updates.download()
    expect(updates.store.getState()).toMatchObject({ step: "idle", problem })
  }
  updater.download = async () => undefined
  await updates.download()
  tell("cancelled")
  expect(updates.store.getState()).toMatchObject({ step: "ready", problem: null })
  await updates.install()
  tell("space")
  expect(updates.store.getState()).toMatchObject({ step: "ready", problem: "space" })
  await updates.install()
  tell("signature")
  expect(updates.store.getState()).toMatchObject({ step: "idle", problem: "signature" })
  expect(problemCopy(problemOf("nonsense") ?? "failed").title).toBeTruthy()
})

test("a withdrawn version is no longer offered", async () => {
  const { make, updater, http } = setup()
  const updates = make()
  await updates.load()
  await updates.check()
  http.mockResolvedValue({
    status: 200,
    url: FEED,
    header: () => null,
    text: async () => JSON.stringify({ schema: 1, release: null }),
    bytes: async () => new Uint8Array(),
  })
  updater.download = async () => Promise.reject(coded("gone"))
  await updates.download()
  expect(updates.memory.get().offer).toBeNull()
})

test("a hidden update stays hidden until the next one", async () => {
  const { make } = setup()
  const updates = make()
  await updates.load()
  await updates.check()
  updates.hide()
  expect(updates.memory.get().hidden).toBe(NEXT_RELEASE.versionCode)
})

test("a test build never asks the website", async () => {
  const { make, http } = setup({ flavor: "beta" })
  const updates = make()
  await updates.load()
  await updates.glance()
  await updates.check()
  expect(http).not.toHaveBeenCalled()
})
