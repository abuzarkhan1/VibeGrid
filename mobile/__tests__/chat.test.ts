import type { Block } from "../src/api/generated/contract"
import { layoutDiagram } from "../src/features/chat/flowchart"
import { highlight } from "../src/features/chat/highlight"
import { parse, safeLink, StreamParser } from "../src/features/chat/markdownTree"
import {
  contextWarning,
  findItem,
  items,
  mergeLatest,
  mergeOlder,
  sameBlocks,
} from "../src/features/chat/blocks"

const SAMPLE = `# Title

Some **bold** and *soft* text with \`code\` and a [link](https://example.com/a).

- one
- two
  1. nested

> quoted

| A | B |
|---|---|
| 1 | 2 |

\`\`\`ts
const a = 1
\`\`\`

Done.`

test("streaming in any size ends with the same content as one parse", () => {
  const nodes = (text: string) => parse(text).map(piece => piece.node)
  for (const step of [1, 3, 7, 40]) {
    const stream = new StreamParser()
    for (let at = step; at < SAMPLE.length; at += step) stream.next(SAMPLE.slice(0, at))
    expect(stream.next(SAMPLE).map(piece => piece.node)).toEqual(nodes(SAMPLE))
  }
})

test("an unfinished fence stays readable", () => {
  expect(parse("Look:\n\n```ts\nconst a").at(-1)?.node).toEqual({
    kind: "code",
    text: "const a",
    language: "ts",
    open: true,
  })
  expect(parse("```ts\nconst a\n```")[0]?.node).toMatchObject({ open: false })
})

test("html, images and unsafe links never become active", () => {
  const text = JSON.stringify(
    parse(
      "<img src=x onerror=1> ![pic](https://a.com/x.png) [run](javascript:alert(1)) [file](file:///etc/passwd) [app](vibegrid-mobile://open/home)",
    ),
  )
  expect(text).not.toMatch(/"kind":"link","href":"(javascript|file|vibegrid)/)
  expect(text).not.toMatch(/"kind":"image"/)
  expect(safeLink("https://user@evil.com")).toBeNull()
  expect(safeLink("https://a.com/\u202egnp")).toBeNull()
  expect(safeLink("https://a.com")).toBe("https://a.com")
})

test("deeply nested quotes do not overflow", () => {
  expect(() => parse(`${"> ".repeat(400)}deep`)).not.toThrow()
})

test("a large or unknown code block stays plain", () => {
  expect(highlight("x", "nope")).toEqual([{ text: "x", tint: "code" }])
  expect(highlight("a ".repeat(20000), "ts")).toHaveLength(1)
  expect(highlight("const a = 'b'", "ts").some(span => span.tint === "keyword")).toBe(true)
  expect(
    highlight("const a = 'b' // c", "ts")
      .map(span => span.text)
      .join(""),
  ).toBe("const a = 'b' // c")
})

test("simple flowcharts are drawn and everything else falls back to source", () => {
  const drawn = layoutDiagram("graph TD\n  A[Cart] -->|sum| B{Round?}\n  B --> C(Total)\n  B -.-> A")
  expect(drawn?.nodes.map(node => node.label)).toEqual(["Cart", "Round?", "Total"])
  expect(drawn?.edges).toHaveLength(3)
  expect(layoutDiagram("sequenceDiagram\nA->>B: hi")).toBeNull()
  expect(layoutDiagram('graph TD\n click A "https://x"')).toBeNull()
  expect(layoutDiagram(`graph TD\n${Array.from({ length: 80 }, (_, at) => `n${at}`).join("\n")}`)).toBeNull()
})

const block = (id: number, revision = "1"): Block => ({ id: `b${id}`, role: "assistant", text: "", revision })
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, at) => block(from + at))

test("new pages join without gaps or repeats", () => {
  let loaded = mergeLatest({ blocks: [], before: null }, { blocks: range(40, 100), nextCursor: "40" })
  loaded = mergeOlder(loaded, { blocks: range(0, 45), nextCursor: undefined })
  expect(loaded.blocks).toHaveLength(100)
  loaded = mergeLatest(loaded, { blocks: range(45, 105), nextCursor: "45" })
  expect(loaded.blocks.map(item => item.id)).toEqual(range(0, 105).map(item => item.id))
  expect(loaded.before).toBeNull()
  const jumped = mergeLatest(loaded, { blocks: range(200, 260), nextCursor: "200" })
  expect(jumped).toMatchObject({ before: "200" })
  expect(jumped.blocks).toHaveLength(60)
})

test("unchanged blocks keep their identity", () => {
  const before = range(0, 3)
  const after = [block(0), block(1), block(2, "2")]
  const next = sameBlocks(before, after)
  expect(next[0]).toBe(before[0])
  expect(next[2]).toBe(after[2])
  expect(sameBlocks(before, range(0, 3))).toBe(before)
})

const tool = (id: string, status: "done" | "failed"): Block => ({
  ...block(0),
  id,
  role: "tool",
  tool: { title: id, kind: "read", status },
})

test("finished tools fold together and failures stay visible", () => {
  const list = items([block(1), tool("a", "done"), tool("b", "done"), tool("c", "failed"), tool("d", "done")])
  expect(list.map(item => item.kind)).toEqual(["block", "tools", "block", "tools"])
  expect(findItem(list, "b")).toBe(1)
})

test("context warnings need a known limit", () => {
  expect(contextWarning(99, undefined)).toBeNull()
  expect(contextWarning(79, 100)).toBeNull()
  expect(contextWarning(80, 100)).toBe("attention")
  expect(contextWarning(95, 100)).toBe("danger")
})

test("only the changed part of a live chat is rebuilt", () => {
  const blocks = [block(1), tool("a", "done"), tool("b", "done"), block(2)]
  const before = items(blocks)
  const after = items([...blocks.slice(0, 3), { ...block(2), revision: "9" }], before)
  expect(after[0]).toBe(before[0])
  expect(after[1]).toBe(before[1])
  expect(after[2]).not.toBe(before[2])
})
