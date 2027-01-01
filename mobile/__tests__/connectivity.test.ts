import { blankChecks, type Evidence, judge, median, report } from "../src/api/connectivity"

const base: Evidence = {
  network: { online: true, metered: false, vpn: false, id: "a" },
  installed: true,
  probe: null,
  health: null,
  bootstrap: null,
  hostId: "h",
}

test("another VPN is never taken as proof of Tailscale", () => {
  expect(
    judge("tailscale", { ...base, network: { online: true, metered: false, vpn: true, id: "a" } }).result,
  ).toBe("unknown")
  expect(judge("tailscale", { ...base, health: { available: true } }).result).toBe("pass")
  expect(judge("tailscale", { ...base, installed: false }).result).toBe("unknown")
})

test("no answer is not reported as a sleeping computer", () => {
  const verdict = judge("tls", { ...base, probe: { dns: true, tcp: false, tls: false, detail: "" } })
  expect(verdict.result).toBe("unknown")
  expect(verdict.next).toMatch(/may be off, asleep/)
})

test("each layer points at its own fix", () => {
  expect(judge("dns", { ...base, probe: { dns: false, tcp: false, tls: false, detail: "" } }).result).toBe(
    "fail",
  )
  expect(judge("tls", { ...base, probe: { dns: true, tcp: true, tls: false, detail: "" } }).result).toBe(
    "fail",
  )
  expect(judge("gateway", { ...base, health: { code: "disabled" } }).next).toMatch(/Settings, then Mobile/)
  expect(judge("identity", { ...base, bootstrap: { hostId: "other", ownerReady: true } }).result).toBe("fail")
  expect(judge("identity", { ...base, bootstrap: { code: "unauthorized" } }).detail).toMatch(/removed/)
  expect(judge("owner", { ...base, bootstrap: { hostId: "h", ownerReady: false } }).result).toBe("fail")
})

test("latency uses the median", () => {
  expect(median([])).toBeNull()
  expect(median([90, 10, 20])).toBe(20)
  expect(median([10, 20, 30, 400])).toBe(25)
})

test("a report carries no address, name or project", () => {
  const text = JSON.stringify(
    report({
      clock: { now: () => 0 },
      build: { versionName: "1", versionCode: 1, flavor: "fixture", sdk: 36 },
      view: null,
      bootstrap: {
        protocol: { major: 1, minor: 0 },
        hostId: "secret-host",
        hostName: "Secret Mac",
        desktopVersion: "0.20.0",
        epoch: "e",
        ownerReady: true,
        grants: [],
        features: [],
        projects: [{ id: "p", name: "Secret project", pinned: false, running: 0, waiting: 0, revision: "1" }],
        sessions: [],
        pending: [],
        leases: [],
        cursor: "c",
      },
      checks: blankChecks(),
      samples: [{ ms: 12 }],
      events: [],
    }),
  )
  expect(text).not.toMatch(/secret/i)
  expect(text).toMatch(/0\.20\.0/)
})
