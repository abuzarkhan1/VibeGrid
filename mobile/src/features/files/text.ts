const trim = (value: number) =>
  value >= 10 ? String(Math.round(value)) : String(Math.round(value * 10) / 10)

export const bytes = (size: number) =>
  size < 1024 ? `${size} B` : size < 1048576 ? `${trim(size / 1024)} KB` : `${trim(size / 1048576)} MB`

const LANGUAGES: Record<string, string> = {
  bash: "bash",
  cjs: "javascript",
  css: "css",
  diff: "diff",
  go: "go",
  htm: "xml",
  html: "xml",
  java: "java",
  js: "javascript",
  json: "json",
  jsx: "javascript",
  kt: "kotlin",
  kts: "kotlin",
  md: "markdown",
  mjs: "javascript",
  mts: "typescript",
  patch: "diff",
  py: "python",
  rs: "rust",
  sh: "bash",
  sql: "sql",
  svg: "xml",
  swift: "swift",
  ts: "typescript",
  tsx: "typescript",
  vue: "xml",
  xml: "xml",
  yaml: "yaml",
  yml: "yaml",
  zsh: "bash",
}

export const languageOf = (path: string) => LANGUAGES[path.split(".").pop()?.toLowerCase() ?? ""] ?? ""

export function matches(lines: string[], text: string) {
  const wanted = text.toLowerCase()
  if (!wanted) return []
  return lines.flatMap((line, at) => (line.toLowerCase().includes(wanted) ? [at] : []))
}

export const withEol = (text: string, eol: "lf" | "crlf") => {
  const plain = text.replace(/\r\n/g, "\n")
  return eol === "crlf" ? plain.replace(/\n/g, "\r\n") : plain
}

export const forEditing = (text: string) => text.replace(/\r\n/g, "\n")
