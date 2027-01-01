import { createStore, type StoreApi } from "zustand/vanilla"
import type { DeviceKeys, Vault } from "../app/ports"
import { parseOrigin } from "./pairing"

export type HostRecord = {
  hostId: string
  name: string
  origin: string
  deviceId: string
  keyId: string
  pairedAt: number
  lastSeen: number
}

export type HostsView = { loaded: boolean; corrupt: boolean; hosts: HostRecord[]; activeId: string | null }

const NAME = "hosts"
const PRIVATE = ["pending", "drafts", "bookmarks", "seen", "scoped"]

function valid(value: unknown): value is HostRecord {
  const host = value as HostRecord | null
  return (
    !!host &&
    [host.hostId, host.name, host.origin, host.deviceId, host.keyId].every(
      part => typeof part === "string",
    ) &&
    parseOrigin(host.origin) === host.origin &&
    typeof host.pairedAt === "number" &&
    typeof host.lastSeen === "number"
  )
}

export const shortId = (host: HostRecord) =>
  host.hostId
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, 6)
    .toUpperCase()

export function displayName(host: HostRecord, hosts: HostRecord[]) {
  return hosts.filter(item => item.name === host.name).length > 1
    ? `${host.name} · ${shortId(host)}`
    : host.name
}

export class Hosts {
  readonly store: StoreApi<HostsView> = createStore(() => ({
    loaded: false,
    corrupt: false,
    hosts: [] as HostRecord[],
    activeId: null as string | null,
  }))

  constructor(private readonly vault: Vault, private readonly keys: DeviceKeys) {}

  active() {
    const { hosts, activeId } = this.store.getState()
    return hosts.find(host => host.hostId === activeId) ?? null
  }

  async load() {
    let hosts: HostRecord[] = []
    let activeId: string | null = null
    let corrupt = false
    try {
      const text = await this.vault.read(NAME)
      if (text) {
        const value = JSON.parse(text) as { hosts?: unknown[]; activeId?: string }
        if (!Array.isArray(value.hosts) || !value.hosts.every(valid)) throw new Error("hosts")
        hosts = value.hosts as HostRecord[]
        for (const host of hosts) if (!(await this.keys.exists(host.keyId))) corrupt = true
        activeId = hosts.some(host => host.hostId === value.activeId)
          ? (value.activeId as string)
          : hosts[0]?.hostId ?? null
      }
    } catch {
      corrupt = true
    }
    this.store.setState({ loaded: true, corrupt, hosts, activeId })
  }

  private async write(hosts: HostRecord[], activeId: string | null) {
    await this.vault.write(NAME, JSON.stringify({ hosts, activeId }))
    this.store.setState({ hosts, activeId, corrupt: false })
  }

  add = async (host: HostRecord, replaced?: HostRecord) => {
    const others = this.store.getState().hosts.filter(item => item.hostId !== host.hostId)
    await this.write([...others, host], host.hostId)
    if (replaced && replaced.keyId !== host.keyId)
      await this.keys.remove(replaced.keyId).catch(() => undefined)
  }

  async activate(hostId: string) {
    const { hosts } = this.store.getState()
    if (hosts.some(host => host.hostId === hostId)) await this.write(hosts, hostId)
  }

  async seen(hostId: string, name: string, at: number) {
    const { hosts, activeId } = this.store.getState()
    const host = hosts.find(item => item.hostId === hostId)
    if (!host || (host.name === name && at - host.lastSeen < 60000)) return
    await this.write(
      hosts.map(item => (item.hostId === hostId ? { ...item, name, lastSeen: at } : item)),
      activeId,
    )
  }

  async forget(hostId: string) {
    const { hosts, activeId } = this.store.getState()
    const host = hosts.find(item => item.hostId === hostId)
    if (!host) return
    await this.keys.remove(host.keyId)
    for (const kind of PRIVATE) {
      for (const name of await this.vault.names(`${kind}/${hostId}`)) await this.vault.remove(name)
    }
    const left = hosts.filter(item => item.hostId !== hostId)
    await this.write(left, activeId === hostId ? left[0]?.hostId ?? null : activeId)
  }

  async reset() {
    for (const host of this.store.getState().hosts) await this.keys.remove(host.keyId).catch(() => undefined)
    for (const name of await this.vault.names("").catch(() => [])) await this.vault.remove(name)
    this.store.setState({ loaded: true, corrupt: false, hosts: [], activeId: null })
  }
}
