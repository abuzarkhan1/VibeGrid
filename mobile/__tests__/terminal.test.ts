import { fromBase64 } from "../src/api/encoding"
import { ApiError } from "../src/api/errors"
import { control, lineCount, multiline, pasteText, special } from "../src/features/terminal/keys"
import { ShellSession } from "../src/features/terminal/session"
import { indexed, runs, Terminal, width } from "../src/features/terminal/vt"
import { until } from "./support/session"

const ESC = "\u001b"
const show = (terminal: Terminal) => terminal.screen.map(line => line.chars.join("").trimEnd())
const base64 = (text: string) => Buffer.from(text, "utf8").toString("base64")

test("text wraps at the edge and scrolls into the history", () => {
  const terminal = new Terminal(5, 2)
  terminal.write("abcdefg\r\nxy")
  expect(show(terminal)).toEqual(["fg", "xy"])
  expect(terminal.history).toHaveLength(1)
  expect(terminal.history[0]?.chars.join("")).toBe("abcde")
})

test("cursor moves, clears and colors are understood", () => {
  const terminal = new Terminal(20, 4)
  terminal.write(`one\r\ntwo${ESC}[1;1H${ESC}[31;1mred${ESC}[0m${ESC}[K`)
  expect(show(terminal).slice(0, 2)).toEqual(["red", "two"])
  const [first] = runs(terminal.screen[0]!)
  expect(first).toMatchObject({ text: "red", style: { bold: true, front: indexed(1) } })
  terminal.write(`${ESC}[2J`)
  expect(show(terminal).every(line => !line)).toBe(true)
})

test("a sequence split between two parts is still one sequence", () => {
  const terminal = new Terminal(20, 2)
  terminal.write(`a${ESC}[3`)
  terminal.write("2mb")
  expect(show(terminal)[0]).toBe("ab")
  expect(runs(terminal.screen[0]!).find(run => run.text.startsWith("b"))?.style.front).toBe(indexed(2))
})

test("a full screen program leaves the earlier screen as it was", () => {
  const terminal = new Terminal(20, 3)
  terminal.write("prompt")
  terminal.write(`${ESC}[?1049h${ESC}[Heditor`)
  expect(terminal.alternate).toBe(true)
  terminal.write(`${ESC}[?1049l`)
  expect(show(terminal)[0]).toBe("prompt")
})

test("links, clipboard writes and unknown commands never reach the screen", () => {
  const terminal = new Terminal(40, 2)
  terminal.write(`${ESC}]52;c;c2VjcmV0${ESC}\\${ESC}]8;;https://bad.example\u0007ok${ESC}]8;;\u0007`)
  terminal.write(`${ESC}P1$qm${ESC}\\${ESC}[999z!`)
  expect(show(terminal)[0]).toBe("ok!")
  expect(terminal.takeReplies()).toBe("")
})

test("damaged input never throws and never grows without a limit", () => {
  const terminal = new Terminal(10, 3)
  let seed = 7
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648)
  for (let at = 0; at < 400; at += 1) {
    terminal.write(Array.from({ length: 40 }, () => String.fromCharCode(next() % 160)).join("") + ESC + "[")
  }
  terminal.write(`${ESC}[99999999;99999999H${ESC}[99999999L${ESC}[99999999b`)
  for (let at = 0; at < 4000; at += 1) terminal.write("line\r\n")
  expect(terminal.screen).toHaveLength(3)
  expect(terminal.history.length).toBeLessThanOrEqual(2000)
})

test("wide and combining characters keep their columns", () => {
  expect([width("a"), width("日"), width("🚀"), width("\u0301")]).toEqual([1, 2, 2, 0])
  const terminal = new Terminal(6, 2)
  terminal.write("日本e\u0301")
  expect(terminal.cursor.x).toBe(5)
})

test("resizing keeps what was on the screen", () => {
  const terminal = new Terminal(10, 4)
  terminal.write("one\r\ntwo")
  terminal.resize(20, 2)
  expect(show(terminal)).toEqual(["one", "two"])
})

test("keys and pasted text become the bytes a shell expects", () => {
  expect(control("c")).toBe("\u0003")
  expect(special("up", false)).toBe(`${ESC}[A`)
  expect(special("up", true)).toBe(`${ESC}OA`)
  expect(pasteText("ls\nrm\u001b[201~x", true)).toBe(`${ESC}[200~ls\rrm[201~x${ESC}[201~`)
  expect([multiline("ls\n"), multiline("ls\nrm"), lineCount("a\r\nb\nc")]).toEqual([false, true, 3])
})

type Sent = { sequence: number; data: string; cols?: number }
function shell(outputs: (object | Error)[]) {
  const sent: Sent[] = []
  let fail: ApiError | null = null
  const client = {
    post: async (_path: string, body: unknown) => {
      if (fail) throw fail
      sent.push(body as Sent)
      return { acknowledged: 4 }
    },
    get: async (_name: string, _path: string, signal?: AbortSignal) => {
      const next = outputs.shift()
      if (next instanceof Error) throw next
      if (next) return next
      return new Promise((_, reject) =>
        signal?.addEventListener("abort", () => reject(new ApiError("network", "cancelled"))),
      )
    },
  }
  const session = new ShellSession(client as never, "lease-1", 80, 24, () => Promise.resolve())
  return { session, sent, refuse: (error: ApiError) => (fail = error) }
}
const part = (data: string, more: object = {}) => ({
  cursor: "c1",
  data: base64(data),
  gap: false,
  closed: false,
  ...more,
})

test("typed input continues the computer's own numbering", async () => {
  const { session, sent } = shell([part("ready $ ")])
  await session.attach()
  await until(() => session.store.getState().state === "live")
  expect(session.type("ls\r")).toBe(true)
  await until(() => sent.some(item => item.data === "ls\r"))
  expect(sent.map(item => item.sequence)).toEqual([1, 5, 6])
  session.detach()
  expect(session.type("x")).toBe(false)
})

test("input that may have been lost is never typed again", async () => {
  const { session, sent, refuse } = shell([part("$ ")])
  await session.attach()
  await until(() => session.store.getState().state === "live")
  refuse(new ApiError("network", "network"))
  session.type("rm file\r")
  await until(() => session.store.getState().state === "reconnecting")
  expect(session.type("y")).toBe(false)
  expect(sent.some(item => item.data.includes("rm"))).toBe(false)
})

test("a closed terminal says so and stops", async () => {
  const { session } = shell([part("bye", { closed: true })])
  await session.attach()
  await until(() => session.store.getState().state === "closed")
  expect(session.store.getState().code).toBe("shell_closed")
})

test("a letter split between two reads arrives whole", async () => {
  const bytes = Buffer.from("é")
  const half = (at: number) => ({ ...part(""), data: bytes.subarray(at, at + 1).toString("base64") })
  const { session } = shell([half(0), half(1)])
  await session.attach()
  await until(() => show(session.terminal)[0] === "é")
  expect(fromBase64(base64("é"))).toHaveLength(2)
  session.detach()
})
