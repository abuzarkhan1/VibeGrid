import { createRoot } from "react-dom/client";
import {
  newSession,
  type Block,
} from "../../src/features/sessions/model/session";
import { newTab } from "../../src/features/workspace/model/layout";
import "../../src/styles/index.css";

// The real workspace, menu bar and import dialog run; only native IPC is fake,
// so the catalog and apply commands are served from fixtures and no provider
// process is ever launched.
const projectRoot = "/fixture/project";
const commands = new Set<string>();
let applyArgs: Record<string, unknown> | undefined;
const source = "export const value = 1;";
const filesFor = (cwd: string) => [
  {
    path: `${cwd}/sample.ts`,
    relative: "sample.ts",
    name: "sample.ts",
    status: "modified",
    additions: 1,
    deletions: 1,
    staged: false,
    unstaged: true,
  },
];

const catalogFor = (provider: string) => {
  if (provider === "codex")
    return [
      {
        provider: "codex",
        providerId: "codex-conv-1",
        title: "Codex task",
        cwd: projectRoot,
        createdAt: Date.now() - 86_400_000,
        updatedAt: Date.now() - 7_200_000,
        archived: false,
        alreadyImported: false,
      },
    ];
  return [
    {
      provider: "claude",
      providerId: "claude-conv-1",
      title: "Refactor the parser",
      cwd: projectRoot,
      createdAt: Date.now() - 86_400_000,
      updatedAt: Date.now() - 3_600_000,
      archived: false,
      alreadyImported: false,
    },
    {
      provider: "claude",
      providerId: "claude-conv-2",
      title: "Write release notes",
      cwd: projectRoot,
      createdAt: Date.now() - 172_800_000,
      updatedAt: Date.now() - 1_800_000,
      archived: false,
      alreadyImported: true,
    },
  ];
};

const fixtureInvoke = async (
  command: string,
  args: Record<string, unknown> = {},
) => {
  commands.add(command);
  if (command === "plugin:event|listen") return 0;
  if (command === "plugin:event|unlisten") return;
  if (command === "control_load") return null;
  if (command === "mobile_status") return { enabled: false };
  if (command === "reminder_list") return [];
  if (command === "reminder_take_open") return null;
  if (
    command === "reminder_configure" ||
    command === "reminder_register_window"
  )
    return;
  if (command === "session_checkpoint_status") return { files: [] };
  if (command === "plugin:window|set_title") return;
  if (command === "set_window_background_blur") return;
  if (command === "provider_import_catalog")
    return catalogFor(String(args.provider ?? "claude"));
  if (command === "provider_import_apply") {
    applyArgs = args;
    return {
      sessionId: "import-fixture",
      alreadyImported: false,
      attachmentsImported: 0,
      attachmentsSkipped: 0,
    };
  }
  const cwd = String(args.cwd ?? projectRoot);
  if (command === "list_project_files") return filesFor(cwd);
  if (command === "read_text_file") return source;
  if (command === "git_diff_stats")
    return { files: 1, additions: 1, deletions: 1 };
  if (command === "git_diff_index" || command === "git_diff_files")
    return {
      branch: "main",
      head: "fixture",
      files: filesFor(cwd),
      additions: 1,
      deletions: 1,
      ahead: 0,
      behind: 0,
      aheadOfDefault: 0,
      headPushed: true,
      remote: null,
      upstream: null,
      defaultBranch: "main",
    };
  if (command === "git_file_diff")
    return {
      ...filesFor(cwd)[0],
      original: source,
      current: source,
      binary: false,
      tooLarge: false,
    };
  if (command === "resource_usage")
    return { cpuPercent: 20, memoryPressure: 1 };
  if (command === "todos_list") return [];
  if (command === "list_skills") return [];
  if (command === "git_branch") return "main";
  if (
    command === "autosave_set_enabled" ||
    command === "keybindings_set_overrides"
  )
    return;
  if (command === "quick_composer_take") return null;
  if (command === "session_list_by_project") return [];
  if (command === "session_get") return null;
  if (command === "session_search") return { hits: [], truncated: false };
  if (command === "search_project") return { matches: [], truncated: false };
  if (command === "cancel_session_search" || command === "cancel_project_search")
    return;
  throw new Error(`Unavailable fixture service: ${command}`);
};
Object.assign(window, {
  importFixtureCommands: commands,
  importFixtureApplyArgs: () => applyArgs,
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
  __TAURI_INTERNALS__: {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main" },
    },
    transformCallback: () => 0,
    invoke: fixtureInvoke,
  },
});

const baseBlocks: Block[] = [
  { id: "b-u1", role: "user", text: "Base hello" },
  { id: "b-a1", role: "assistant", text: "Base answer." },
];
const importedBlocks: Block[] = [
  { id: "i-u1", role: "user", text: "Imported hello" },
  { id: "i-a1", role: "assistant", text: "Imported answer." },
];
const baseSession = {
  ...newSession("claude", projectRoot),
  id: "import-base",
  title: "Base chat",
  blocks: baseBlocks,
};
// The apply command resolves to this id; seeding it lets the real navigation
// path open the imported conversation without a separate host load.
const importedSession = {
  ...newSession("claude", projectRoot),
  id: "import-fixture",
  title: "Imported chat",
  providerSessionId: "claude-conv-1",
  blocks: importedBlocks,
};
const sessions = [baseSession, importedSession];
const tabs = sessions.map((session) => newTab(session.id));

localStorage.setItem("vibegrid.pacedReveal", "0");
localStorage.setItem("vibegrid.diffViewer", "unified");
const { initTypography } = await import(
  "../../src/features/settings/model/typography"
);
initTypography();
const { default: App } = await import("../../src/app/App");

createRoot(document.getElementById("root")!).render(
  <App
    resumed={{
      sessions,
      tabs,
      activeTabId: tabs[0].id,
      projectCwd: projectRoot,
    }}
  />,
);
