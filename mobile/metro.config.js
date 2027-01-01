const path = require("node:path")
const { getDefaultConfig, mergeConfig } = require("@react-native/metro-config")

const DEV = path.join(__dirname, "src", "dev")
const NONE = path.join(DEV, "none.ts")
const HIGHLIGHTER = path.join(__dirname, "node_modules", "lowlight", "lib", "index.js")
const flag = process.argv.findIndex(part => part === "--bundle-output")
const output = flag < 0 ? "" : process.argv[flag + 1] ?? ""
const bundling = process.argv.some(part => part === "bundle" || part === "hermes-bundle" || part === "build")
const withDemo =
  process.env.VIBEGRID_FIXTURE === "1" ||
  !bundling ||
  /fixture/i.test(path.relative(__dirname, path.resolve(output)))

const config = {
  projectRoot: __dirname,
  resolver: {
    blockList: [
      /[\\/]android[\\/]app[\\/]build[\\/].*/,
      /[\\/]build[\\/]web[\\/].*/,
      /[\\/]tools[\\/]web[\\/].*/,
    ],
    resolveRequest: (context, name, platform) => {
      if (name === "lowlight") return { type: "sourceFile", filePath: HIGHLIGHTER }
      const found = context.resolveRequest(context, name, platform)
      return !withDemo && found.type === "sourceFile" && found.filePath.startsWith(DEV + path.sep)
        ? { type: "sourceFile", filePath: NONE }
        : found
    },
  },
}

module.exports = mergeConfig(getDefaultConfig(__dirname), config)
