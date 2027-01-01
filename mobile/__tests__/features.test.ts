import { expandFrom, startingPose, takeSource } from "../src/ui/expand"
import { releaseFor, shouldIntroduce } from "../src/app/releases"
import { groupActivity, groupTasks, waitsFor } from "../src/features/activity/timeline"
import { commandsFor, mentionTyped } from "../src/features/chat/commands"
import { exportText, fileName, hiddenCount } from "../src/features/chat/export"
import { crewStatus, crewTree } from "../src/features/crew/tree"
import { bytes, forEditing, languageOf, matches, withEol } from "../src/features/files/text"
import { compare, copyRows, diffRows } from "../src/features/git/diffLines"
import { filterCount, filtered, home, NO_FILTERS } from "../src/features/home/group"
import { filterHistory, operationLabel } from "../src/features/settings/history"
import { money, usageTotals } from "../src/features/usage/totals"
import { redact } from "../src/security/redact"
import { dirty, edit, openEditor, saveProblem } from "../src/ui/themes/editor"
import { DARK } from "../src/ui/tokens"

const kinds = (hunks: ReturnType<typeof compare>) =>
  hunks.flatMap(hunk => hunk.lines.map(line => `${line.kind[0]}${line.text}`))

test("a comparison keeps line numbers and only nearby lines", () => {
  const before = Array.from({ length: 20 }, (_, at) => `l${at + 1}`)
  const after = before.map(line => (line === "l10" ? "new" : line))
  const [hunk] = compare(before.join("\n"), after.join("\r\n"))
  expect(hunk?.lines).toHaveLength(8)
  expect(hunk?.lines[0]).toMatchObject({ text: "l7", old: 7, new: 7 })
  expect(kinds([hunk!]).slice(3, 5)).toEqual(["dl10", "anew"])
  expect(compare("same\n", "same\n")).toEqual([])
})

test("rebuilding a file from its comparison gives the new text", () => {
  let seed = 3
  const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max
  for (let round = 0; round < 60; round += 1) {
    const text = () => Array.from({ length: random(12) + 1 }, () => String(random(4))).join("\n")
    const [one, two] = [text(), text()]
    const lines = compare(one, two, 100).flatMap(hunk => hunk.lines)
    if (one === two) expect(lines).toEqual([])
    else {
      const side = (skip: string) =>
        lines
          .filter(line => line.kind !== skip)
          .map(line => line.text)
          .join("\n")
      expect([side("add"), side("del")]).toEqual([one, two])
    }
  }
})

test("copied lines leave out signs and headers", () => {
  const rows = diffRows(compare("a\nb", "a\nc"))
  expect(copyRows(rows, new Set(rows.map(row => row.key)))).toBe("a\nb\nc")
})

test("file text keeps its line endings and finds matches", () => {
  expect(withEol(forEditing("a\r\nb"), "crlf")).toBe("a\r\nb")
  expect(withEol("a\r\nb", "lf")).toBe("a\nb")
  expect(matches(["Cart", "x", "cart"], "CART")).toEqual([0, 2])
  expect(matches(["a"], "")).toEqual([])
  expect([bytes(52), bytes(20480), bytes(1572864)]).toEqual(["52 B", "20 KB", "1.5 MB"])
  expect([languageOf("a/B.TSX"), languageOf("LICENSE")]).toEqual(["typescript", ""])
})

const chat = (id: string, status: string, updatedAt: number, more = {}) =>
  ({ id, projectId: "p", title: id, provider: "codex", status, updatedAt, pinned: false, ...more } as never)

