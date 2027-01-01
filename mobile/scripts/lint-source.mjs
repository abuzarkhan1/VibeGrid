import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const problems = []

const walk = folder =>
  readdirSync(join(root, folder), { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? walk(`${folder}/${entry.name}`) : [`${folder}/${entry.name}`],
  )
const files = ["src", "specs", "__tests__", "tools", "scripts"]
  .flatMap(walk)
  .filter(name => /\.(ts|tsx|mts|mjs|js)$/.test(name) && !name.startsWith("src/api/generated/"))

const DIRECTIVE = /^\/[/*]\s*(@ts-expect-error|eslint-disable|@jest-environment)/
const report = (name, source, at, message) =>
  problems.push(`${name}:${source.getLineAndCharacterOfPosition(at).line + 1} ${message}`)

for (const name of files) {
  const text = readFileSync(join(root, name), "utf8")
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true)
  const seen = new Set()
  const comments = at => {
    for (const range of [
      ...(ts.getLeadingCommentRanges(text, at) ?? []),
      ...(ts.getTrailingCommentRanges(text, at) ?? []),
    ]) {
      if (seen.has(range.pos)) continue
      seen.add(range.pos)
      if (!DIRECTIVE.test(text.slice(range.pos, range.end))) report(name, source, range.pos, "has a comment")
    }
  }
  const shipped = name.startsWith("src/") && !name.startsWith("src/dev/")
  const visit = node => {
    if (node.kind !== ts.SyntaxKind.JsxText && !ts.isToken(node.parent ?? node)) comments(node.getFullStart())
    if (node.kind === ts.SyntaxKind.EndOfFileToken) comments(node.getFullStart())
    if (node.kind === ts.SyntaxKind.AnyKeyword && shipped) report(name, source, node.getStart(), "uses any")
    if (shipped && (ts.isStringLiteralLike(node) || ts.isJsxText(node)) && node.text.includes("\u2014"))
      report(name, source, node.getStart(), "has an em dash in its text")
    if (ts.isImportDeclaration(node)) {
      const from = node.moduleSpecifier.text
      const target = from.startsWith(".") ? relative(root, resolve(root, dirname(name), from)) : from
      if (target.startsWith(".."))
        report(name, source, node.getStart(), `imports ${from} from outside the app`)
      if (shipped && /^src\/dev(\/|$)/.test(target) && !node.importClause?.isTypeOnly)
        report(name, source, node.getStart(), "imports demo code")
      if (name.startsWith("src/api/") && /^src\/(screens|ui|features|navigation)\//.test(target))
        report(name, source, node.getStart(), "imports the interface into the API layer")
      if (name.startsWith("src/ui/") && /^src\/(screens|features|navigation|api)\//.test(target))
        if (!node.importClause?.isTypeOnly)
          report(name, source, node.getStart(), "imports the app into the design system")
      if (shipped && !/^src\/native\//.test(name) && /^specs\//.test(target))
        report(name, source, node.getStart(), "imports a native module outside src/native")
    }
    if (
      ts.isCallExpression(node) &&
      shipped &&
      name !== "src/api/http.ts" &&
      /^(fetch|XMLHttpRequest|WebSocket|eval)$/.test(node.expression.getText())
    )
      report(name, source, node.getStart(), `calls ${node.expression.getText()} directly`)
    ts.forEachChild(node, visit)
  }
  visit(source)
}

if (problems.length) {
  console.error(problems.join("\n"))
  process.exit(1)
}
console.log(`${files.length} files follow the source rules`)
