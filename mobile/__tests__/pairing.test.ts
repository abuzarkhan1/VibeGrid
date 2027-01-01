import { Hosts } from "../src/api/hosts"
import { EventLog } from "../src/api/log"
import { cleanCode, groupCode, manualInvite, originOf, Pairing, parseInvite } from "../src/api/pairing"
import { fakePorts, FIXTURE_ORIGIN } from "../src/dev/fakePorts"

const qr = (change: object = {}) =>
  JSON.stringify({ v: 1, h: "studio-7f3a", o: FIXTURE_ORIGIN, i: "invite", s: "secret", ...change })

test.each([
  ["studio.tail1.ts.net", 443, "https://studio.tail1.ts.net"],
  ["Studio.Tail1.ts.net.", 8443, "https://studio.tail1.ts.net:8443"],
  ["studio.tail1.ts.net", 22, null],
  ["example.com", 443, null],
  ["user@studio.tail1.ts.net", 443, null],
  ["studio.tail1.ts.net/path", 443, null],
  ["192.168.1.4", 443, null],
  ["-bad.ts.net", 443, null],
])("address %s:%s", (host, port, expected) => {
  expect(originOf(host, port)).toBe(expected)
})

test("only a VibeGrid code is accepted", () => {
  expect(parseInvite("https://example.com")).toBe("not_vibegrid")
  expect(parseInvite(qr({ v: 2 }))).toBe("newer_version")
  expect(parseInvite(qr({ o: "http://studio.fixture.ts.net" }))).toBe("bad_address")
  expect(parseInvite(qr({ s: 4 }))).toBe("not_vibegrid")
  expect(parseInvite("x".repeat(2000))).toBe("not_vibegrid")
  expect(parseInvite(qr())).toMatchObject({ origin: FIXTURE_ORIGIN, inviteId: "invite" })
})

test("codes survive pasting with spaces and lower case", () => {
  expect(cleanCode(" abcde-fgh23 ")).toBe("ABCDEFGH23")
  expect(groupCode("abcdefgh23")).toBe("ABCDE FGH23")
  expect(manualInvite("studio.tail1.ts.net", "", "abcde fgh23").invite).toEqual({
    origin: "https://studio.tail1.ts.net",
    code: "ABCDEFGH23",
  })
  expect(manualInvite("bad", "1", "x").invite).toBeNull()
})

function setup(change: Partial<ReturnType<typeof fakePorts>> = {}) {
  const ports = { ...fakePorts({ paired: false }), ...change }
  const removed: string[] = []
  const keys = { ...ports.keys, remove: async (id: string) => void removed.push(id) }
  const hosts = new Hosts(ports.vault, keys)
  const pairing = new Pairing({
    http: ports.http,
    keys,
    clock: ports.clock,
    log: new EventLog(ports.clock),
    uuid: ports.uuid,
    label: "Pixel 9",
    known: () => hosts.store.getState().hosts,
    save: hosts.add,
    wait: () => Promise.resolve(),
  })
  return { ports, hosts, pairing, removed }
}

test("pairing saves the computer only after the key is proven", async () => {
  const { hosts, pairing, removed } = setup()
  await hosts.load()
  const steps: string[] = []
  pairing.store.subscribe(view => steps.push(view.state.step))
  await pairing.start({ origin: FIXTURE_ORIGIN, hostId: "studio-7f3a", inviteId: "i", secret: "s" })
  expect(steps).toEqual(["idle", "contacting", "waiting", "verifying", "paired"])
  expect(hosts.active()).toMatchObject({ hostId: "studio-7f3a", name: "Studio Mac" })
  expect(removed).toEqual([])
})

test("a different computer behind the code is refused and its key removed", async () => {
  const { hosts, pairing, removed } = setup()
  await hosts.load()
  await pairing.start({ origin: FIXTURE_ORIGIN, hostId: "other", inviteId: "i", secret: "s" })
  expect(pairing.store.getState().state).toMatchObject({ step: "failed", code: "identity_changed" })
  expect(hosts.active()).toBeNull()
  expect(removed).toHaveLength(1)
})

test("a denial ends the attempt without trying again", async () => {
  const base = fakePorts({ paired: false })
  let starts = 0
  const { pairing, hosts, removed } = setup({
    http: async request => {
      if (request.url.endsWith("/pair/start")) starts += 1
      const answer = await base.http(request)
      return request.url.endsWith("/pair/status")
        ? { ...answer, text: async () => JSON.stringify({ state: "denied" }) }
        : answer
    },
  })
  await hosts.load()
  await pairing.start({ origin: FIXTURE_ORIGIN, code: "ABCDEFGH23" })
  expect(pairing.store.getState().state.step).toBe("denied")
  expect(starts).toBe(1)
  expect(removed).toHaveLength(1)
})

test("forgetting a computer clears its key and private data only", async () => {
  const { ports, hosts, removed } = setup()
  await hosts.load()
  const host = {
    hostId: "a",
    name: "A",
    origin: FIXTURE_ORIGIN,
    deviceId: "d",
    keyId: "ka",
    pairedAt: 1,
    lastSeen: 1,
  }
  await hosts.add(host)
  await hosts.add({ ...host, hostId: "b", keyId: "kb" })
  ports.memory.set("drafts/a", "{}")
  ports.memory.set("drafts/b", "{}")
  await hosts.forget("b")
  expect(removed).toEqual(["kb"])
  expect(hosts.active()?.hostId).toBe("a")
  expect(ports.memory.has("drafts/a")).toBe(true)
  expect(ports.memory.has("drafts/b")).toBe(false)
})

test("damaged saved computers are reported and never trusted", async () => {
  const { ports, hosts } = setup()
  ports.memory.set("hosts", JSON.stringify({ hosts: [{ hostId: "a", origin: "http://evil" }] }))
  await hosts.load()
  expect(hosts.store.getState()).toMatchObject({ corrupt: true, hosts: [] })
})
