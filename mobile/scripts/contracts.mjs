import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import Ajv2020 from "ajv/dist/2020.js"
import standaloneCode from "ajv/dist/standalone/index.js"

const here = dirname(fileURLToPath(import.meta.url))
const source = resolve(here, "../../contracts/mobile/v1")
const target = resolve(here, "../src/api/generated")
const check = process.argv.includes("--check")

const files = readdirSync(source)
  .filter(name => name.endsWith(".schema.json"))
  .sort()
const schemas = files.map(name => JSON.parse(readFileSync(join(source, name), "utf8")))

const ajv = new Ajv2020.default({
  strict: false,
  allErrors: false,
  messages: false,
  discriminator: true,
  inlineRefs: false,
  code: { source: true, esm: false, lines: false, optimize: 2 },
})
schemas.forEach(schema => ajv.addSchema(schema))

const names = new Map()
const claim = (name, ref) => {
  if (names.has(name)) throw new Error(`Two schemas are named ${name}`)
  names.set(name, ref)
}

function type(node, indent = "") {
  if (node.$ref) return node.$ref.split("/").pop()
  if ("const" in node) return JSON.stringify(node.const)
  if (node.enum) return node.enum.map(value => JSON.stringify(value)).join(" | ")
  if (node.oneOf) return node.oneOf.map(part => type(part, indent)).join(" | ")
  if (Array.isArray(node.type)) {
    return node.type.map(kind => type({ ...node, type: kind }, indent)).join(" | ")
  }
  switch (node.type) {
    case "string":
      return "string"
    case "integer":
    case "number":
      return "number"
    case "boolean":
      return "boolean"
    case "null":
      return "null"
    case "array": {
      const item = type(node.items ?? {}, indent)
      return /[|{ ]/.test(item) ? `Array<${item}>` : `${item}[]`
    }
    case "object": {
      if (!node.properties) {
        return node.additionalProperties && typeof node.additionalProperties === "object"
          ? `Record<string, ${type(node.additionalProperties, indent)}>`
          : "Record<string, unknown>"
      }
      const deeper = `${indent}  `
      const lines = Object.entries(node.properties).map(([key, value]) => {
        const optional = node.required?.includes(key) ? "" : "?"
        return `${deeper}${key}${optional}: ${type(value, deeper)}`
      })
      return `{\n${lines.join("\n")}\n${indent}}`
    }
    default:
      return "unknown"
  }
}

const types = []
for (const schema of schemas) {
  if (schema.type === "object" && !schema.oneOf) {
    claim(schema.title, schema.$id)
    types.push(`export type ${schema.title} = ${type(schema)}`)
  }
  for (const [name, node] of Object.entries(schema.$defs ?? {})) {
    claim(name, `${schema.$id}#/$defs/${name}`)
    types.push(`export type ${name} = ${type(node)}`)
  }
}

const action = schemas.find(schema => schema.title === "Action")
const operations = action.$defs.Operation.oneOf.map(part => part.properties.kind.const)
const capabilities = schemas.find(schema => schema.title === "Bootstrap").$defs.Capability.enum

const list = [...names.keys()].sort()
const contract = [
  ...types,
  `export const OPERATIONS = ${JSON.stringify(operations, null, 2)} as const`,
  `export type OperationKind = (typeof OPERATIONS)[number]`,
  `export const CAPABILITIES = ${JSON.stringify(capabilities, null, 2)} as const`,
  `export type Contracts = {\n${list.map(name => `  ${name}: ${name}`).join("\n")}\n}`,
].join("\n\n")

const refs = Object.fromEntries(list.map(name => [name, names.get(name)]))
const validators = standaloneCode.default(ajv, refs)

const fixtures = ["valid", "invalid"].flatMap(kind =>
  readdirSync(join(source, "fixtures", kind))
    .sort()
    .map(file => ({ kind, file, ...JSON.parse(readFileSync(join(source, "fixtures", kind, file), "utf8")) })),
)
const titled = Object.fromEntries(
  schemas
    .filter(schema => schema.type === "object")
    .map(schema => [schema.$id.split("/").pop().replace(".schema.json", ""), schema.title]),
)
const named = schema => (schema.includes("#") ? schema.split("/").pop() : titled[schema])
const index = fixtures.map(({ kind, file, schema, value }) => {
  const name = named(schema)
  if (!names.has(name)) throw new Error(`${file} names an unknown schema ${schema}`)
  return { file: `${kind}/${file}`, valid: kind === "valid", schema: name, value }
})

const outputs = {
  "contract.ts": `${contract}\n`,
  "validators.js": `${validators}\n`,
  "validators.d.ts": `${list.map(name => `export function ${name}(value: unknown): boolean`).join("\n")}\n`,
  "fixtures.json": `${JSON.stringify(index, null, 2)}\n`,
}

mkdirSync(target, { recursive: true })
let drift = 0
for (const [name, text] of Object.entries(outputs)) {
  const path = join(target, name)
  if (check) {
    let current = ""
    try {
      current = readFileSync(path, "utf8")
    } catch {
      current = ""
    }
    if (current !== text) {
      drift += 1
      process.stderr.write(`${name} does not match the schemas. Run npm run contracts.\n`)
    }
  } else {
    writeFileSync(path, text)
  }
}
process.stdout.write(`${list.length} contracts, ${index.length} fixtures, ${operations.length} operations\n`)
if (drift) process.exit(1)
