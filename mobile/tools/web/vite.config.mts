import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { transformAsync } from "@babel/core"
import { defineConfig, type Plugin } from "vite"

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, "../..")

const requires = (): Plugin => ({
  name: "static-requires",
  enforce: "pre",
  transform(code, id) {
    if (!id.startsWith(`${root}/src/`) || !/\brequire\("/.test(code)) return null
    const imports: string[] = []
    const next = code.replace(/\brequire\("([^"]+)"\)/g, (_, path: string) => {
      const name = `__required${imports.length}`
      imports.push(
        path.endsWith(".json") ? `import ${name} from "${path}"` : `import * as ${name} from "${path}"`,
      )
      return name
    })
    return { code: `${imports.join("\n")}\n${next}`, map: null }
  },
})

const native = (): Plugin => ({
  name: "native-source",
  enforce: "pre",
  async transform(code, id) {
    const [path = ""] = id.split("?")
    if (!/\.[jt]sx?$/.test(path)) return null
    const ours = path.startsWith(`${root}/src/`) || path.startsWith(here)
    const library =
      /node_modules\/(react-native-reanimated|react-native-worklets|react-native-gesture-handler|@shopify\/flash-list)\//.test(
        path,
      )
    if (!ours && !library) return null
    const result = await transformAsync(code, {
      filename: path,
      babelrc: false,
      configFile: false,
      sourceMaps: true,
      presets: [
        [
          resolve(root, "node_modules/@babel/preset-typescript"),
          { allExtensions: true, isTSX: path.endsWith("x") },
        ],
      ],
      plugins: [
        [resolve(root, "node_modules/@babel/plugin-transform-react-jsx"), { runtime: "automatic" }],
        resolve(root, "node_modules/react-native-worklets/plugin"),
      ],
    })
    return result?.code ? { code: result.code, map: result.map } : null
  },
})

const internals = (): Plugin => ({
  name: "native-internals",
  enforce: "pre",
  resolveId: id => (id.startsWith("react-native/") ? "\0native-internals" : null),
  load: id => (id === "\0native-internals" ? "export default {}" : null),
})

export default defineConfig({
  root: here,
  publicDir: resolve(root, "assets"),
  plugins: [internals(), requires(), native()],
  resolve: {
    extensions: [".web.tsx", ".web.ts", ".web.js", ".tsx", ".ts", ".jsx", ".js", ".mjs", ".json"],
    alias: [
      { find: /^react-native$/, replacement: "react-native-web" },
      { find: /^\.\.\/native\/Scanner$/, replacement: resolve(here, "Scanner.tsx") },
    ],
  },
  define: {
    __DEV__: "true",
    "process.env.NODE_ENV": JSON.stringify("development"),
    "process.env.EXPO_OS": "undefined",
    global: "globalThis",
  },
  build: {
    outDir: resolve(root, "build/web"),
    emptyOutDir: true,
    minify: false,
    chunkSizeWarningLimit: 8000,
  },
  preview: {
    host: "127.0.0.1",
    port: 5199,
    strictPort: true,
    proxy: {
      "/gateway": {
        target: `http://127.0.0.1:${process.env.VIBEGRID_LIVE_PORT ?? "47811"}`,
        headers: { host: process.env.VIBEGRID_LIVE_HOST ?? "studio.tail1234.ts.net:8443" },
        rewrite: path => path.replace(/^\/gateway/, ""),
        configure: proxy => {
          proxy.on("proxyReq", request => {
            request.removeHeader("origin")
            request.removeHeader("cookie")
          })
        },
      },
    },
  },
})
