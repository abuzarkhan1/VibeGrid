import MarkdownIt, { type Token } from "markdown-it"
import { recent } from "./recent"

export type Inline =
  | { kind: "text" | "code"; text: string }
  | { kind: "strong" | "em" | "strike"; children: Inline[] }
  | { kind: "link"; href: string; children: Inline[] }
  | { kind: "break" }

export type Node =
  | { kind: "paragraph"; children: Inline[] }
  | { kind: "heading"; level: number; children: Inline[] }
  | { kind: "code"; text: string; language: string; open: boolean }
  | { kind: "list"; ordered: boolean; start: number; items: Node[][] }
  | { kind: "quote"; children: Node[] }
  | { kind: "table"; head: Inline[][]; rows: Inline[][][] }
  | { kind: "rule" }

export type Piece = { node: Node; from: number }

const parser = new MarkdownIt({ html: false, linkify: true, breaks: false, typographer: false }).disable([
  "image",
])
parser.linkify.set({ fuzzyEmail: false, fuzzyLink: false })
parser.validateLink = url => safeLink(url) !== null

const MAX = 200000
const DEPTH = 12

export function safeLink(url: string): string | null {
  const value = url.trim()
  if (value.length > 2000 || /[\u0000-\u0020\u007f\u202a-\u202e\u2066-\u2069]/.test(value)) return null
  return /^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(value) ? value : null
}

function inline(tokens: Token[]): Inline[] {
  type Frame = { kind: "root" | "strong" | "em" | "strike" | "link"; href?: string; children: Inline[] }
  const stack: Frame[] = [{ kind: "root", children: [] }]
  const add = (node: Inline) => stack[stack.length - 1]?.children.push(node)
  for (const token of tokens) {
    switch (token.type) {
      case "text":
        if (token.content) add({ kind: "text", text: token.content })
        break
      case "code_inline":
        add({ kind: "code", text: token.content })
        break
      case "softbreak":
        add({ kind: "text", text: " " })
        break
      case "hardbreak":
        add({ kind: "break" })
        break
      case "strong_open":
      case "em_open":
      case "s_open":
        stack.push({
          kind: token.type === "s_open" ? "strike" : token.type === "em_open" ? "em" : "strong",
          children: [],
        })
        break
      case "link_open":
        stack.push({ kind: "link", href: safeLink(String(token.attrGet("href") ?? "")) ?? "", children: [] })
        break
      default:
        if (token.nesting === -1 && stack.length > 1) {
          const { kind, href, children } = stack.pop() as Frame
          if (kind === "link" && href) add({ kind, href, children })
          else if (kind === "strong" || kind === "em" || kind === "strike") add({ kind, children })
          else children.forEach(add)
        } else if (token.content) add({ kind: "text", text: token.content })
    }
  }
  while (stack.length > 1) {
    const { children } = stack.pop() as Frame
    children.forEach(add)
  }
  return stack[0]?.children ?? []
}

function closing(tokens: Token[], from: number) {
  let depth = 0
  for (let at = from; at < tokens.length; at += 1) {
    depth += tokens[at]?.nesting ?? 0
    if (depth === 0) return at
  }
  return tokens.length - 1
}

function build(tokens: Token[], lines: string[], depth = 0): Piece[] {
  const out: Piece[] = []
  let at = 0
  while (at < tokens.length) {
    const token = tokens[at] as Token
    const end = token.nesting === 1 ? closing(tokens, at) : at
    const inner = tokens.slice(at + 1, end)
    const from = token.map?.[0] ?? 0
    const add = (node: Node) => out.push({ node, from })
    if (depth > DEPTH) {
      const text = inner.map(part => part.content).join(" ") || token.content
      if (text) add({ kind: "paragraph", children: [{ kind: "text", text }] })
    } else if (token.type === "paragraph_open") {
      add({ kind: "paragraph", children: inline(inner[0]?.children ?? []) })
    } else if (token.type === "heading_open") {
      add({ kind: "heading", level: Number(token.tag.slice(1)), children: inline(inner[0]?.children ?? []) })
    } else if (token.type === "fence" || token.type === "code_block") {
      const last = lines[(token.map?.[1] ?? 1) - 1]?.trim() ?? ""
      const open =
        token.type === "fence" && ((token.map?.[1] ?? 0) - from < 2 || !last.startsWith(token.markup))
      add({
        kind: "code",
        text: token.content.replace(/\n$/, ""),
        language: (token.info.trim().split(/\s+/)[0] ?? "").toLowerCase(),
        open,
      })
    } else if (token.type === "bullet_list_open" || token.type === "ordered_list_open") {
      const items: Node[][] = []
      for (let index = 0; index < inner.length; index += 1) {
        const stop = closing(inner, index)
        items.push(build(inner.slice(index + 1, stop), lines, depth + 1).map(piece => piece.node))
        index = stop
      }
      add({
        kind: "list",
        ordered: token.type.startsWith("ordered"),
        start: Number(token.attrGet("start") ?? 1),
        items,
      })
    } else if (token.type === "blockquote_open") {
      add({ kind: "quote", children: build(inner, lines, depth + 1).map(piece => piece.node) })
    } else if (token.type === "table_open") {
      const rows: Inline[][][] = []
      for (const part of inner) {
        if (part.type === "tr_open") rows.push([])
        else if (part.type === "inline") rows[rows.length - 1]?.push(inline(part.children ?? []))
      }
      add({ kind: "table", head: rows[0] ?? [], rows: rows.slice(1) })
    } else if (token.type === "hr") add({ kind: "rule" })
    else if (token.type === "inline") add({ kind: "paragraph", children: inline(token.children ?? []) })
    at = end + 1
  }
  return out
}

export function parse(text: string): Piece[] {
  const source = text.length > MAX ? text.slice(0, MAX) : text
  return build(parser.parse(source, {}), source.split("\n"))
}

const parsed = recent(80, parse)

export class StreamParser {
  private text = ""
  private pieces: Piece[] = []

  next(text: string): Piece[] {
    if (text === this.text) return this.pieces
    const last = this.pieces.at(-1)
    if (last && text.startsWith(this.text) && this.pieces.length > 1) {
      const lines = text.split("\n")
      const tail = parse(lines.slice(last.from).join("\n")).map(piece => ({
        ...piece,
        from: piece.from + last.from,
      }))
      this.pieces = [...this.pieces.slice(0, -1), ...tail]
    } else this.pieces = parsed(text)
    this.text = text
    return this.pieces
  }
}

export function plain(nodes: Inline[]): string {
  return nodes
    .map(node => (node.kind === "break" ? "\n" : "children" in node ? plain(node.children) : node.text))
    .join("")
}
