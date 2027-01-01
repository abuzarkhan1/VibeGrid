import { createStore, type StoreApi } from "zustand/vanilla"
import type {
  Action,
  Block,
  Bootstrap,
  Capability,
  Change,
  Operation,
  Pending,
  Receipt,
  Session,
} from "../api/generated/contract"
import type { Http, Reply, Request } from "../app/ports"

export type Scenario =
  | "normal"
  | "lostAck"
  | "empty"
  | "large"
  | "offline"
  | "revoked"
  | "ownerMissing"
  | "readOnly"
  | "answeredFirst"
  | "fileChanged"
export const SCENARIOS: Scenario[] = [
  "normal",
  "lostAck",
  "empty",
  "large",
  "offline",
  "revoked",
  "ownerMissing",
  "readOnly",
  "answeredFirst",
  "fileChanged",
]

const EVERY: Capability[] = [
  "view",
  "chat",
  "decide",
  "edit",
  "gitWrite",
  "shell",
  "preview",
  "attach",
  "manage",
  "restore",
  "delegate",
  "export",
  "usage",
]

const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAGCAYAAAD68A/GAAAAFElEQVR42mP8z8Dwn4EIwDiqkL4KAfEXD/dTxJDdAAAAAElFTkSuQmCC"

const reply = (status: number, value: unknown, headers: Record<string, string> = {}): Reply => {
  const text = value === undefined ? "" : JSON.stringify(value)
  return {
    status,
    url: "",
    header: name => headers[name.toLowerCase()] ?? null,
    text: async () => text,
    bytes: async () => new Uint8Array(),
  }
}
const failure = (status: number, code: string) => reply(status, { code, requestId: `fixture-${code}` })

type Slot = {
  projectId: string
  name: string
  mimeType: string
  size: number
  parts: number
  received: Set<number>
}

export type FakeOptions = { scenario?: Scenario; now?: () => number; stepMs?: number; origin?: string }

export class FakeHost {
  readonly hostId = "studio-7f3a"
  readonly deviceId = "phone-1"
  epoch = "epoch-1"
  readonly counter: StoreApi<{ calls: number }> = createStore(() => ({ calls: 0 }))
  get calls() {
    return this.counter.getState().calls
  }
  scenario: Scenario
  grants: Record<string, Capability[]>
  sessions = new Map<string, Session>()
  blocks = new Map<string, Block[]>()
  queues = new Map<string, { id: string; text: string }[]>()
  paused = new Set<string>()
  pending: Pending[] = []
  receipts = new Map<string, { body: string; receipt: Receipt; hidden: number }>()
  files = new Map<string, { path: string; text: string; revision: number }>()
  staged = new Set<string>(["f-cart"])
  offline = false
  paired = false
  private changes: Change[] = []
  private listeners = new Set<() => void>()
  private sequence = 0
  private slots = new Map<string, Slot>()
  private terminal = ""
  private leases = new Map<string, { projectId: string; expiresAt: number; last: number }>()
  private readonly now: () => number
  private readonly step: number
  private readonly origin: string

  constructor(options: FakeOptions = {}) {
    this.scenario = options.scenario ?? "normal"
    this.now = options.now ?? (() => Date.now())
    this.step = options.stepMs ?? 350
    this.origin = options.origin ?? "https://studio.fixture.ts.net"
    this.offline = this.scenario === "offline"
    const held = this.scenario === "readOnly" ? (["view"] as Capability[]) : EVERY
    this.grants = { "p-shop": held, "p-api": held, "p-docs": ["view", "chat"] }
    if (this.scenario === "empty") this.grants = {}
    this.seed()
  }

  http: Http = async (request: Request) => {
    if (request.signal?.aborted) throw new Error("aborted")
    if (this.offline) throw new Error("Network request failed")
    const url = request.url.replace(/^https?:\/\/[^/]+/, "")
    const [path = "", search = ""] = url.split("?")
    const params = Object.fromEntries(
      search
        .split("&")
        .filter(Boolean)
        .map(part => part.split("=").map(decodeURIComponent) as [string, string]),
    )
    const answer = await this.route(request, path.replace("/mobile/v1", ""), params)
    return { ...answer, url: request.url }
  }

