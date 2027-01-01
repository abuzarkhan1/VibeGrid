import { useCallback, useEffect, useRef, useState } from "react"
import { send } from "../../api/client"
import {
  blankChecks,
  type CheckId,
  CHECKS,
  type CheckRow,
  type Evidence,
  judge,
} from "../../api/connectivity"
import { json } from "../../api/client"
import { asApiError } from "../../api/errors"
import { parseOrigin } from "../../api/pairing"
import { useApp, useMaybeSession, usePorts } from "../../app/context"

const NEEDS: Record<CheckId, (keyof Evidence)[]> = {
  network: ["network"],
  tailscale: ["network", "installed", "probe"],
  dns: ["probe"],
  tls: ["probe"],
  gateway: ["health"],
  identity: ["bootstrap"],
  owner: ["bootstrap"],
}

export function useChecks(address?: string) {
  const app = useApp()
  const { device, http, clock } = usePorts()
  const session = useMaybeSession()
  const [rows, setRows] = useState<CheckRow[]>(blankChecks)
  const [busy, setBusy] = useState(false)
  const life = useRef<AbortController | null>(null)
  const evidence = useRef<Evidence>({
    network: null,
    installed: null,
    probe: null,
    health: null,
    bootstrap: null,
    hostId: session?.host.hostId ?? null,
  })
  const origin = session?.host.origin ?? parseOrigin(address ?? "")

  useEffect(() => () => life.current?.abort(), [])

  const gather = useCallback(
    async (part: keyof Evidence, signal: AbortSignal) => {
      const found = evidence.current
      try {
        if (part === "network") found.network = await device.network()
        else if (part === "installed") found.installed = await device.tailscaleInstalled()
        else if (part === "probe" && origin) {
          const [, host = "", port = "443"] = /^https:\/\/([^:]+)(?::(\d+))?$/.exec(origin) ?? []
          found.probe = await device.probe(host, Number(port))
        } else if (part === "health" && origin) {
          const reply = await send(
            http,
            origin,
            { method: "GET", path: "/health", signal, timeoutMs: 8000 },
            app.log,
          )
          found.health = { available: ((await json(reply)) as { available?: boolean }).available === true }
        } else if (part === "bootstrap" && session) {
          const { hostId, ownerReady } = await session.client.get("Bootstrap", "/bootstrap", signal, 10000)
          found.bootstrap = { hostId, ownerReady }
        }
      } catch (error) {
        if (signal.aborted) return
        const { code } = asApiError(error)
        if (part === "health") found.health = { code }
        if (part === "bootstrap") found.bootstrap = { code }
      }
    },
    [app, device, http, origin, session],
  )

  const run = useCallback(
    async (only?: CheckId) => {
      life.current?.abort()
      const mine = new AbortController()
      life.current = mine
      setBusy(true)
      const list = only ? [only] : CHECKS
      const done = new Set<keyof Evidence>()
      for (const id of list) {
        setRows(current =>
          current.map(row => (row.id === id ? { ...row, result: "running", detail: "Checking." } : row)),
        )
        for (const part of NEEDS[id]) {
          if (done.has(part)) continue
          done.add(part)
          await gather(part, mine.signal)
          if (mine.signal.aborted) return
        }
        const at = clock.now()
        setRows(current =>
          current.map(row => {
            const wanted = row.id === id || (row.result !== "running" && row.at !== undefined)
            return wanted
              ? {
                  id: row.id,
                  title: row.title,
                  ...judge(row.id, evidence.current),
                  at: row.id === id ? at : row.at,
                }
              : row
          }),
        )
      }
      setBusy(false)
    },
    [clock, gather],
  )

  return { rows, busy, run, origin }
}
