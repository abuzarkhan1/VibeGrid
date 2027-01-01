import { QueryObserver } from "@tanstack/react-query"
import { HostClient, proofMessage } from "../src/api/client"
import { backoff, keys } from "../src/api/connection"
import { EventLog } from "../src/api/log"
import { statusCopy } from "../src/api/connectivity"
import { fakePorts, FIXTURE_ORIGIN } from "../src/dev/fakePorts"
import { session, until } from "./support/session"

const state = (it: ReturnType<typeof session>) => it.connection.store.getState().state

test("the proof message matches the desktop", () => {
  expect(proofMessage("h", "d", "https://a.ts.net", "n")).toBe(
    "vibegrid-mobile/v1\nh\nd\nhttps://a.ts.net\nn",
  )
})

test("connects, keeps one verified snapshot and follows changes", async () => {
  const it = session()
  it.connection.start()
  await until(() => state(it) === "ready")
  expect(it.connection.bootstrap()?.projects).toHaveLength(3)
  it.host.resolve("ask-tests")
  await until(() => it.connection.bootstrap()?.pending.length === 2)
  it.connection.stop()
  expect(state(it)).toBe("idle")
})

test("a desktop restart starts from a fresh snapshot", async () => {
  const it = session()
  it.connection.start()
  await until(() => state(it) === "ready")
  it.queries.setQueryData(keys.session(it.host.hostId, "fixture"), { stale: true })
  it.host.restart()
  await until(() => it.connection.bootstrap()?.epoch === it.host.epoch)
  expect(it.queries.getQueryData(keys.session(it.host.hostId, "fixture"))).toBeUndefined()
  it.connection.stop()
})

test("a removed phone loses its cached content and stops asking", async () => {
  const it = session()
  it.connection.start()
  await until(() => state(it) === "ready")
  it.host.revoke()
  await until(() => state(it) === "revoked")
  expect(it.connection.bootstrap()).toBeUndefined()
  expect(it.connection.writable()).toBe(false)
})

test("losing one project drops only its content", async () => {
  const it = session()
  it.connection.start()
  await until(() => state(it) === "ready")
  const id = it.host.hostId
  it.queries.setQueryData(keys.session(id, "fixture"), { session: { projectId: "p-shop" } })
  it.queries.setQueryData(keys.session(id, "guide"), { session: { projectId: "p-docs" } })
  it.queries.setQueryData(keys.records(id, "usage"), { providers: [] })
  delete it.host.grants["p-shop"]
  it.host.emit("invalidate", "p-docs")
  await until(() => it.connection.bootstrap()?.projects.length === 2)
  expect(it.queries.getQueryData(keys.session(id, "fixture"))).toBeUndefined()
  expect(it.queries.getQueryData(keys.session(id, "guide"))).toBeDefined()
  expect(it.queries.getQueryData(keys.records(id, "usage"))).toBeUndefined()
  it.connection.stop()
})

test("no network keeps the last sync time and blocks writes", async () => {
  const it = session()
  it.connection.start()
  await until(() => state(it) === "ready")
  it.host.offline = true
  it.connection.networkChanged({ online: true, metered: false, vpn: true, id: "wifi" })
  it.connection.networkChanged({ online: true, metered: true, vpn: true, id: "cell" })
  await until(() => state(it) === "reconnecting")
  const view = it.connection.store.getState()
  expect(view.lastSync).not.toBeNull()
  expect(it.connection.writable()).toBe(false)
  expect(statusCopy(view, it.ports.clock).detail).toMatch(/^(Trying again in \d+ s|Last synced \d\d:\d\d)$/)
  it.host.offline = false
  it.connection.retry()
  await until(() => state(it) === "ready")
  it.connection.stop()
})

test("a closed VibeGrid is shown as such", async () => {
  const it = session({ scenario: "ownerMissing" })
  it.connection.start()
  await until(() => state(it) === "owner_missing")
  expect(it.connection.writable()).toBe(false)
  it.connection.stop()
})

test("another computer at the same address is refused", async () => {
  const ports = fakePorts()
  const client = new HostClient(
    { hostId: "someone-else", origin: FIXTURE_ORIGIN, deviceId: "d", keyId: "k" },
    { ...ports, log: new EventLog(ports.clock) },
  )
  await expect(client.get("Bootstrap", "/bootstrap", new AbortController().signal)).rejects.toMatchObject({
    kind: "identity",
  })
})