  private seed() {
    const now = this.now()
    const minute = 60000
    if (this.scenario === "empty") return
    if (this.scenario !== "readOnly")
      this.leases.set("lease-1", { projectId: "p-shop", expiresAt: now + 15 * minute, last: 0 })
    const session = (
      id: string,
      projectId: string,
      title: string,
      extra: Partial<Session> = {},
    ): Session => ({
      id,
      projectId,
      title,
      provider: "codex",
      providerLabel: "Codex",
      model: "gpt-5.5",
      status: "completed",
      revision: "1",
      turnRevision: "t1",
      updatedAt: now - 30 * minute,
      live: true,
      pinned: false,
      archived: false,
      ...extra,
    })
    const list: Session[] = [
      session("fixture", "p-shop", "Checkout total", {
        updatedAt: now - 2 * minute,
        status: this.scenario === "lostAck" ? "completed" : "waiting",
        runId: this.scenario === "lostAck" ? undefined : "run-1",
        startedAt: now - 9 * minute,
        branch: "fix/cart-total",
        lastTool: "Edited cart.ts",
        canSteer: true,
        goal: "Ship the cart rounding fix",
      }),
      session("schema", "p-api", "Schema migration", {
        provider: "claude",
        providerLabel: "Claude Code",
        model: "claude-opus-5",
        status: "waiting",
        runId: "run-2",
        updatedAt: now - 5 * minute,
      }),
      session("guide", "p-docs", "Writing guide", {
        provider: "claude",
        providerLabel: "Claude Code",
        model: "claude-sonnet-5",
        status: "running",
        runId: "run-3",
        startedAt: now - 4 * minute,
        updatedAt: now - minute,
        lastTool: "Read style.md",
        canSteer: true,
      }),
      session("receipt", "p-shop", "Receipt UI", { updatedAt: now - 60 * minute, pinned: true }),
      session("flaky", "p-api", "Flaky login test", { updatedAt: now - 180 * minute, status: "failed" }),
      session("old", "p-shop", "Old discount banner", {
        updatedAt: now - 9000 * minute,
        archived: true,
        live: false,
      }),
    ]
    if (this.scenario === "large") {
      for (let index = 0; index < 100; index += 1) {
        list.push(
          session(`bulk-${index}`, "p-shop", `Generated chat ${index + 1}`, {
            updatedAt: now - index * minute,
          }),
        )
      }
    }
    for (const item of list) this.sessions.set(item.id, JSON.parse(JSON.stringify(item)) as Session)
    this.blocks.set("fixture", this.scenario === "large" ? this.manyBlocks(10000) : this.sample(now))
    for (const item of list) {
      if (!this.blocks.has(item.id)) {
        this.blocks.set(item.id, [
          {
            id: `${item.id}-u`,
            role: "user",
            text: `Help me with ${item.title.toLowerCase()}.`,
            revision: "1",
            at: item.updatedAt - minute,
          },
          {
            id: `${item.id}-a`,
            role: "assistant",
            text: "Here is what I found so far.",
            revision: "1",
            at: item.updatedAt,
          },
        ])
      }
    }
    if (this.scenario !== "lostAck") {
      this.pending = [
        {
          id: "ask-tests",
          kind: "approval",
          projectId: "p-shop",
          sessionId: "fixture",
          runId: "run-1",
          title: "Run project tests?",
          detail: "npm test -- --runInBand src/cart",
          paths: ["src/cart/cart.ts", "src/cart/cart.test.ts"],
          category: "command",
          decidable: this.scenario !== "readOnly",
          createdAt: now - 2 * minute,
        },
        {
          id: "ask-schema",
          kind: "question",
          projectId: "p-api",
          sessionId: "schema",
          runId: "run-2",
          title: "Which schema should I change?",
          detail: "",
          paths: [],
          category: "question",
          decidable: this.scenario !== "readOnly",
          createdAt: now - 5 * minute,
          questions: [
            {
              id: "q1",
              prompt: "Which schema should I change?",
              multi: false,
              allowCustom: true,
              options: [
                { id: "public", label: "public", description: "The live tables" },
                { id: "staging", label: "staging", description: "A copy used for tests" },
              ],
            },
          ],
        },
        {
          id: "ask-sudo",
          kind: "approval",
          projectId: "p-api",
          sessionId: "schema",
          runId: "run-2",
          title: "Run with elevated permissions?",
          detail: "sudo launchctl kickstart system/postgres",
          paths: [],
          category: "elevated",
          decidable: false,
          reason: "This command asks for administrator access. Answer it on your computer.",
          createdAt: now - 6 * minute,
        },
      ]
    }
    this.queues.set("guide", [
      { id: "queued-1", text: "Then check the links in the new guide." },
      { id: "queued-2", text: "Finish with a short summary." },
    ])
    const cart = `export function total(items: Item[]) {\n  const cents = items.reduce((sum, item) => sum + item.price * item.count, 0)\n  return Math.round(cents) / 100\n}\n`
    this.files.set("f-cart", { path: "src/cart/cart.ts", text: cart, revision: 1 })
    this.files.set("f-test", {
      path: "src/cart/cart.test.ts",
      text: `test("rounds once", () => {\n  expect(total([{ price: 1005, count: 1 }])).toBe(10.05)\n})\n`,
      revision: 1,
    })
    this.files.set("f-readme", {
      path: "README.md",
      text: "# Shop\n\nA small storefront used for examples.\n",
      revision: 1,
    })
  }

  private sample(now: number): Block[] {
    const minute = 60000
    return [
      {
        id: "b1",
        role: "user",
        text: "Fix the cart total. It is off by one cent for some orders.",
        revision: "1",
        at: now - 9 * minute,
      },
      {
        id: "b2",
        role: "reasoning",
        text: "Looking for where the total is rounded.",
        revision: "1",
        at: now - 9 * minute,
      },
      {
        id: "b3",
        role: "tool",
        text: "",
        revision: "1",
        at: now - 8 * minute,
        tool: {
          title: "Read cart.ts",
          kind: "read",
          status: "done",
          detail: "4 lines",
          paths: ["src/cart/cart.ts"],
        },
      },
      {
        id: "b4",
        role: "assistant",
        text: "I found a rounding bug. Each line was rounded **before** the sum, so small errors added up.\n\n```ts\nreturn Math.round(cents) / 100\n```\n\n| Order | Before | After |\n|---|---|---|\n| 3 × 3.335 | 10.02 | 10.01 |\n\n- Round once, at the end\n- Keep amounts in cents\n\nSee the [money guide](https://example.com/money) for details.",
        revision: "1",
        at: now - 7 * minute,
        turn: {
          provider: "codex",
          model: "gpt-5.5",
          durationMs: 41000,
          inputTokens: 18200,
          outputTokens: 940,
          cachedTokens: 12000,
          costUsd: 0.04,
        },
        attachments: [{ id: "shot", name: "cart-total.png", mimeType: "image/png", size: 86000 }],
      },
      {
        id: "b5",
        role: "tool",
        text: "",
        revision: "1",
        at: now - 6 * minute,
        tool: {
          title: "Edited cart.ts",
          kind: "edit",
          status: "done",
          detail:
            "@@ -1,4 +1,4 @@\n-  return items.map(round).reduce(add)\n+  return Math.round(cents) / 100",
          paths: ["src/cart/cart.ts"],
        },
      },
      {
        id: "b6",
        role: "tool",
        text: "",
        revision: "1",
        at: now - 5 * minute,
        tool: {
          title: "Ran lint",
          kind: "command",
          status: "failed",
          detail: "src/cart/cart.ts\n  2:9  warning  Unexpected any",
          paths: [],
        },
      },
      {
        id: "b7",
        role: "assistant",
        text: "The change is ready. I would like to run the tests next.",
        revision: "1",
        at: now - 2 * minute,
      },
    ]
  }

