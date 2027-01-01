import { linkTo, parseLink, resolveLink } from "../src/navigation/intents"
import { Clipboard, CLIP_LIFE } from "../src/security/clipboard"
import { Lock, shouldLock } from "../src/security/lock"
import { Bookmarks } from "../src/state/bookmarks"
import { DraftBook } from "../src/state/composer"
import { SeenBook, unread } from "../src/state/seen"
import type { AuthResult } from "../src/app/ports"
import { fakePorts } from "../src/dev/fakePorts"

test("links open only known places and carry only opaque ids", () => {
  const link = { view: "decision", hostId: "h:1", id: "ask~2" } as const
  expect(parseLink(linkTo(link))).toEqual(link)
  expect(parseLink("vibegrid-mobile://open/inbox")).toEqual({ view: "inbox" })
  for (const bad of [
    "vibegrid-mobile://open/allow/h/1",
    "vibegrid-mobile://open/thread/h/1/extra",
    "vibegrid-mobile://open/thread/h/1?text=rm",
    "vibegrid-mobile://open/thread/h/%2e%2e%2f",
    "vibegrid-mobile://open/thread/h/%",
    "https://example.com/open/inbox",
    null,
  ])
    expect(parseLink(bad)).toBeNull()
})

test("a link cannot reach another computer or a project that is not shared", () => {
  const bootstrap = {
    projects: [{ id: "p" }],
    grants: [{ projectId: "p", capabilities: ["view"] }],
    sessions: [
      { id: "ok", projectId: "p" },
      { id: "no", projectId: "q" },
    ],
    pending: [],
  } as never
  const open = (hostId: string, id: string) => resolveLink({ view: "thread", hostId, id }, "h", bootstrap)
  expect(open("other", "ok")).toEqual({ screen: "Unavailable", reason: "other_host" })
  expect(open("h", "no")).toEqual({ screen: "Unavailable", reason: "gone" })
  expect(resolveLink({ view: "decision", hostId: "h", id: "old" }, "h", bootstrap)).toEqual({
    screen: "Unavailable",
    reason: "gone",
  })
})

function lock(answer: AuthResult, lockTimeout: 0 | 60 = 0) {
  let now = 1000
  const { guard } = fakePorts()
  const it = new Lock(
    { ...guard, authenticate: async () => answer },
    { now: () => now },
    () => ({ lock: true, lockTimeout }),
    () => true,
  )
  return { it, wait: (ms: number) => (now += ms) }
}

test("the app stays locked until the phone confirms the person", async () => {
  const { it } = lock("cancelled")
  await it.init()
  await it.unlock()
  expect(it.store.getState()).toMatchObject({ locked: true, result: "cancelled" })
})

test("leaving covers the app and locks it after the chosen time", async () => {
  const { it, wait } = lock("ok", 60)
  await it.init()
  await it.unlock()
  it.left()
  expect(it.store.getState().covered).toBe(true)
  wait(59000)
  await it.returned()
  expect(it.store.getState()).toMatchObject({ locked: false, covered: false })
  it.left()
  wait(60000)
  await it.returned()
  expect(it.store.getState().locked).toBe(true)
})

test("moving the clock back locks the app", () => {
  expect(shouldLock({ lock: true, lockTimeout: 300 }, 5000, 4000)).toBe(true)
  expect(shouldLock({ lock: false, lockTimeout: 0 }, 1, 2)).toBe(false)
})

test("drafts survive a restart, expire after a day and go when access goes", async () => {
  const { vault } = fakePorts()
  let now = 1000
  const clock = { now: () => now }
  const first = new DraftBook(vault, "h", clock)
  await first.load()
  first.change("chat", { text: "later" })
  first.change("new:p", { text: "idea" })
  await first.flush()
  const second = new DraftBook(vault, "h", clock)
  await second.load()
  expect(second.draft("chat").text).toBe("later")
  second.prune(new Set(["chat"]), new Set())
  expect(second.draft("new:p").text).toBe("")
  await second.flush()
  now += 24 * 60 * 60 * 1000
  const third = new DraftBook(vault, "h", clock)
  await third.load()
  expect(third.draft("chat").text).toBe("")
})

test("a damaged file on the phone falls back to an empty one", async () => {
  const { vault } = fakePorts()
  await vault.write("drafts/h", "{broken")
  const drafts = new DraftBook(vault, "h", { now: () => 1 })
  await drafts.load()
  expect(drafts.get().drafts).toEqual({})
})

test("bookmarks keep the place and never the text", async () => {
  const { vault, memory } = fakePorts()
  const marks = new Bookmarks(vault, "h")
  await marks.load()
  const mark = { blockId: "b", sessionId: "s", projectId: "p", at: 1 }
  expect(marks.toggle(mark)).toBe(true)
  await marks.flush()
  expect(JSON.parse(memory.get("bookmarks/h")!)).toEqual({ bookmarks: [mark] })
  marks.retain(new Set(["other"]))
  expect(marks.has("s", "b")).toBe(false)
})

test("a chat is unread only when it changed after it was opened", async () => {
  const seen = new SeenBook(fakePorts().vault, "h", 100)
  await seen.load()
  const chat = (updatedAt: number, status = "completed") => ({ id: "s", updatedAt, status })
  expect(unread(seen.get(), chat(50))).toBe(false)
  expect(unread(seen.get(), chat(150))).toBe(true)
  seen.mark("s", 150)
  expect(unread(seen.get(), chat(150))).toBe(false)
  expect(unread(seen.get(), chat(200, "running"))).toBe(false)
})

test("only the newest copied text is cleared, after a minute", async () => {
  jest.useFakeTimers()
  const { guard } = fakePorts()
  const cleared: string[] = []
  const clipboard = new Clipboard({ ...guard, clearCopy: async id => !!cleared.push(id) }, () => true)
  await clipboard.copy("one")
  jest.advanceTimersByTime(CLIP_LIFE / 2)
  await clipboard.copy("two")
  jest.advanceTimersByTime(CLIP_LIFE - 1)
  expect(cleared).toEqual([])
  jest.advanceTimersByTime(1)
  expect(cleared).toEqual(["clip-2"])
  jest.useRealTimers()
})
