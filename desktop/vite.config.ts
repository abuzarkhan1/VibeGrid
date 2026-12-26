import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// EXTERNAL(Rollup): Rollup still emits chunks for parsed dynamic import() expressions even
// after build-time constant folding eliminates the branch.
function dropUnreachableChunks(): Plugin {
  return {
    name: "vibegrid-drop-unreachable-chunks",
    apply: "build",
    generateBundle(_options, bundle) {
      const reachable = new Set<string>();
      const pending: string[] = [];
      const mark = (fileName: string | undefined) => {
        if (!fileName) return;
        const normalized = fileName.replace(/^\/+/, "").replace(/^\.\//, "");
        // EXTERNAL(Rollup): Rollup reports chunk dependency filenames relative to the chunk's
        // directory rather than using the full bundle object keys (such as assets/...).
        let key = bundle[normalized] ? normalized : undefined;
        if (!key) {
          const suffix = `/${normalized}`;
          key = Object.keys(bundle).find(
            (candidate) =>
              candidate.endsWith(suffix) || candidate === normalized,
          );
        }
        if (!key || reachable.has(key)) return;
        reachable.add(key);
        pending.push(key);
      };
      const followFileNames = (text: string) => {
        for (const [fileName, output] of Object.entries(bundle)) {
          if (output.type !== "chunk" || reachable.has(fileName)) continue;
          const baseName = fileName.slice(fileName.lastIndexOf("/") + 1);
          if (text.includes(fileName) || text.includes(baseName)) {
            mark(fileName);
          }
        }
      };
      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type === "chunk" && output.isEntry) mark(fileName);
        if (output.type !== "asset" || !fileName.endsWith(".html")) continue;
        mark(fileName);
        const html = typeof output.source === "string" ? output.source : "";
        for (const match of html.matchAll(
          /(?:src|href)="\/?([^"]+\.(?:js|css))"/g,
        )) {
          mark(match[1]);
        }
      }
      while (pending.length > 0) {
        const fileName = pending.shift()!;
        const output = bundle[fileName];
        if (!output) continue;
        if (output.type === "chunk") {
          // EXTERNAL(Rollup): Rollup's OutputChunk.dynamicImports retains edges for import()
          // calls folded out of the emitted code.
          for (const dependency of output.imports) {
            mark(dependency);
          }
          for (const css of output.viteMetadata?.importedCss ?? []) {
            mark(css);
          }
          for (const asset of output.viteMetadata?.importedAssets ?? []) {
            mark(asset);
          }
          followFileNames(output.code);
        } else if (typeof output.source === "string") {
          followFileNames(output.source);
        }
      }
      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type !== "chunk" || output.isEntry) continue;
        if (!reachable.has(fileName)) delete bundle[fileName];
      }
    },
  };
}

export default defineConfig(async ({ mode, command }) => {
  const stable = mode === "stable";
  const includeCanvas =
    command !== "build" ||
    // @ts-expect-error process is a nodejs global
    process.env.VIBEGRID_INCLUDE_CANVAS !== "0";

  return {
    define: {
      __VIBEGRID_CANVAS__: JSON.stringify(includeCanvas),
    },
    plugins: [react(), tailwindcss(), dropUnreachableChunks()],
    worker: { format: "es" },
    resolve: {
      alias: [
        ...(mode.startsWith("benchmark")
          ? [
              {
                find: /^@tauri-apps\/api\/core$/,
                replacement: new URL(
                  "./tests/browser/tauriFixture.ts",
                  import.meta.url,
                ).pathname,
              },
            ]
          : []),
        ...(mode === "benchmark-profile"
          ? [{ find: "react-dom/client", replacement: "react-dom/profiling" }]
          : []),
      ],
    },
    clearScreen: false,
    build: {
      rollupOptions: {
        input: {
          main: "index.html",
          quickComposer: "quick-composer.html",
          vibeChat: "vibe-chat.html",
          dynamicIsland: "dynamic-island.html",
          agentDock: "agent-dock.html",
          screenAsk: "screen-ask.html",
          ...(includeCanvas
            ? { canvasRenderWorker: "canvas-render-worker.html" }
            : {}),
          ...(mode.startsWith("benchmark")
            ? { workspaceBenchmark: "tests/browser/workspace-performance.html" }
            : {}),
        },
      },
    },
    server: {
      port: 1420,
      strictPort: true,
      host: host || false,
      hmr: stable
        ? false
        : host
          ? {
              protocol: "ws",
              host,
              port: 1421,
            }
          : undefined,
      watch: {
        ignored: stable ? ["**/*"] : ["**/src-tauri/**"],
      },
    },
  };
});