  private manyBlocks(count: number): Block[] {
    const now = this.now()
    return Array.from({ length: count }, (_, index): Block => {
      const base = { id: `m${index}`, revision: "1", at: now - (count - index) * 1000 }
      if (index % 5 === 0) return { ...base, role: "user", text: `Request ${index}` }
      if (index % 5 === 3)
        return {
          ...base,
          role: "tool",
          text: "",
          tool: { title: `Read file-${index}.ts`, kind: "read", status: "done", detail: `Line ${index}` },
        }
      if (index % 5 === 4)
        return {
          ...base,
          role: "assistant",
          text: `Step ${index}\n\n\`\`\`ts\nconst value = ${index}\n\`\`\``,
        }
      return { ...base, role: "assistant", text: `Reply ${index} with **some** detail.` }
    })
  }

  emit(kind: Change["kind"], projectId: string, sessionId?: string) {
    this.sequence += 1
    this.changes.push({
      id: `c${this.sequence}`,
      epoch: this.epoch,
      projectId,
      ...(sessionId ? { sessionId } : {}),
      revision: String(this.sequence),
      kind,
    })
    if (this.changes.length > 2000) this.changes.shift()
    for (const listener of [...this.listeners]) listener()
  }

  restart() {
    this.epoch = `epoch-${this.sequence + 2}`
    this.changes = []
    for (const listener of [...this.listeners]) listener()
  }

  revoke() {
    this.scenario = "revoked"
    for (const listener of [...this.listeners]) listener()
  }

  resolve(id: string) {
    const entry = this.pending.find(item => item.id === id)
    if (!entry) return
    this.pending = this.pending.filter(item => item !== entry)
    this.emit("resolved", entry.projectId, entry.sessionId)
  }

  private bootstrap(): Bootstrap {
    const projects = Object.keys(this.grants)
    const names: Record<string, [string, string]> = {
      "p-shop": ["Shop", "fix/cart-total"],
      "p-api": ["API", "main"],
      "p-docs": ["Docs", "main"],
    }
    const live = [...this.sessions.values()].filter(
      item => projects.includes(item.projectId) && !item.archived,
    )
    return {
      protocol: { major: 1, minor: 0 },
      hostId: this.hostId,
      hostName: "Studio Mac",
      desktopVersion: "0.20.0",
      epoch: this.epoch,
      ownerReady: this.scenario !== "ownerMissing",
      grants: projects.map(projectId => ({ projectId, capabilities: this.grants[projectId] ?? [] })),
      features: ["search", "files", "media", "git", "shell", "preview", "crew", "workspace", "export"],
      projects: projects.map(id => ({
        id,
        name: names[id]?.[0] ?? id,
        branch: names[id]?.[1],
        pinned: id === "p-shop",
        running: live.filter(item => item.projectId === id && item.status === "running").length,
        waiting: live.filter(item => item.projectId === id && item.status === "waiting").length,
        revision: "1",
      })),
      sessions: live.sort((one, two) => two.updatedAt - one.updatedAt).slice(0, 200),
      pending: this.pending.filter(item => projects.includes(item.projectId)),
      leases: [...this.leases].map(([id, lease]) => ({
        id,
        projectId: lease.projectId,
        expiresAt: lease.expiresAt,
      })),
      cursor: `${this.epoch}.${this.sequence}`,
    }
  }

  private async route(request: Request, path: string, params: Record<string, string>): Promise<Reply> {
    const body = typeof request.body === "string" ? (JSON.parse(request.body) as Record<string, never>) : {}
    if (path === "/health") return reply(200, { protocol: { min: 1, max: 1 }, available: true })
    if (path === "/pair/start") {
      return reply(200, {
        pendingId: "pair-1",
        pollSecret: "poll-secret-for-the-fixture-host-only-000000",
        nonce: "fixture-nonce-00000001",
        words: ["amber", "river", "tulip", "harbor"],
        expiresAt: this.now() + 120000,
        hostId: this.hostId,
        hostName: "Studio Mac",
      })
    }
    if (path === "/pair/status") {
      if (!this.paired) {
        this.paired = true
        return reply(200, { state: "pending" })
      }
      return reply(200, { state: "approved", deviceId: this.deviceId })
    }
    if (path === "/pair/cancel") return reply(200, { state: "cancelled" })
    if (this.scenario === "revoked") return failure(401, "unauthorized")
    if (path === "/auth/challenge") {
      return reply(200, {
        nonce: "fixture-nonce-00000002",
        audience: this.audience(request),
        hostId: this.hostId,
        expiresInMs: 60000,
      })
    }
    if (path === "/auth/prove")
      return reply(200, { token: "fixture-token-000000000001", expiresInMs: 600000 })
    if (!request.headers.authorization) return failure(401, "unauthorized")
    if (path === "/bootstrap") return reply(200, this.bootstrap())
    if (path === "/events") return this.events(params.after ?? "", request.signal)
    if (path === "/actions") return this.act(body as unknown as Action)
    if (path.startsWith("/actions/")) return this.receipt(path.slice(9))
    const project = params.project
    if (project && !this.grants[project]) return failure(404, "not_found")
    if (path.startsWith("/projects/")) return this.projectSessions(path.split("/")[2] ?? "", params)
    if (path.startsWith("/sessions/")) {
      const [, , id = "", more] = path.split("/")
      return more === "export" ? this.transcript(id) : this.sessionPage(id, params.after)
    }
    return this.content(request, path, params, body)
  }

