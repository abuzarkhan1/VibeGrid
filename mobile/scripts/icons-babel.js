const { readFileSync } = require("node:fs")
const { join } = require("node:path")

const LIBRARY = "lucide-react-native"
const index = readFileSync(
  join(__dirname, "..", "node_modules", LIBRARY, "dist", "esm", `${LIBRARY}.mjs`),
  "utf8",
)
const files = new Map()
for (const [, names, file] of index.matchAll(/export \{([^}]*)\} from '\.\/icons\/([^']+)\.mjs'/g)) {
  for (const [, name] of names.matchAll(/default as (\w+)/g)) files.set(name, file)
}

module.exports = ({ types: t }) => ({
  name: "single-icons",
  visitor: {
    ImportDeclaration(path) {
      const { node } = path
      if (node.source.value !== LIBRARY || node.importKind === "type") return
      const kept = []
      const single = []
      for (const item of node.specifiers) {
        if (item.importKind === "type") continue
        const file = t.isImportSpecifier(item) ? files.get(item.imported.name) : undefined
        if (file)
          single.push(
            t.importDeclaration(
              [t.importDefaultSpecifier(item.local)],
              t.stringLiteral(`${LIBRARY}/icons/${file}`),
            ),
          )
        else kept.push(item)
      }
      if (!single.length) return
      if (kept.length) single.push(t.importDeclaration(kept, t.stringLiteral(LIBRARY)))
      path.replaceWithMultiple(single)
    },
  },
})
