import { createRoot } from "react-dom/client";
import {
  newSession,
  type Block,
} from "../../src/features/sessions/model/session";
import { SessionStateStore } from "../../src/features/sessions/model/sessionStateStore";
import { newTab } from "../../src/features/workspace/model/layout";
import { piAdapter } from "../../src/integrations/harness/providers/pi/piAdapter";
import { codexAdapter } from "../../src/integrations/harness/providers/codex/codexAdapter";
import type { ForkFromTurnInput } from "../../src/integrations/harness/core/types";
import "../../src/styles/index.css";

// The real workspace, reducer and fork handler run; only native IPC and the
// provider fork RPC are fake, so no agent process is ever launched.
const projectRoot = "/fixture/project";
const commands = new Set<string>();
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
  forkFixtureCommands: commands,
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

let store: SessionStateStore | undefined;
const update = SessionStateStore.prototype.update;
SessionStateStore.prototype.update = function (...args) {
  store = this;
  return update.apply(this, args);
};

const sourceBlocks: Block[] = [
  { id: "u1", role: "user", text: "Build the app" },
  { id: "a1", role: "assistant", text: "Built it." },
  { id: "u2", role: "user", text: "Add tests" },
  { id: "a2", role: "assistant", text: "Added tests." },
  { id: "u3", role: "user", text: "Ship it" },
  { id: "a3", role: "assistant", text: "Shipped." },
];
const piSession = {
  ...newSession("pi", projectRoot),
  id: "fork-source",
  title: "Fork source",
  providerSessionId: "pi_original",
  blocks: sourceBlocks,
};
const claudeSession = {
  ...newSession("claude", projectRoot),
  id: "fork-claude",
  title: "Claude source",
  providerSessionId: "claude_original",
  blocks: sourceBlocks.map((block) => ({ ...block, id: `c-${block.id}` })),
};
const codexSession = {
  ...newSession("codex", projectRoot),
  id: "fork-codex",
  title: "Codex source",
  providerSessionId: "codex_original",
  blocks: sourceBlocks.map((block) => ({
    ...block,
    id: `x-${block.id}`,
    ...(block.role === "user"
      ? { providerTurnId: `turn-${block.id}` }
      : {}),
  })),
};
const sessions = [piSession, claudeSession, codexSession];
const tabs = sessions.map((session) => newTab(session.id));

localStorage.setItem("vibegrid.pacedReveal", "0");
localStorage.setItem("vibegrid.diffViewer", "unified");
const { initTypography } = await import(
  "../../src/features/settings/model/typography"
);
initTypography();
const { default: App } = await import("../../src/app/App");

// App registers the builtin adapters at import time. Replace only the fork
// primitive so the handler runs end to end without spawning a provider.
let forkInput: ForkFromTurnInput | undefined;
piAdapter.forkFromTurn = async (input) => {
  forkInput = input;
  return { providerSessionId: "pi_forked_fixture" };
};
codexAdapter.forkFromTurn = async (input) => {
  forkInput = input;
  return { providerSessionId: "codex_forked_fixture" };
};
Object.assign(window, {
  forkFixtureInput: () =>
    forkInput
      ? {
          harness: forkInput.harness,
          sessionId: forkInput.sessionId,
          providerTurnId: forkInput.providerTurnId,
          turnText: forkInput.turnText,
        }
      : undefined,
  forkFixtureSessions: () =>
    (store?.snapshot() ?? []).map((session) => ({
      id: session.id,
      title: session.title,
      harness: session.harness,
      providerSessionId: session.providerSessionId,
      blocks: session.blocks.map((block) => ({
        id: block.id,
        role: block.role,
        text: block.text,
        handoff: block.handoff,
      })),
    })),
});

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