  private audience(request: Request) {
    return /^https?:\/\/[^/]+/.exec(request.url)?.[0] ?? this.origin
  }

  private events(after: string, signal: AbortSignal | undefined): Promise<Reply> {
    const [epoch, text] = after.split(".")
    if (epoch !== this.epoch) return Promise.resolve(failure(410, "cursor_reset"))
    const from = Number(text)
    const page = () => {
      const changes = this.changes.filter(change => Number(change.id.slice(1)) > from)
      return reply(200, { changes: changes.slice(0, 200), cursor: `${this.epoch}.${this.sequence}` })
    }
    if (this.sequence > from) return Promise.resolve(page())
    return new Promise((resolve, reject) => {
      const done = (finish: () => void) => {
        clearTimeout(timer)
        this.listeners.delete(listener)
        signal?.removeEventListener("abort", abort)
        finish()
      }
      const listener = () =>
        done(() =>
          this.scenario === "revoked"
            ? resolve(failure(401, "unauthorized"))
            : epoch === this.epoch
            ? resolve(page())
            : resolve(failure(410, "cursor_reset")),
        )
      const abort = () => done(() => reject(new Error("aborted")))
      const timer = setTimeout(listener, 20000)
      this.listeners.add(listener)
      signal?.addEventListener("abort", abort)
    })
  }

  private projectSessions(projectId: string, params: Record<string, string>) {
    if (!this.grants[projectId]) return failure(404, "not_found")
    const wanted = params.archived === "1"
    const all = [...this.sessions.values()]
      .filter(item => item.projectId === projectId && item.archived === wanted)
      .sort((one, two) => two.updatedAt - one.updatedAt || (one.id < two.id ? -1 : 1))
    const from = Number(params.after ?? 0)
    const next = from + 30 < all.length ? String(from + 30) : undefined
    return reply(200, { sessions: all.slice(from, from + 30), ...(next ? { nextCursor: next } : {}) })
  }

  private sessionPage(id: string, after: string | undefined) {
    const session = this.sessions.get(id)
    if (!session || !this.grants[session.projectId]) return failure(404, "not_found")
    const all = this.blocks.get(id) ?? []
    const end = after === undefined ? all.length : Number(after)
    const start = Math.max(0, end - 60)
    return reply(200, {
      session,
      blocks: all.slice(start, end),
      queue: this.queues.get(id) ?? [],
      queuePaused: this.paused.has(id),
      context: { used: 96000, limit: 200000 },
      ...(start > 0 ? { nextCursor: String(start) } : {}),
    })
  }

  private transcript(id: string) {
    const session = this.sessions.get(id)
    if (!session) return failure(404, "not_found")
    const text = (this.blocks.get(id) ?? [])
      .filter(block => block.role === "user" || block.role === "assistant")
      .map(block => `## ${block.role === "user" ? "You" : session.providerLabel}\n\n${block.text}`)
      .join("\n\n")
    return reply(200, { title: session.title, text: `# ${session.title}\n\n${text}\n` })
  }

  private receipt(id: string) {
    const entry = this.receipts.get(id)
    if (!entry) return failure(404, "not_found")
    if (entry.hidden > 0) {
      entry.hidden -= 1
      throw new Error("Network request failed")
    }
    return reply(200, entry.receipt)
  }

  private act(action: Action): Reply {
    const body = JSON.stringify(action)
    const known = this.receipts.get(action.id)
    if (known) return known.body === body ? reply(200, known.receipt) : failure(409, "action_reused")
    if (action.epoch !== this.epoch) return failure(409, "stale_epoch")
    const held = this.grants[action.op.projectId]
    if (!held || held.length < 2) return failure(403, "forbidden")
    const outcome = this.apply(action.op, action.expectedRevision)
    if (typeof outcome === "string") {
      const receipt: Receipt = { id: action.id, state: "rejected", code: outcome }
      this.receipts.set(action.id, { body, receipt, hidden: 0 })
      return reply(200, receipt)
    }
    this.counter.setState({ calls: this.calls + 1 })
    const receipt: Receipt = { id: action.id, state: "applied", ...outcome }
    const lost = this.scenario === "lostAck" && action.op.kind === "send" && this.calls === 1
    this.receipts.set(action.id, { body, receipt, hidden: lost ? 1 : 0 })
    if (lost) throw new Error("Network request failed")
    return reply(200, receipt)
  }

  private touch(session: Session, change: Partial<Session> = {}) {
    Object.assign(session, change, { revision: String(Number(session.revision) + 1), updatedAt: this.now() })
    this.emit("summary", session.projectId, session.id)
  }

  private say(session: Session, text: string) {
    const blocks = this.blocks.get(session.id) ?? []
    this.blocks.set(session.id, blocks)
    blocks.push({ id: `u-${blocks.length}-${session.id}`, role: "user", text, revision: "1", at: this.now() })
    this.touch(session, {
      status: "running",
      runId: `run-${blocks.length}`,
      turnRevision: `t${blocks.length}`,
      startedAt: this.now(),
    })
    this.emit("block", session.projectId, session.id)
    const words =
      `I will look at that now.\n\nThe cart totals look right after the change. Nothing else needs to move.`.split(
        " ",
      )
    const block: Block = {
      id: `a-${blocks.length}-${session.id}`,
      role: "assistant",
      text: "",
      revision: "0",
      streaming: true,
      at: this.now(),
    }
    const run = session.runId
    let index = 0
    const next = () => {
      if (session.runId !== run) return
      if (index === 0) blocks.push(block)
      index = Math.min(words.length, index + 4)
      block.text = words.slice(0, index).join(" ")
      block.revision = String(index)
      if (index < words.length) {
        this.emit("block", session.projectId, session.id)
        setTimeout(next, this.step)
      } else {
        delete block.streaming
        delete session.runId
        this.touch(session, { status: "completed" })
        this.emit("finished", session.projectId, session.id)
      }
    }
    setTimeout(next, this.step)
    return { sessionId: session.id, ...(run ? { runId: run } : {}) }
  }

