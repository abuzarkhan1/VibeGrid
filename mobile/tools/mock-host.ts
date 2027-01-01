import { createServer, type IncomingMessage } from "node:http"
import { type Scenario, SCENARIOS, FakeHost } from "../src/dev/fakeHost.ts"
import type { Request } from "../src/app/ports.ts"

const option = (name: string) =>
  process.argv.find(part => part.startsWith(`--${name}=`))?.slice(name.length + 3)
const wanted = option("scenario") ?? "normal"
const scenario = SCENARIOS.find(name => name === wanted)
if (!scenario) {
  console.error(`Unknown scenario ${wanted}. Use one of: ${SCENARIOS.join(", ")}`)
  process.exit(1)
}
const port = Number(option("port") ?? 47999)
let host = new FakeHost({ scenario })

const LIMIT = 8 * 1024 * 1024
async function body(request: IncomingMessage) {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of request as AsyncIterable<Buffer>) {
    size += part.length
    if (size > LIMIT) throw new Error("too_large")
    parts.push(part)
  }
  return Buffer.concat(parts)
}

const CONTROLS: Record<string, (value: string) => void> = {
  reset: value => {
    host = new FakeHost({ scenario: SCENARIOS.find(name => name === value) ?? (scenario as Scenario) })
  },
  revoke: () => host.revoke(),
  restart: () => host.restart(),
  offline: value => {
    host.offline = value !== "off"
  },
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`)
  const send = (status: number, value: string | Uint8Array, type = "application/json") => {
    response.writeHead(status, { "content-type": type, "cache-control": "no-store" })
    response.end(value)
  }
  try {
    const [, area, name = "", value = ""] = url.pathname.split("/")
    if (area === "control" && request.method === "POST" && CONTROLS[name]) {
      CONTROLS[name]?.(value)
      return send(200, JSON.stringify({ calls: host.calls }))
    }
    if (area === "control" && name === "calls") return send(200, JSON.stringify({ calls: host.calls }))
    const raw = await body(request)
    const aborted = new AbortController()
    response.on("close", () => aborted.abort())
    const binary = request.method === "PUT"
    const answer = await host.http({
      method: request.method as Request["method"],
      url: `http://127.0.0.1:${port}${request.url}`,
      headers: Object.fromEntries(Object.entries(request.headers).map(([key, item]) => [key, String(item)])),
      body: raw.length ? (binary ? new Uint8Array(raw) : raw.toString("utf8")) : undefined,
      signal: aborted.signal,
    })
    if (!response.writableEnded) send(answer.status, await answer.text())
  } catch {
    if (!response.headersSent) response.destroy()
  }
})

server.listen(port, "127.0.0.1", () =>
  console.log(`Demo desktop (${scenario}) on http://127.0.0.1:${port}/mobile/v1/health`),
)