test("Home shows each chat once, with waiting requests first and quiet chats settled", () => {
  const day = 86400000
  const bootstrap = {
    sessions: [
      chat("a", "waiting", 9.5 * day),
      chat("b", "running", day),
      chat("c", "completed", 9.8 * day),
      chat("d", "completed", 9 * day, { archived: true }),
      chat("e", "completed", 2 * day),
      chat("f", "completed", 3 * day),
      chat("g", "stopped", day, { pinned: true }),
    ],
    pending: [
      { id: "2", sessionId: "a", createdAt: 2 },
      { id: "1", sessionId: "a", createdAt: 1 },
    ],
  } as never
  const view = home(bootstrap, 10 * day, item => item.id === "f")
  expect(view.active.map(item => item.session.id)).toEqual(["a", "g", "c", "f", "b"])
  expect(view.active[0]?.request?.id).toBe("1")
  expect(view.settled.map(item => item.session.id)).toEqual(["e"])
})

test("filters combine and pinned chats come first", () => {
  const list = [chat("a", "failed", 9), chat("b", "idle", 1, { pinned: true }), chat("c", "stopped", 5)]
  expect(filtered(list, NO_FILTERS, () => true).map(item => item.id)).toEqual(["b", "a", "c"])
  const filters = { status: "completed", provider: "codex", unread: true } as const
  expect(filtered(list, filters, item => item.id === "c").map(item => item.id)).toEqual(["c"])
  expect(filterCount(filters)).toBe(3)
})

test("commands appear only where the agent supports them", () => {
  const all = ["compact", "stop", "fork"]
  expect(commandsFor("/", all, true).map(item => [item.name, item.available])).toEqual([
    ["compact", false],
    ["stop", true],
    ["fork", true],
  ])
  expect(commandsFor("/co", [], false)).toEqual([])
  expect(commandsFor("please /stop", all, true)).toEqual([])
  expect([mentionTyped("see ", "see @"), mentionTyped("me", "me@")]).toEqual([true, false])
})

const event = (id: string, at: number, status: string, tool = "Read", sessionId = "s") =>
  ({ id, at, status, tool, sessionId, projectId: "p", title: "T", provider: "codex" } as never)

test("activity is grouped by chat, repeats are counted and duplicates dropped", () => {
  const groups = groupActivity(
    [
      event("1", 1, "completed"),
      event("2", 2, "completed"),
      event("2", 2, "completed"),
      event("3", 3, "running", "Edit"),
      event("4", 9, "completed", "Test", "t"),
    ],
    { state: "all" },
  )
  expect(groups.map(group => group.sessionId)).toEqual(["t", "s"])
  expect(groups[1]?.events.map(item => item.count ?? 1)).toEqual([1, 2])
  expect(groupActivity([event("1", 1, "running")], { state: "finished" })).toEqual([])
})

test("tasks are ordered by state and name what they wait for", () => {
  const task = (id: string, status: string, dependsOn: string[] = []) =>
    ({ id, title: id, status, projectId: "p", dependsOn, updatedAt: 1 } as never)
  const list = [task("a", "completed"), task("b", "pending", ["c", "a", "gone"]), task("c", "active")]
  expect(groupTasks(list).map(group => group.status)).toEqual(["active", "pending", "completed"])
  expect(waitsFor(list[1]!, list)).toEqual(["c"])
})

test("missing usage is never shown as zero", () => {
  const entry = (id: string, costUsd: number | null, source = "provider") => ({
    id,
    label: id,
    projectId: "p",
    inputTokens: 5,
    outputTokens: null,
    cachedTokens: null,
    costUsd,
    source,
  })
  const { all, providers } = usageTotals({
    providers: [entry("codex", 1.5), entry("codex", null), entry("claude", null, "estimate")],
    limits: [],
  } as never)
  expect(money(all.cost)).toBe("US$1.50 or more")
  expect(all.output).toEqual({ value: null, partial: false })
  expect(providers.map(item => [item.id, money(item.cost), item.estimated])).toEqual([
    ["codex", "US$1.50 or more", false],
    ["claude", "Unavailable", true],
  ])
})

