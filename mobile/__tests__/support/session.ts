import { QueryClient } from "@tanstack/react-query"
import { Actions } from "../../src/api/actions"
import { HostClient } from "../../src/api/client"
import { Connection } from "../../src/api/connection"
import type { Bootstrap } from "../../src/api/generated/contract"
import { EventLog } from "../../src/api/log"
import type { FakeOptions } from "../../src/dev/fakeHost"
import { fakePorts, FIXTURE_ORIGIN } from "../../src/dev/fakePorts"

export function session(options: FakeOptions = {}) {
  const ports = fakePorts({ stepMs: 1, ...options })
  const log = new EventLog(ports.clock)
  const client = new HostClient(
    { hostId: ports.host.hostId, origin: FIXTURE_ORIGIN, deviceId: "phone-1", keyId: "k" },
    { http: ports.http, keys: ports.keys, clock: ports.clock, log },
  )
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const seen: Bootstrap[] = []
  const connection = new Connection({
    client,
    queries,
    clock: ports.clock,
    log,
    saver: () => false,
    jitter: () => 0,
    onBootstrap: next => seen.push(next),
  })
  const actions = new Actions({
    client,
    clock: ports.clock,
    vault: ports.vault,
    uuid: ports.uuid,
    bootstrap: connection.bootstrap,
    writable: connection.writable,
    wait: () => Promise.resolve(),
  })
  return { ports, host: ports.host, log, client, queries, connection, actions, seen }
}

export async function until(check: () => boolean, ms = 3000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error("The expected state never arrived")
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}
