import { session, until } from "./support/session"

const send = { kind: "send", projectId: "p-shop", sessionId: "fixture", text: "Review cart totals" } as const

async function ready(options: Parameters<typeof session>[0] = {}) {
  const it = session(options)
  it.connection.start()
  await until(() => it.connection.writable())
  return it
}

test("a lost answer is checked and the message is never sent twice", async () => {
  const it = await ready({ scenario: "lostAck" })
  const states: string[] = []
  it.actions.store.subscribe(view => states.push(Object.values(view.deliveries).at(-1)?.state ?? ""))
  const result = await it.actions.submit(send, "t1")
  expect(result.state).toBe("applied")
  expect(states).toContain("checking")
  expect(it.host.calls).toBe(1)
  expect([...it.ports.memory.keys()].filter(name => name.startsWith("pending/"))).toEqual([])
  it.connection.stop()
})

test("a request that never arrived is reported as not delivered", async () => {
  const it = await ready()
  const real = it.client.submit.bind(it.client)
  it.client.submit = async () => {
    const { ApiError } = jest.requireActual<typeof import("../src/api/errors")>("../src/api/errors")
    throw new ApiError("network", "network")
  }
  const result = await it.actions.submit(send, "t1")
  expect(result.state).toBe("undelivered")
  expect(it.host.calls).toBe(0)
  it.client.submit = real
  await it.actions.submit(send, "t1", result.id)
  await it.actions.submit(send, "t1", result.id)
  expect(it.host.calls).toBe(1)
  it.connection.stop()
})

test("an unfinished action is looked up again after a restart", async () => {
  const it = await ready()
  it.host.receipts.set("11111111-2222-4333-8444-555555555555", {
    body: "",
    hidden: 0,
    receipt: { id: "11111111-2222-4333-8444-555555555555", state: "applied" },
  })
  it.ports.memory.set(
    `pending/${it.host.hostId}`,
    JSON.stringify([
      { id: "11111111-2222-4333-8444-555555555555", kind: "send", projectId: "p-shop", at: Date.now() },
    ]),
  )
  await it.actions.reconcile()
  expect(it.actions.store.getState().deliveries["11111111-2222-4333-8444-555555555555"]?.state).toBe(
    "applied",
  )
  expect(it.host.calls).toBe(0)
  it.connection.stop()
})

test("an action without permission never leaves the phone", async () => {
  const it = await ready({ scenario: "readOnly" })
  const result = await it.actions.submit(send, "t1")
  expect(result).toMatchObject({ state: "rejected", code: "forbidden" })
  expect(it.host.receipts.size).toBe(0)
  it.connection.stop()
})

test("nothing is written while offline", async () => {
  const it = session()
  const result = await it.actions.submit(send, "t1")
  expect(result.state).toBe("undelivered")
  expect(it.host.calls).toBe(0)
})

test("a request answered elsewhere is refused with a clear reason", async () => {
  const it = await ready()
  it.host.resolve("ask-tests")
  const result = await it.actions.submit(
    {
      kind: "decide",
      projectId: "p-shop",
      sessionId: "fixture",
      decisionId: "ask-tests",
      runId: "run-1",
      answer: "once",
    },
    "ask-tests",
  )
  expect(result).toMatchObject({ state: "rejected", code: "already_resolved" })
  it.connection.stop()
})