test("the crew lists each member once and subagents under their parent", () => {
  const member = (id: string, kind: string, parentId?: string) =>
    ({ id, name: id, kind, parentId, projectIds: ["p"], status: "idle" } as never)
  const tree = crewTree([
    member("zoe", "teammate"),
    member("bot", "bot"),
    member("sub", "subagent", "zoe"),
    member("sub", "subagent", "zoe"),
  ])
  expect(tree.top.map(item => item.id)).toEqual(["bot", "zoe"])
  expect(tree.children.get("zoe")).toHaveLength(1)
  expect(crewStatus("strange")).toBe("Strange")
})

test("history filters by access and refusal", () => {
  const list = [
    { id: "1", at: 1, operation: "pair", result: "approved" },
    { id: "2", at: 2, operation: "send", result: "denied" },
  ] as never
  expect(filterHistory(list, "access").map(item => item.operation)).toEqual(["pair"])
  expect(filterHistory(list, "refused").map(item => item.operation)).toEqual(["send"])
  expect(operationLabel("stage_file")).toBe("Stage file")
})

const KEY = "abcdefgh12345678"
test("known secrets are hidden", () => {
  for (const text of [
    `sk-${KEY}${KEY}`,
    `ghp_${KEY}${KEY}`,
    `Authorization: Bearer ${KEY}`,
    `api_key="${KEY}"`,
    `password: ${KEY}`,
    `-----BEGIN PRIVATE KEY-----\n${KEY}`,
  ])
    expect(redact(text)).not.toContain(KEY)
  expect(redact("The token count is 900")).toBe("The token count is 900")
})

test("a JSON export stays valid and hides quoted secrets", () => {
  const blocks = [
    { id: "1", role: "user", text: `api_key="${KEY}" and token=${KEY}`, attachments: [{ id: "a" }] },
    { id: "2", role: "tool", text: "left out" },
  ] as never
  const text = exportText("Fix it", "", "json", blocks)
  expect(text).not.toContain(KEY)
  expect(JSON.parse(text).messages).toEqual([
    { role: "user", text: 'api_key="[hidden]" and token=[hidden]', attachmentsLeftOut: 1 },
  ])
  expect(hiddenCount(text)).toBe(2)
  expect([fileName("Fix: the /cart!", "json"), fileName("日本", "markdown")]).toEqual([
    "fix-the-cart.json",
    "chat.md",
  ])
})

test("what's new appears once, after an update, and never over a request", () => {
  const calm = { paired: true, pending: 0 }
  expect(shouldIntroduce("0.1.0-beta.2", "0.0.9", calm)).toBe(true)
  expect(shouldIntroduce("0.1.0", "0.1.0", calm)).toBe(false)
  expect(shouldIntroduce("0.1.0", null, calm)).toBe(false)
  expect(shouldIntroduce("0.1.0", "0.0.9", { paired: true, pending: 1 })).toBe(false)
  expect(releaseFor("9.0.0")).toBeNull()
})

test("the theme editor refuses unreadable colors and can go back", () => {
  const start = openEditor({ id: "x", name: "Mine", dark: true, palette: DARK })
  const next = edit(start, { kind: "color", key: "text", value: DARK.canvas })
  expect(dirty(next)).toBe(true)
  expect(saveProblem(next.current)).toMatch(/hard to read/)
  expect(edit(next, { kind: "color", key: "text", value: "red" })).toBe(next)
  expect(dirty(edit(next, { kind: "undo" }))).toBe(false)
  expect(saveProblem({ ...start.current, name: " " })).toBe("Give the theme a name.")
})

test("an image opens from its thumbnail once, and never from an old one", () => {
  const frame = { x: 10, y: 100, width: 160, height: 90 }
  expandFrom(frame, 1000)
  expect(takeSource(1100)).toEqual(frame)
  expect(takeSource(1100)).toBeNull()
  expandFrom(frame, 1000)
  expect(takeSource(9000)).toBeNull()
  const pose = startingPose(frame, { x: 0, y: 0, width: 360, height: 600 })
  expect(pose).toEqual({ x: -90, y: -155, scale: 0.15 })
})
