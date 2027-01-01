import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const output = join(root, "src/app/notices.json")
const read = path => JSON.parse(readFileSync(path, "utf8"))
const EXCLUDED =
  /^(@babel\/(?!runtime$)|@react-native\/(?!assets-registry|normalize-colors|virtualized-lists|js-polyfills)|@react-native-community\/cli|babel-|metro|jest|@jest|@types\/|typescript$|hermes-|eslint)/

function locate(name, from) {
  for (let at = from; at.startsWith(root); at = dirname(at)) {
    const path = join(at, "node_modules", name)
    if (existsSync(join(path, "package.json"))) return path
  }
  return null
}

const found = new Map()
function visit(name, from) {
  if (EXCLUDED.test(name)) return
  const path = locate(name, from)
  if (!path) return
  const pack = read(join(path, "package.json"))
  const id = `${pack.name}@${pack.version}`
  if (found.has(id)) return
  const file = readdirSync(path).find(entry => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(entry))
  const license = typeof pack.license === "string" ? pack.license : pack.license?.type ?? "See text"
  found.set(id, {
    name: pack.name,
    version: pack.version,
    license,
    text: file ? readFileSync(join(path, file), "utf8").trim() : `Published under the ${license} licence.`,
  })
  for (const child of Object.keys(pack.dependencies ?? {})) visit(child, path)
}

for (const name of Object.keys(read(join(root, "package.json")).dependencies)) visit(name, root)
for (const [name, file] of [
  ["DM Sans", "DMSans-LICENSE.txt"],
  ["JetBrains Mono", "JetBrainsMono-LICENSE.txt"],
]) {
  const text = readFileSync(join(root, "assets/fonts", file), "utf8").trim()
  found.set(name, { name, version: "", license: "OFL-1.1", text })
}
for (const { file, ...entry } of read(join(root, "scripts/android-notices.json"))) {
  found.set(entry.name, { ...entry, text: readFileSync(join(root, "assets/licenses", file), "utf8").trim() })
}

const texts = []
const packages = [...found.values()]
  .sort((one, two) => one.name.localeCompare(two.name, "en") || one.version.localeCompare(two.version, "en"))
  .map(({ text, ...rest }) => {
    let at = texts.indexOf(text)
    if (at < 0) at = texts.push(text) - 1
    return { ...rest, text: at }
  })
const next = `${JSON.stringify({ packages, texts })}\n`

if (process.argv.includes("--check")) {
  if (!existsSync(output) || readFileSync(output, "utf8") !== next) {
    console.error("src/app/notices.json is out of date. Run npm run licenses.")
    process.exit(1)
  }
} else writeFileSync(output, next)
console.log(`${packages.length} notices, ${texts.length} licence texts`)