  private apply(op: Operation, expected: string): Omit<Receipt, "id" | "state"> | string {
    if (op.kind === "create") {
      const id = `chat-${this.sessions.size + 1}`
      const session: Session = {
        id,
        projectId: op.projectId,
        title: op.prompt.slice(0, 60),
        provider: op.provider,
        providerLabel: op.provider === "codex" ? "Codex" : "Claude Code",
        model: op.model,
        status: "running",
        revision: "1",
        turnRevision: "t0",
        updatedAt: this.now(),
        live: true,
        pinned: false,
        archived: false,
        canSteer: true,
      }
      this.sessions.set(id, session)
      return this.say(session, op.prompt)
    }
    if ("sessionId" in op) return this.applyToSession(op, expected)
    switch (op.kind) {
      case "save": {
        const file = this.files.get(op.fileId)
        if (!file) return "not_found"
        if (this.scenario === "fileChanged") {
          this.scenario = "normal"
          file.revision += 1
          file.text += "\nChanged on the computer.\n"
        }
        if (String(file.revision) !== expected) return "stale_revision"
        file.text = op.text
        file.revision += 1
        this.emit("invalidate", op.projectId)
        return { resultId: String(file.revision) }
      }
      case "stage":
      case "unstage":
        for (const id of op.fileIds) {
          if (op.kind === "stage") this.staged.add(id)
          else this.staged.delete(id)
        }
        this.emit("invalidate", op.projectId)
        return {}
      case "commit":
        if (!this.staged.size) return "nothing_staged"
        this.staged.clear()
        this.emit("invalidate", op.projectId)
        return { resultId: "c0ffee12" }
      case "push":
        this.emit("invalidate", op.projectId)
        return {}
      case "openShell":
        this.leases.set(op.leaseId, { projectId: op.projectId, expiresAt: this.now() + 15 * 60000, last: 0 })
        this.terminal = "\u001b[32mstudio\u001b[0m shop % "
        this.emit("summary", op.projectId)
        return { resultId: op.leaseId }
      case "closeShell":
        this.leases.delete(op.leaseId)
        this.emit("summary", op.projectId)
        return {}
      default:
        return {}
    }
  }

  private applyToSession(op: Operation & { sessionId: string }, expected: string) {
    const session = this.sessions.get(op.sessionId)
    if (!session) return "not_found"
    const queue = this.queues.get(session.id) ?? []
    this.queues.set(session.id, queue)
    switch (op.kind) {
      case "send":
        if (session.status === "running") {
          queue.push({ id: `queued-${this.sequence + 10}`, text: op.text })
          this.emit("block", session.projectId, session.id)
          return { sessionId: session.id }
        }
        return this.say(session, op.text)
      case "stop":
        if (session.runId !== op.runId) return "already_finished"
        delete session.runId
        this.paused.add(session.id)
        this.touch(session, { status: "stopped" })
        this.emit("finished", session.projectId, session.id)
        return {}
      case "steer":
        if (session.runId !== op.runId) return "already_finished"
        this.blocks
          .get(session.id)
          ?.push({ id: `s-${this.sequence}`, role: "user", text: op.text, revision: "1", at: this.now() })
        this.emit("block", session.projectId, session.id)
        return {}
      case "decide":
      case "answer": {
        const id = op.kind === "decide" ? op.decisionId : op.questionId
        const entry = this.pending.find(item => item.id === id)
        if (entry && this.scenario === "answeredFirst") this.resolve(entry.id)
        if (!entry || expected !== id || this.scenario === "answeredFirst") return "already_resolved"
        if (!entry.decidable) return "desktop_only"
        this.pending = this.pending.filter(item => item !== entry)
        this.touch(session, { status: "running", runId: session.runId ?? "run-next" })
        this.emit("resolved", session.projectId, session.id)
        return {}
      }
      case "queueEdit":
      case "queueCancel":
      case "queueMove": {
        const at = queue.findIndex(item => item.id === op.messageId)
        const item = queue[at]
        if (!item) return "not_found"
        if (op.kind === "queueEdit") item.text = op.text
        else {
          queue.splice(at, 1)
          if (op.kind === "queueMove") queue.splice(op.toIndex, 0, item)
        }
        this.emit("block", session.projectId, session.id)
        return {}
      }
      case "queueResume":
        this.paused.delete(session.id)
        this.emit("block", session.projectId, session.id)
        return {}
      case "fork":
      case "regenerate": {
        const id = `fork-${this.sessions.size + 1}`
        const title = op.kind === "fork" ? op.title ?? `${session.title} branch` : session.title
        this.sessions.set(id, {
          ...session,
          id,
          title,
          parentId: session.id,
          status: "completed",
          updatedAt: this.now(),
        })
        this.blocks.set(id, [...(this.blocks.get(session.id) ?? [])])
        this.emit("summary", session.projectId, id)
        return { sessionId: id }
      }
      case "rename":
        this.touch(session, { title: op.title })
        return {}
      case "pin":
        this.touch(session, { pinned: op.pinned })
        return {}
      case "archive":
      case "restoreSession":
        this.touch(session, { archived: op.kind === "archive" })
        return {}
      case "deleteSession":
        if (op.confirmTitle !== session.title) return "title_mismatch"
        this.sessions.delete(session.id)
        this.emit("invalidate", session.projectId)
        return {}
      case "updateGoal":
        if (op.goalAction === "clear") delete session.goal
        else if (op.goal) session.goal = op.goal
        this.emit("invalidate", session.projectId, session.id)
        return {}
      default:
        this.touch(session)
        return {}
    }
  }