test("a redirect is never followed", async () => {
  const ports = fakePorts()
  const client = new HostClient(
    { hostId: "h", origin: FIXTURE_ORIGIN, deviceId: "d", keyId: "k" },
    {
      ...ports,
      log: new EventLog(ports.clock),
      http: async () => ({
        status: 200,
        url: "https://evil.example/mobile/v1/auth/challenge",
        header: () => null,
        text: async () => "{}",
        bytes: async () => new Uint8Array(),
      }),
    },
  )
  await expect(client.read("/bootstrap", new AbortController().signal)).rejects.toMatchObject({
    kind: "identity",
  })
})

test("an expired token is renewed once", async () => {
  const ports = fakePorts()
  let proofs = 0
  let refused = false
  const client = new HostClient(
    { hostId: ports.host.hostId, origin: FIXTURE_ORIGIN, deviceId: "d", keyId: "k" },
    {
      ...ports,
      log: new EventLog(ports.clock),
      http: async request => {
        if (request.url.endsWith("/auth/prove")) proofs += 1
        if (request.url.endsWith("/bootstrap") && !refused) {
          refused = true
          return {
            status: 401,
            url: request.url,
            header: () => null,
            text: async () => JSON.stringify({ code: "unauthorized", requestId: "r" }),
            bytes: async () => new Uint8Array(),
          }
        }
        return ports.http(request)
      },
    },
  )
  await client.get("Bootstrap", "/bootstrap", new AbortController().signal)
  expect(proofs).toBe(2)
})

test("waits grow, honor the desktop and stay bounded", () => {
  expect([1, 2, 3, 4, 5, 6, 40].map(count => backoff(count, 0.5))).toEqual([
    1000, 2000, 4000, 8000, 16000, 30000, 30000,
  ])
  expect(backoff(1, 0, 9000)).toBe(9000)
})

test("the log keeps codes only", () => {
  const log = new EventLog({ now: () => 1 })
  log.add("error", "GET https://studio.ts.net/secret", { id: "has space" })
  expect(log.recent()).toEqual([{ at: 1, severity: "error", code: "other" }])
  for (let index = 0; index < 300; index += 1) log.add("info", "ok")
  expect(log.recent()).toHaveLength(200)
})

test("a slow reply is kept while newer changes arrive, then read once more", async () => {
  const it = session()
  it.connection.start()
  await until(() => state(it) === "ready")
  const queryKey = keys.session(it.host.hostId, "guide")
  let started = 0
  let aborted = 0
  const release: (() => void)[] = []
  const watch = new QueryObserver(it.queries, {
    queryKey,
    queryFn: ({ signal }) => {
      started += 1
      const turn = started
      signal.addEventListener("abort", () => (aborted += 1))
      return turn === 1 ? { turn } : new Promise(resolve => release.push(() => resolve({ turn })))
    },
  })
  const drop = watch.subscribe(() => undefined)
  await until(() => started === 1 && !watch.getCurrentResult().isFetching)
  it.host.emit("block", "p-docs", "guide")
  await until(() => started === 2)
  for (let step = 0; step < 3; step += 1) {
    it.host.emit("block", "p-docs", "guide")
    await new Promise(resolve => setTimeout(resolve, 220))
  }
  expect([started, aborted]).toEqual([2, 0])
  release[0]?.()
  await until(() => started === 3)
  release[1]?.()
  await until(() => (it.queries.getQueryData(queryKey) as { turn: number }).turn === 3)
  await new Promise(resolve => setTimeout(resolve, 250))
  expect([started, aborted]).toEqual([3, 0])
  drop()
  it.connection.stop()
})

test("an approval does not wait behind a slower refresh", async () => {
  const it = session()
  it.connection.start()
  await until(() => state(it) === "ready")
  it.host.emit("summary", "p-shop", "fixture")
  await new Promise(resolve => setTimeout(resolve, 20))
  const from = Date.now()
  it.host.resolve("ask-tests")
  await until(() => it.connection.bootstrap()?.pending.length === 2)
  expect(Date.now() - from).toBeLessThan(600)
  it.connection.stop()
})

test("a quiet refresh leaves the snapshot untouched", async () => {
  const it = session()
  it.connection.start()
  await until(() => state(it) === "ready")
  const before = it.connection.bootstrap()
  it.host.emit("block", "p-docs", "guide")
  await it.connection.refresh()
  expect(it.connection.bootstrap()).toBe(before)
  it.connection.stop()
})
