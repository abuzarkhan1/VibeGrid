import { createRoot } from "react-dom/client";
import { FileTree } from "../../src/features/files/ui/FileTree";
import "../../src/styles/index.css";

// Exercise the real explorer menu: file discovery, the shared editor
// catalogue, and the launch command, with the native bridge isolated.
const cwd = "/fixture/project";
const entries = [
  { name: "src", path: `${cwd}/src`, isDir: true },
  { name: "index.ts", path: `${cwd}/index.ts`, isDir: false },
  { name: "readme.md", path: `${cwd}/readme.md`, isDir: false },
];
const opened: { editorId: string; target: string }[] = [];

const invoke = async (command: string, args: Record<string, unknown> = {}) => {
  if (command === "list_dir") return args.path === cwd ? entries : [];
  if (command === "list_external_editors")
    return [
      { id: "vscode", name: "VS Code" },
      { id: "zed", name: "Zed" },
      { id: "terminal", name: "Terminal" },
    ];
  if (command === "open_in_external_editor") {
    opened.push({
      editorId: String(args.editorId),
      target: String(args.target),
    });
    return;
  }
  if (command === "plugin:event|unlisten") return;
  if (command.startsWith("plugin:event|")) return 0;
  throw new Error(`Unavailable fixture service: ${command}`);
};

Object.assign(window, {
  explorerOpened: opened,
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
  __TAURI_INTERNALS__: {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main" },
    },
    transformCallback: () => 0,
    invoke,
  },
});

window.addEventListener("error", (event) => {
  const log = document.createElement("pre");
  log.style.cssText =
    "position:fixed;inset:0;z-index:99999;background:#222;color:#fff;padding:16px;overflow:auto";
  log.textContent = event.error?.stack ?? event.message;
  document.body.append(log);
});

createRoot(document.getElementById("root")!).render(
  <FileTree cwd={cwd} onOpenFile={() => {}} onOpenTerminal={() => {}} />,
);