  private content(
    request: Request,
    path: string,
    params: Record<string, string>,
    body: Record<string, unknown>,
  ): Reply {
    const now = this.now()
    const projects = Object.keys(this.grants)
    const own = <Item extends { projectId: string }>(items: Item[]) =>
      items.filter(
        item => projects.includes(item.projectId) && (!params.project || item.projectId === params.project),
      )
    if (path === "/uploads" && request.method === "POST") {
      const id = `up-${this.slots.size + 1}`
      const size = Number(body.size)
      const parts = Math.max(1, Math.ceil(size / 262144))
      this.slots.set(id, {
        projectId: String(body.projectId),
        name: String(body.name),
        mimeType: String(body.mimeType),
        size,
        parts,
        received: new Set(),
      })
      return reply(200, { uploadId: id, partSize: 262144, parts, expiresAt: now + 900000 })
    }
    if (path.startsWith("/uploads/")) {
      const [, , id = "", step, index] = path.split("/")
      const slot = this.slots.get(id)
      if (!slot) return failure(404, "not_found")
      if (request.method === "DELETE") {
        this.slots.delete(id)
        return reply(204, undefined)
      }
      if (step === "parts") {
        slot.received.add(Number(index))
        return reply(200, { received: [...slot.received] })
      }
      if (slot.received.size < slot.parts) return failure(409, "missing_part")
      return reply(200, {
        resourceId: `res-${id}`,
        name: slot.name,
        mimeType: slot.mimeType,
        size: slot.size,
      })
    }
    if (path.startsWith("/resources/") || (path.startsWith("/preview/") && request.method === "GET")) {
      const type = "image/png"
      return {
        ...reply(200, undefined, { "content-type": type, "x-total-size": "77" }),
        bytes: async () => decode(PIXEL),
      }
    }
    switch (path) {
      case "/capabilities": {
        const held = this.grants[params.project ?? ""] ?? []
        const operations = ["send", "stop", "steer", "fork", "regenerate", "compact", "create"]
        return reply(200, {
          version: "0.20.0",
          projectId: params.project,
          providers: [
            {
              id: "codex",
              label: "Codex",
              ready: true,
              operations,
              models: [
                { id: "gpt-5.5", name: "GPT-5.5", efforts: ["low", "medium", "high"] },
                { id: "gpt-5.5-mini", name: "GPT-5.5 mini", efforts: [] },
              ],
            },
            {
              id: "claude",
              label: "Claude Code",
              ready: true,
              operations,
              models: [
                { id: "claude-opus-5", name: "Opus 5", efforts: ["low", "high"] },
                { id: "claude-sonnet-5", name: "Sonnet 5", efforts: ["low", "high"] },
              ],
            },
            {
              id: "gemini",
              label: "Gemini",
              ready: false,
              reason: "Sign in on your computer first.",
              operations: [],
              models: [],
            },
          ],
          operations: held.length > 1 ? [...operations, "rename", "updateGoal", "pin", "archive"] : [],
          limits: { attachments: held.includes("attach") ? 4 : 0, fileBytes: 10485760, turnBytes: 20971520 },
        })
      }
      case "/changes":
        return reply(200, {
          scope: "workingTree",
          branch: "fix/cart-total",
          head: "a1b2c3d",
          indexId: `index-${[...this.staged].join("-") || "empty"}`,
          upstreamId: "up-origin",
          upstream: "origin/fix/cart-total",
          ahead: 1,
          behind: 0,
          revision: `r${this.staged.size}`,
          files: [
            {
              fileId: "f-cart",
              path: "src/cart/cart.ts",
              status: "modified",
              additions: 3,
              deletions: 2,
              staged: this.staged.has("f-cart"),
              unstaged: !this.staged.has("f-cart"),
            },
            {
              fileId: "f-test",
              path: "src/cart/cart.test.ts",
              status: "added",
              additions: 4,
              deletions: 0,
              staged: this.staged.has("f-test"),
              unstaged: !this.staged.has("f-test"),
            },
            {
              fileId: "f-long",
              path: "packages/storefront/src/features/checkout/summary/OrderSummaryWithDiscounts.tsx",
              status: "deleted",
              additions: 0,
              deletions: 188,
              staged: false,
              unstaged: true,
            },
          ],
          truncated: false,
        })
      case "/diff":
        return reply(200, {
          fileId: params.file,
          path: this.files.get(params.file ?? "")?.path ?? "src/cart/cart.ts",
          status: "modified",
          revision: "d1",
          binary: false,
          truncated: false,
          hunks: [
            {
              header: "@@ -1,5 +1,5 @@ export function total",
              lines: [
                { kind: "context", text: "export function total(items: Item[]) {", old: 1, new: 1 },
                {
                  kind: "del",
                  text: "  const parts = items.map(item => Math.round(item.price * item.count))",
                  old: 2,
                },
                { kind: "del", text: "  return parts.reduce((sum, part) => sum + part, 0) / 100", old: 3 },
                {
                  kind: "add",
                  text: "  const cents = items.reduce((sum, item) => sum + item.price * item.count, 0)",
                  new: 2,
                },
                { kind: "add", text: "  return Math.round(cents) / 100", new: 3 },
                { kind: "context", text: "}", old: 4, new: 4 },
              ],
            },
            {
              header: "@@ -20,3 +20,4 @@",
              lines: [
                { kind: "context", text: "export type Item = {", old: 20, new: 20 },
                { kind: "add", text: "  /** cents */", new: 21 },
                { kind: "context", text: "  price: number", old: 21, new: 22 },
              ],
            },
          ],
        })
      case "/files": {
        const folder = params.folder
        const entries =
          folder === "d-src"
            ? [
                { id: "f-cart", name: "cart.ts", path: "src/cart/cart.ts", kind: "file", size: 180 },
                {
                  id: "f-test",
                  name: "cart.test.ts",
                  path: "src/cart/cart.test.ts",
                  kind: "file",
                  size: 120,
                },
              ]
            : [
                { id: "d-src", name: "src", path: "src", kind: "folder" },
                { id: "f-readme", name: "README.md", path: "README.md", kind: "file", size: 52 },
                { id: "f-logo", name: "logo.png", path: "logo.png", kind: "file", size: 20480 },
              ]
        return reply(200, {
          folderId: folder ?? "root",
          path: folder === "d-src" ? "src" : "",
          entries,
          truncated: false,
        })
      }
      case "/file": {
        const file = this.files.get(params.file ?? "")
        if (!file) {
          return reply(200, {
            fileId: params.file,
            path: "logo.png",
            size: 20480,
            binary: true,
            truncated: false,
            editable: false,
            revision: "1",
            text: "",
            eol: "lf",
          })
        }
        return reply(200, {
          fileId: params.file,
          path: file.path,
          size: file.text.length,
          binary: false,
          truncated: false,
          editable: this.grants[params.project ?? ""]?.includes("edit") ?? false,
          revision: String(file.revision),
          text: file.text,
          eol: "lf",
        })
      }
      case "/search": {
        const text = String(body.query).toLowerCase()
        const scope = body.scope
        const allowed = body.projectIds as string[]
        const hits =
          scope === "sessions"
            ? [...this.sessions.values()]
                .filter(item => allowed.includes(item.projectId) && item.title.toLowerCase().includes(text))
                .map(item => ({ kind: "session", projectId: item.projectId, id: item.id, title: item.title }))
            : [...this.files]
                .filter(([, file]) =>
                  (scope === "files" ? file.path : file.text).toLowerCase().includes(text),
                )
                .map(([id, file]) => {
                  const line = file.text.split("\n").findIndex(row => row.toLowerCase().includes(text))
                  return scope === "files"
                    ? { kind: "file", projectId: "p-shop", id, title: file.path }
                    : {
                        kind: "content",
                        projectId: "p-shop",
                        id,
                        title: file.path,
                        snippet: file.text.split("\n")[line]?.trim() ?? "",
                        line: line + 1,
                      }
                })
        return reply(200, { hits })
      }
      case "/terminal/input": {
        const lease = this.leases.get(String(body.leaseId))
        if (!lease) return failure(403, "lease_expired")
        const sequence = Number(body.sequence)
        if (sequence <= lease.last) return reply(200, { acknowledged: lease.last })
        if (sequence !== lease.last + 1) return failure(409, "sequence_gap")
        lease.last = sequence
        const data = String(body.data)
        this.terminal +=
          data === "\r" ? "\r\nREADME.md  \u001b[34msrc\u001b[0m\r\n\u001b[32mstudio\u001b[0m shop % " : data
        for (const listener of [...this.listeners]) listener()
        return reply(200, { acknowledged: sequence })
      }
      case "/terminal/output": {
        const lease = this.leases.get(params.lease ?? "")
        if (!lease) return failure(403, "lease_expired")
        const from = Number(params.after ?? 0)
        const text = this.terminal.slice(from)
        if (!text && params.after !== undefined) {
          return new Promise<Reply>(resolve =>
            setTimeout(
              () =>
                resolve(
                  reply(200, {
                    data: encode(this.terminal.slice(from)),
                    cursor: String(this.terminal.length),
                    gap: false,
                    closed: false,
                    expiresAt: lease.expiresAt,
                  }),
                ),
              250,
            ),
          ) as unknown as Reply
        }
        return reply(200, {
          data: encode(text),
          cursor: String(this.terminal.length),
          gap: false,
          closed: false,
          expiresAt: lease.expiresAt,
        })
      }
      case "/preview":
        return reply(200, { previews: [{ id: "view-1", origin: "http://localhost:3000" }] })
      case "/activity":
        return reply(200, {
          events: own([
            {
              id: "e1",
              projectId: "p-docs",
              sessionId: "guide",
              title: "Writing guide",
              tool: "Read style.md",
              status: "running",
              at: now - 60000,
              count: 3,
            },
            {
              id: "e2",
              projectId: "p-shop",
              sessionId: "fixture",
              title: "Checkout total",
              tool: "Edited cart.ts",
              status: "waiting",
              at: now - 120000,
            },
            {
              id: "e3",
              projectId: "p-api",
              sessionId: "flaky",
              title: "Flaky login test",
              status: "failed",
              at: now - 10800000,
            },
          ]),
        })
      case "/crew":
        return reply(200, {
          members: [
            {
              id: "bot",
              name: "VibeBot",
              role: "Keeps an eye on every project",
              status: "idle",
              tasks: 0,
              kind: "bot",
              projectIds: projects,
            },
            {
              id: "mate-ada",
              name: "Ada",
              role: "Reviews pull requests",
              status: "working",
              tasks: 2,
              kind: "teammate",
              sessionId: "schema",
              model: "Opus 5",
              projectIds: ["p-api"],
            },
            {
              id: "sub-1",
              name: "Link checker",
              role: "Checks links in the guide",
              status: "running",
              tasks: 1,
              kind: "subagent",
              parentId: "guide",
              sessionId: "guide",
              projectIds: ["p-docs"],
            },
          ],
        })
      case "/tasks":
        return reply(200, {
          tasks: own([
            {
              id: "k1",
              title: "Review the migration plan",
              status: "active",
              projectId: "p-api",
              sessionId: "schema",
              owner: "Ada",
              at: now - 240000,
            },
            {
              id: "k2",
              title: "Write release notes",
              status: "pending",
              projectId: "p-docs",
              owner: "VibeBot",
              dependsOn: ["k1"],
              at: now - 200000,
            },
            {
              id: "k3",
              title: "Fix the rounding bug",
              status: "completed",
              projectId: "p-shop",
              sessionId: "fixture",
              at: now - 900000,
            },
            {
              id: "k4",
              title: "Retry the login test",
              status: "failed",
              projectId: "p-api",
              sessionId: "flaky",
              at: now - 10800000,
            },
          ]),
        })
      case "/usage":
        return reply(200, {
          observedAt: now - 30000,
          timezone: "Asia/Karachi",
          complete: false,
          providers: own([
            {
              id: "codex",
              label: "Codex",
              projectId: "p-shop",
              inputTokens: 1820000,
              outputTokens: 94000,
              cachedTokens: 1200000,
              costUsd: 4.12,
              source: "reported",
            },
            {
              id: "claude",
              label: "Claude Code",
              projectId: "p-api",
              inputTokens: 640000,
              outputTokens: 51000,
              cachedTokens: null,
              costUsd: null,
              source: "unavailable",
            },
            {
              id: "claude",
              label: "Claude Code",
              projectId: "p-docs",
              inputTokens: 120000,
              outputTokens: 18000,
              cachedTokens: 60000,
              costUsd: 0.9,
              source: "estimate",
            },
          ]),
          quotas: [
            { provider: "codex", label: "5 hour limit", usedPercent: 62, resetsAt: now + 5400000 },
            { provider: "claude", label: "Weekly limit", usedPercent: null, resetsAt: null },
          ],
        })
      case "/skills":
        return reply(200, {
          skills: [
            {
              id: "sk-review",
              name: "code-review",
              purpose: "Reviews a change for bugs",
              access: "Reads this project",
            },
            { id: "sk-docs", name: "docs-writer", purpose: "Writes clear documentation" },
          ],
          servers: [
            { name: "GitHub", status: "connected", tools: 24 },
            { name: "Figma", status: "needs sign in", tools: null },
          ],
        })
      case "/goals": {
        const goal = this.sessions.get(params.session ?? "")?.goal
        return reply(200, {
          goal: goal
            ? { text: goal, state: "active", startedAt: now - 600000, updatedAt: now - 60000 }
            : null,
        })
      }
      case "/checkpoints":
        return reply(200, {
          checkpoints: [
            { id: "cp1", at: now - 480000, files: 2, revision: "a1b2c3d", restorable: true },
            {
              id: "cp0",
              at: now - 7200000,
              files: 0,
              excluded: "Large files are not included",
              restorable: false,
            },
          ],
        })
      case "/automations":
        return reply(200, {
          automations: own([
            {
              id: "au1",
              name: "Morning test run",
              schedule: "Weekdays at 09:00",
              timezone: "Asia/Karachi",
              nextRunAt: now + 50000000,
              enabled: true,
              projectId: "p-api",
              runs: [
                { id: "r1", status: "completed", at: now - 36000000, sessionId: "flaky" },
                { id: "r0", status: "failed", at: now - 122400000 },
              ],
            },
            {
              id: "au2",
              name: "Weekly link check",
              schedule: "Mondays at 10:00",
              timezone: "Asia/Karachi",
              nextRunAt: null,
              enabled: false,
              projectId: "p-docs",
              runs: [],
            },
          ]),
          observedAt: now - 30000,
        })
      case "/worktrees":
        return reply(200, {
          worktrees: [
            { id: "w1", branch: "fix/cart-total", name: "shop", main: true, missing: false },
            { id: "w2", branch: "receipt-ui", name: "shop-receipt", main: false, missing: false },
            { id: "w3", branch: "old-banner", name: "shop-banner", main: false, missing: true },
          ],
        })
      case "/theme":
        return reply(200, {
          version: 1,
          name: "Midnight",
          dark: true,
          colors: {
            bg: "#0B0F1A",
            surface: "#141A29",
            raised: "#1D2538",
            text: "#EEF2FF",
            muted: "#A5B0CC",
            accent: "#A78BFA",
            onAccent: "#0B0F1A",
            danger: "#FDA4AF",
            warning: "#FCD34D",
            success: "#86EFAC",
          },
        })
      case "/devices/self/history":
        return reply(200, {
          events: [
            { at: now - 60000, operation: "decide", result: "applied", projectId: "p-shop" },
            { at: now - 400000, operation: "send", result: "applied", projectId: "p-shop" },
            { at: now - 86400000, operation: "grants", result: "changed" },
            { at: now - 172800000, operation: "pair", result: "approved" },
          ],
        })
      case "/devices/forget":
        this.scenario = "revoked"
        return reply(204, undefined)
      default:
        return failure(404, "not_found")
    }
  }
}

const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

function encode(text: string) {
  let out = ""
  for (let at = 0; at < text.length; at += 3) {
    const group =
      (text.charCodeAt(at) << 16) | ((text.charCodeAt(at + 1) || 0) << 8) | (text.charCodeAt(at + 2) || 0)
    out += DIGITS.charAt((group >> 18) & 63) + DIGITS.charAt((group >> 12) & 63)
    out += at + 1 < text.length ? DIGITS.charAt((group >> 6) & 63) : "="
    out += at + 2 < text.length ? DIGITS.charAt(group & 63) : "="
  }
  return out
}

function decode(text: string) {
  const clean = text.replace(/[=]+$/, "")
  const out: number[] = []
  let held = 0
  let bits = 0
  for (const letter of clean) {
    held = (held << 6) | DIGITS.indexOf(letter)
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out.push((held >> bits) & 255)
    }
  }
  return Uint8Array.from(out)
}
