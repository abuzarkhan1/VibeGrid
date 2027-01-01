import type { Clock, Network, Probe } from "../app/ports"
import type { ConnectionView } from "./connection"
import { explain } from "./errors"
import type { Bootstrap } from "./generated/contract"
import type { HostRecord } from "./hosts"
import type { LogEvent } from "./log"

export type CheckId = "network" | "tailscale" | "dns" | "tls" | "gateway" | "identity" | "owner"
export type CheckResult = "pass" | "fail" | "unknown" | "running"
export type CheckRow = {
  id: CheckId
  title: string
  result: CheckResult
  detail: string
  next?: string
  at?: number
}

const TITLES: Record<CheckId, string> = {
  network: "This phone is online",
  tailscale: "Tailscale can find your computer",
  dns: "The address resolves",
  tls: "The connection is private",
  gateway: "Mobile access is on",
  identity: "It is the computer you paired",
  owner: "VibeGrid is open",
}
export const CHECKS = Object.keys(TITLES) as CheckId[]

export const blankChecks = (): CheckRow[] =>
  CHECKS.map(id => ({ id, title: TITLES[id], result: "unknown", detail: "Not checked yet." }))

export type Evidence = {
  network: Network | null
  installed: boolean | null
  probe: Probe | null
  health: { available: boolean } | { code: string } | null
  bootstrap: { hostId: string; ownerReady: boolean } | { code: string } | null
  hostId: string | null
}

type Verdict = Pick<CheckRow, "result" | "detail" | "next">
const pass = (detail: string): Verdict => ({ result: "pass", detail })
const fail = (detail: string, next?: string): Verdict => ({ result: "fail", detail, next })
const unknown = (detail: string, next?: string): Verdict => ({ result: "unknown", detail, next })
const VPN = "Open Tailscale and check that it is connected. Another VPN can stop it from working."

export function judge(id: CheckId, evidence: Evidence): Verdict {
  const { network, installed, probe, health, bootstrap, hostId } = evidence
  const reached = !!health && ("available" in health || health.code === "disabled")
  switch (id) {
    case "network":
      if (!network) return unknown("Android did not report a network.")
      return network.online ? pass("Connected.") : fail("No connection.", "Turn on Wi-Fi or mobile data.")
    case "tailscale":
      if (reached || probe?.tcp) return pass("Your computer answered through your private network.")
      if (installed === false) {
        return unknown(
          "Tailscale was not found on this phone.",
          "Install Tailscale and sign in to the same account.",
        )
      }
      if (network?.vpn) return unknown("A VPN is on, but it may not be Tailscale.", VPN)
      return unknown("No VPN is on.", VPN)
    case "dns":
      if (!probe) return unknown("Not checked yet.")
      return probe.dns ? pass("Found.") : fail("The address was not found.", VPN)
    case "tls":
      if (!probe || !probe.dns) return unknown("Needs the address first.")
      if (probe.tls) return pass("The certificate is valid.")
      return probe.tcp
        ? fail(
            "The certificate was refused.",
            "Check the date on both devices, then HTTPS in your Tailscale settings.",
          )
        : unknown("No answer.", "Your computer may be off, asleep or signed out of Tailscale.")
    case "gateway":
      if (!health) return unknown("Not checked yet.")
      if ("available" in health) {
        return health.available
          ? pass("Ready.")
          : fail("Mobile access is off.", "On your computer open Settings, then Mobile, and turn it on.")
      }
      return health.code === "disabled"
        ? fail("Mobile access is off.", "On your computer open Settings, then Mobile, and turn it on.")
        : unknown(explain(health.code))
    case "identity":
      if (!hostId) return unknown("No computer is paired yet.")
      if (!bootstrap) return unknown("Not checked yet.")
      if ("code" in bootstrap) {
        if (bootstrap.code === "identity_changed" || bootstrap.code === "wrong_host") {
          return fail("Another computer answered.", "Pair again and compare the words on both screens.")
        }
        return bootstrap.code === "unauthorized"
          ? fail("This phone was removed.", "Pair again from your computer.")
          : unknown(explain(bootstrap.code))
      }
      return bootstrap.hostId === hostId
        ? pass("Confirmed.")
        : fail("Another computer answered.", "Pair again.")
    case "owner":
      if (!bootstrap || "code" in bootstrap) return unknown("Needs the checks above first.")
      return bootstrap.ownerReady
        ? pass("Ready.")
        : fail("VibeGrid has no open window.", "Open VibeGrid on your computer.")
  }
}

export const median = (values: number[]) => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2
    ? (sorted[middle] as number)
    : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2
}

export type Report = {
  createdAt: string
  app: { version: string; code: number; flavor: string; sdk: number }
  desktop: { version: string; protocol: string } | null
  connection: { state: string; code: string | null; failures: number }
  latencyMs: number | null
  checks: { id: string; result: string }[]
  events: LogEvent[]
}

export function report(input: {
  clock: Clock
  build: { versionName: string; versionCode: number; flavor: string; sdk: number }
  view: ConnectionView | null
  bootstrap: Bootstrap | undefined
  checks: CheckRow[]
  samples: { ms: number }[]
  events: LogEvent[]
}): Report {
  const { clock, build, view, bootstrap, checks, samples, events } = input
  return {
    createdAt: new Date(clock.now()).toISOString(),
    app: { version: build.versionName, code: build.versionCode, flavor: build.flavor, sdk: build.sdk },
    desktop: bootstrap
      ? {
          version: bootstrap.desktopVersion,
          protocol: `${bootstrap.protocol.major}.${bootstrap.protocol.minor}`,
        }
      : null,
    connection: { state: view?.state ?? "idle", code: view?.code ?? null, failures: view?.failures ?? 0 },
    latencyMs: median(samples.map(sample => sample.ms)),
    checks: checks.map(({ id, result }) => ({ id, result })),
    events: events.slice(-100),
  }
}

export function statusCopy(
  view: ConnectionView,
  clock: Clock,
): { label: string; detail: string; good: boolean } {
  const last = view.lastSync ? `Last synced ${time(view.lastSync)}` : "Not synced yet"
  switch (view.state) {
    case "ready":
      return { label: view.degraded ? "Unstable" : "Online", detail: last, good: true }
    case "verifying":
    case "syncing":
    case "idle":
      return { label: "Connecting", detail: last, good: false }
    case "reconnecting": {
      const seconds = view.nextRetryAt ? Math.max(0, Math.ceil((view.nextRetryAt - clock.now()) / 1000)) : 0
      return {
        label: "Reconnecting",
        detail: seconds ? `Trying again in ${seconds} s` : last,
        good: false,
      }
    }
    case "offline":
      return { label: "Offline", detail: last, good: false }
    case "owner_missing":
      return { label: "VibeGrid is closed", detail: "Open VibeGrid on your computer", good: false }
    case "disabled":
      return {
        label: "Mobile access is off",
        detail: "Turn it on in Settings, Mobile",
        good: false,
      }
    case "identity_changed":
      return { label: "Different computer", detail: "Pair again to continue", good: false }
    case "revoked":
      return { label: "Access removed", detail: "Pair again from your computer", good: false }
    case "update_required":
      return { label: "Update needed", detail: "Update the app or VibeGrid", good: false }
  }
}

export const time = (at: number) => {
  const date = new Date(at)
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
}

export type { HostRecord }
