import * as validators from "../src/api/generated/validators"
import { query } from "../src/api/client"
import { fakePorts, FIXTURE_ORIGIN } from "../src/dev/fakePorts"

const p = { project: "p-shop" }
const cases: [keyof typeof validators, string, object?][] = [
  ["Health", "/health"],
  ["PairStarted", "/pair/start", {}],
  ["PairStatus", "/pair/status", {}],
  ["Challenged", "/auth/challenge", {}],
  ["Token", "/auth/prove", {}],
  ["Bootstrap", "/bootstrap"],
  ["Capabilities", query("/capabilities", p)],
  ["SessionList", "/projects/p-shop/sessions"],
  ["SessionPage", "/sessions/fixture"],
  ["Transcript", "/sessions/fixture/export"],
  ["ChangesList", query("/changes", p)],
  ["Diff", query("/diff", { ...p, file: "f-cart" })],
  ["FileList", query("/files", p)],
  ["FileText", query("/file", { ...p, file: "f-cart" })],
  ["SearchResult", "/search", { projectIds: ["p-shop"], scope: "files", query: "cart" }],
  ["UploadSlot", "/uploads", { projectId: "p-shop", name: "a", mimeType: "text/plain", size: 1 }],
  ["Previews", query("/preview", p)],
  ["Activity", "/activity"],
  ["Crew", "/crew"],
  ["Tasks", "/tasks"],
  ["Usage", "/usage"],
  ["Skills", "/skills"],
  ["Goals", query("/goals", { ...p, session: "fixture" })],
  ["Checkpoints", query("/checkpoints", p)],
  ["Automations", "/automations"],
  ["Worktrees", query("/worktrees", p)],
  ["ThemePalette", "/theme"],
  ["History", "/devices/self/history"],
]

test.each(cases.map(([name, path, body = null]) => [name, path, body] as const))(
  "the demo desktop answers %s like the real one",
  async (name, path, body) => {
    const { host } = fakePorts()
    const answer = await host.http({
      method: body ? "POST" : "GET",
      url: `${FIXTURE_ORIGIN}/mobile/v1${path}`,
      headers: { authorization: "Bearer x" },
      body: body ? JSON.stringify(body) : undefined,
    })
    const value = JSON.parse(await answer.text())
    const validate = validators[name] as ((value: unknown) => boolean) & { errors?: unknown }
    if (!validate(value)) throw new Error(JSON.stringify(validate.errors))
  },
)
