import bash from "highlight.js/lib/languages/bash"
import css from "highlight.js/lib/languages/css"
import diff from "highlight.js/lib/languages/diff"
import go from "highlight.js/lib/languages/go"
import java from "highlight.js/lib/languages/java"
import javascript from "highlight.js/lib/languages/javascript"
import json from "highlight.js/lib/languages/json"
import kotlin from "highlight.js/lib/languages/kotlin"
import markdown from "highlight.js/lib/languages/markdown"
import python from "highlight.js/lib/languages/python"
import rust from "highlight.js/lib/languages/rust"
import sql from "highlight.js/lib/languages/sql"
import swift from "highlight.js/lib/languages/swift"
import typescript from "highlight.js/lib/languages/typescript"
import xml from "highlight.js/lib/languages/xml"
import yaml from "highlight.js/lib/languages/yaml"
import { createLowlight } from "lowlight"
import { recent } from "./recent"

const lowlight = createLowlight({
  bash,
  css,
  diff,
  go,
  java,
  javascript,
  json,
  kotlin,
  markdown,
  python,
  rust,
  sql,
  swift,
  typescript,
  xml,
  yaml,
})
lowlight.registerAlias({
  typescript: ["ts", "tsx", "mts", "cts"],
  javascript: ["js", "jsx", "mjs", "cjs"],
  bash: ["sh", "zsh", "shell"],
  python: ["py"],
  rust: ["rs"],
  yaml: ["yml"],
  xml: ["html", "svg", "vue"],
  markdown: ["md"],
  kotlin: ["kt", "kts"],
})

export type Tint = "code" | "keyword" | "literal" | "muted" | "positive" | "danger"
export type Span = { text: string; tint: Tint }

const LIMIT = 20000

const TINTS: [RegExp, Tint][] = [
  [/addition/, "positive"],
  [/deletion/, "danger"],
  [/comment|quote|meta/, "muted"],
  [/keyword|built_in|type|title|name|selector|section|tag/, "keyword"],
  [/string|number|literal|symbol|bullet|attribute|regexp|attr/, "literal"],
]

type Tree = { type: string; value?: string; children?: Tree[]; properties?: { className?: unknown } }

function walk(node: Tree, tint: Tint, out: Span[]) {
  if (node.type === "text") {
    if (node.value) out.push({ text: node.value, tint })
    return
  }
  const names = Array.isArray(node.properties?.className) ? node.properties.className.join(" ") : ""
  const next = (names && TINTS.find(([pattern]) => pattern.test(names))?.[1]) || tint
  node.children?.forEach(child => walk(child, next, out))
}

export const canHighlight = (language: string) => !!language && lowlight.registered(language)

export function highlight(text: string, language: string): Span[] {
  if (text.length > LIMIT || !canHighlight(language)) return [{ text, tint: "code" }]
  return painted(`${language}\n${text}`)
}

const painted = recent(80, (key): Span[] => {
  const end = key.indexOf("\n")
  const language = key.slice(0, end)
  const text = key.slice(end + 1)
  try {
    const out: Span[] = []
    walk(lowlight.highlight(language, text) as Tree, "code", out)
    return out
  } catch {
    return [{ text, tint: "code" }]
  }
})

const NAMES: Record<string, string> = {
  ts: "TypeScript",
  tsx: "TypeScript",
  typescript: "TypeScript",
  js: "JavaScript",
  jsx: "JavaScript",
  javascript: "JavaScript",
  py: "Python",
  python: "Python",
  rs: "Rust",
  rust: "Rust",
  go: "Go",
  sh: "Shell",
  bash: "Shell",
  zsh: "Shell",
  shell: "Shell",
  json: "JSON",
  yaml: "YAML",
  yml: "YAML",
  css: "CSS",
  html: "HTML",
  xml: "XML",
  md: "Markdown",
  markdown: "Markdown",
  sql: "SQL",
  kt: "Kotlin",
  kotlin: "Kotlin",
  java: "Java",
  swift: "Swift",
  diff: "Diff",
  mermaid: "Diagram",
  toml: "TOML",
  txt: "Text",
}

export const languageName = (language: string) => NAMES[language] ?? (language || "Text")
export const languageOf = (path: string) => path.split(".").pop()?.toLowerCase() ?? ""
