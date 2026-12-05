import { useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { FileTree } from "../../src/features/files/ui/FileTree";
import { ProjectSearch } from "../../src/features/projects/ui/ProjectSearch";
import { ProjectFoldersDialog } from "../../src/features/projects/ui/ProjectFoldersDialog";
import {
  projectFoldersSnapshot,
  subscribeProjectFolders,
} from "../../src/features/projects/model/projectFolders";
import { useGitFileStatuses } from "../../src/features/source-control/hooks/useGitFileStatuses";
import "../../src/styles/index.css";

// Exercise the real multi-folder surfaces together: the folder manager, the
// explorer's sibling roots, and project search, all driven by the folder store
// with the native bridge isolated.
const PRIMARY = "/fixture/main";
const API = "/fixture/api";
const opened: string[] = [];

const directories: Record<string, unknown[]> = {
  [PRIMARY]: [
    { name: "main.ts", path: `${PRIMARY}/main.ts`, isDir: false, ignored: false },
  ],
  [API]: [{ name: "api.ts", path: `${API}/api.ts`, isDir: false, ignored: false }],
};

const indexFor = (cwd: string) => {
  const file = cwd === PRIMARY ? "main.ts" : cwd === API ? "api.ts" : null;
  if (!file) throw new Error("not a git repository");
  return {
    branch: "main",
    head: "fixture",
    files: [
      {
        path: `${cwd}/${file}`,
        relative: file,
        name: file,
        status: "modified",
        additions: 1,
        deletions: 0,
        staged: false,
        unstaged: true,
      },
    ],
    additions: 1,
    deletions: 0,
    ahead: 0,
    behind: 0,
    aheadOfDefault: 0,
    headPushed: true,
    remote: null,
    upstream: null,
    defaultBranch: "main",
  };
};

const invoke = async (command: string, args: Record<string, unknown> = {}) => {
  if (command === "list_dir") return directories[String(args.path)] ?? [];
  if (command === "git_diff_index") return indexFor(String(args.cwd));
  if (command === "search_project") {
    const options = args.options as { cwd: string };
    const cwd = options.cwd;
    const file = cwd === PRIMARY ? "main.ts" : cwd === API ? "api.ts" : null;
    if (!file) return { matches: [], truncated: false };
    return {
      matches: [
        {
          path: `${cwd}/${file}`,
          relative: file,
          line: 1,
          column: 1,
          preview: `needle in ${file}`,
        },
      ],
      truncated: false,
    };
  }
  if (command === "cancel_project_search") return;
  if (command === "list_external_editors") return [];
  if (command === "plugin:event|unlisten") return;
  if (command.startsWith("plugin:event|")) return 0;
  throw new Error(`Unavailable fixture service: ${command}`);
};

Object.assign(window, {
  projectFoldersOpened: opened,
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

const recordOpen = (path: string) => {
  opened.push(path);
};

function Harness() {
  const folders = useSyncExternalStore(
    subscribeProjectFolders,
    () => projectFoldersSnapshot(PRIMARY),
    () => projectFoldersSnapshot(PRIMARY),
  );
  const gitStatuses = useGitFileStatuses(PRIMARY, true);
  const [managing, setManaging] = useState(false);
  return (
    <div className="flex h-full flex-col">
      <button
        type="button"
        onClick={() => setManaging(true)}
        className="m-2 rounded-md border border-content/15 px-3 py-1.5 text-[12px] text-content"
      >
        Manage folders
      </button>
      <div className="h-[260px] shrink-0 border-b border-stroke">
        <ProjectSearch cwd={PRIMARY} onOpenFile={recordOpen} onClose={() => {}} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <FileTree
          cwd={PRIMARY}
          additionalFolders={folders}
          gitStatuses={gitStatuses}
          onOpenFile={recordOpen}
        />
      </div>
      {managing ? (
        <ProjectFoldersDialog
          cwd={PRIMARY}
          name="main"
          onClose={() => setManaging(false)}
        />
      ) : null}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Harness />);