import type { Ports } from "../app/ports"
import NativeDevice from "../../specs/NativeDevice"
import { SCENARIOS } from "./fakeHost"
import { fakePorts } from "./fakePorts"

export function demo(native: Ports) {
  const { scenario } = NativeDevice.getConstants()
  const fake = fakePorts({ scenario: SCENARIOS.find(name => name === scenario) ?? "normal" })
  fake.memory.set(
    "preferences",
    JSON.stringify({ lock: false, seenVersion: native.device.build.versionName }),
  )
  const ports: Ports = {
    ...native,
    http: fake.http,
    keys: fake.keys,
    vault: fake.vault,
    updater: fake.updater,
    ...(scenario ? { picker: fake.picker } : {}),
    device: { ...native.device, probe: fake.device.probe },
  }
  return { ports, host: fake.host }
}
