import { createRoot } from "react-dom/client";
import {
  configureChildBackend,
  type ChildBackend,
} from "../../src/integrations/harness/core/child";
import {
  emitHarnessAvailability,
  markHarnessAvailabilityProbed,
  setHarnessAvailability,
} from "../../src/integrations/harness/core/availabilityState";
import {
  HARNESSES,
  newSession,
  type HarnessId,
} from "../../src/features/sessions/model/session";
import { createManagedFleet } from "../../src/features/fleet/model/fleetGrid";
import { newTab } from "../../src/features/workspace/model/layout";
import { collectWorkspaceSnapshot } from "../../src/features/workspace/model/workspaceSnapshot";
import "../../src/styles/index.css";

const PROJECT = "/fixture/fleet-project";
const params = new URLSearchParams(location.search);
const holdTurns = params.has("hold");
const fixtureHarness: HarnessId =
  params.get("harness") === "codex" ? "codex" : "claude";
const commands: Array<{ command: string; args: Record<string, unknown> }> = [];
const listeners = new Map<string, Set<(event: { payload: unknown }) => void>>();
const children = new Map<
  string,
  {
    pid: number;
    harness: HarnessId;
    providerSessionId: string;
    threadId?: string;
    turnId?: string;
    prompt?: string;
  }
>();
const providerKills: Array<{ sessionId: string; provider: HarnessId }> = [];
let nextPid = 1000;
let holdProjectLocation = false;
const projectLocationResolvers: Array<() => void> = [];
let holdTurnAuthorization = false;
const turnAuthorizationResolvers: Array<() => void> = [];
let holdProjectFiles = false;
const projectFilesResolvers: Array<() => void> = [];
let holdSessionWrites = false;
const sessionWriteResolvers: Array<() => void> = [];
let holdSessionReads = false;
const sessionReadResolvers = new Map<string, Array<() => void>>();

function store<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "") as T;
  } catch {
    return fallback;
  }
}

function writeStore(key: string, value: unknown) {
  localStorage.setItem(key, JSON.stringify(value));
}

function records(): Record<string, Record<string, unknown>> {
  return store("vibegrid.fixtureRecords", {});
}

function history(): Record<string, unknown[]> {
  return store("vibegrid.fixtureSessions", {});
}

function deletedIds(): string[] {
  return store("vibegrid.fixtureDeletedSessions", []);
}

function relocations(): Record<string, string> {
  return store("vibegrid.fixtureRelocations", {});
}

function summary(record: Record<string, unknown>) {
  return {
    id: record.id,
    cwd: record.cwd,
    harness: record.harness,
    model: record.model,
    runtimeMode: record.runtimeMode,
    title: record.title,
    providerSessionId: record.providerSessionId ?? undefined,
    providerAccountId: record.providerAccountId ?? undefined,
    branch: record.branch ?? undefined,
    worktreeCwd: record.worktreeCwd ?? undefined,
    worktreeRemoved: record.worktreeRemoved === true,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    archived: record.archived === true,
    pinned: record.pinned === true,
    draft: false,
    turnState: record.turnState ?? undefined,
    turnStateAt: record.turnStateAt ?? undefined,
    additions: 0,
    deletions: 0,
  };
}

function emit(event: string, payload: unknown) {
  for (const listener of listeners.get(event) ?? []) listener({ payload });
}

function emitLines(sessionId: string, lines: unknown[]) {
  window.setTimeout(() => {
    if (!children.has(sessionId)) return;
    emit("harness-stdout", {
      sessionId,
      lines: lines.map((line) => JSON.stringify(line)),
    });
  }, 20);
}

function promptText(payload: Record<string, unknown>): string {
  const message = payload.message as { content?: unknown } | undefined;
  if (!Array.isArray(message?.content)) return "";
  return message.content
    .flatMap((item) => {
      const block = item as { type?: unknown; text?: unknown };
      return block.type === "text" && typeof block.text === "string"
        ? [block.text]
        : [];
    })
    .join("");
}

function codexPromptText(payload: Record<string, unknown>): string {
  const input = payload.params as { input?: unknown } | undefined;
  if (!Array.isArray(input?.input)) return "";
  return input.input
    .flatMap((item) => {
      const block = item as { type?: unknown; text?: unknown };
      return block.type === "text" && typeof block.text === "string"
        ? [block.text]
        : [];
    })
    .join("");
}

function completeTurn(sessionId: string) {
  const child = children.get(sessionId);
  if (!child?.prompt) return;
  const text = sessionId.startsWith("vibegrid-")
    ? "Managed pane"
    : `Managed reply: ${child.prompt}`;
  if (child.harness === "codex") {
    if (!child.threadId || !child.turnId) return;
    emitLines(sessionId, [
      {
        method: "item/completed",
        params: {
          threadId: child.threadId,
          turnId: child.turnId,
          item: {
            id: `message-${sessionId}`,
            type: "agentMessage",
            text,
          },
        },
      },
      {
        method: "turn/completed",
        params: {
          threadId: child.threadId,
          turn: { id: child.turnId, status: "completed" },
        },
      },
    ]);
    return;
  }
  emitLines(sessionId, [
    {
      type: "assistant",
      session_id: child.providerSessionId,
      message: {
        id: `message-${sessionId}`,
        content: [{ type: "text", text }],
      },
    },
    {
      type: "result",
      subtype: "success",
      session_id: child.providerSessionId,
      result: text,
      is_error: false,
    },
  ]);
}

async function fixtureInvoke(
  command: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  commands.push({ command, args });
  if (command === "plugin:event|listen") return 0;
  if (command === "plugin:event|unlisten") return;
  if (command === "take_window_transfer") return null;
  if (command === "control_load") return null;
  if (command === "control_turn_finished") return;
  if (command === "control_authorize_turn") {
    if (!holdTurnAuthorization) return;
    await new Promise<void>((resolve) =>
      turnAuthorizationResolvers.push(resolve),
    );
    return;
  }
  if (command === "mobile_status") return { enabled: false };
  if (command === "reminder_list") return [];
  if (command === "reminder_take_open") return null;
  if (
    command === "reminder_configure" ||
    command === "reminder_register_window" ||
    command === "plugin:window|set_title" ||
    command === "set_window_background_blur" ||
    command === "autosave_set_enabled" ||
    command === "keybindings_set_overrides"
  )
    return;
  if (command === "home_dir") return "/fixture/home";
  if (command === "session_checkpoint_status") return { files: [] };
  if (
    command === "session_checkpoint_ensure" ||
    command === "session_checkpoint_begin_turn" ||
    command === "session_checkpoint_finish_turn" ||
    command === "session_checkpoint_prepare" ||
    command === "session_checkpoint_capture"
  )
    return;
  if (command === "resolve_project_location") {
    const location = {
      path: String(args.path ?? PROJECT),
      identity: "fixture:project",
    };
    if (!holdProjectLocation) return location;
    return new Promise((resolve) => {
      projectLocationResolvers.push(() => resolve(location));
    });
  }
  if (command === "quick_composer_take") return null;
  if (command === "todos_list" || command === "list_skills") return [];
  if (command === "list_external_editors") return [];
  if (command === "list_dir")
    return args.path === PROJECT
      ? [
          {
            name: "README.md",
            path: `${PROJECT}/README.md`,
            isDir: false,
          },
        ]
      : [];
  if (command === "list_project_files") {
    const files = [
      {
        name: "README.md",
        path: `${PROJECT}/README.md`,
        relative: "README.md",
      },
    ];
    if (!holdProjectFiles) return files;
    return new Promise((resolve) => {
      projectFilesResolvers.push(() => resolve(files));
    });
  }
  if (command === "search_project") return { matches: [], truncated: false };
  if (
    command === "cancel_session_search" ||
    command === "cancel_project_search"
  )
    return;
  if (command === "git_branch") return "main";
  if (command === "git_diff_stats")
    return { files: 0, additions: 0, deletions: 0 };
  if (command === "git_diff_index" || command === "git_diff_files")
    return {
      branch: "main",
      head: "fixture",
      files: [],
      additions: 0,
      deletions: 0,
      ahead: 0,
      behind: 0,
      aheadOfDefault: 0,
      headPushed: true,
      remote: null,
      upstream: null,
      defaultBranch: "main",
    };
  if (command === "read_text_file") return "";
  if (command === "connector_list")
    return store("vibegrid.fixtureConnectors", []);
  if (command === "connector_presets") return [];
  if (command === "notes_list") return [];
  if (command === "automations_list" || command === "automation_runs_list")
    return [];
  if (command === "automation_runs_recover") return 0;
  if (command === "fetch_claude_usage") return { status: "error", body: "" };
  if (command === "fetch_opencode_go_usage")
    return { status: "error", body: "" };
  if (command === "resource_usage") return { cpuPercent: 0, memoryPressure: 0 };
  if (command === "resource_processes") return [];
  if (command === "session_is_deleted")
    return deletedIds().includes(String(args.sessionId ?? ""));
  if (command === "session_upsert") {
    const payload = args.session as Record<string, unknown>;
    const id = String(payload.id);
    if (deletedIds().includes(id)) return null;
    if (holdSessionWrites)
      await new Promise<void>((resolve) => sessionWriteResolvers.push(resolve));
    const previous = records()[id];
    const now = Date.now();
    const incomingCwd = String(payload.cwd);
    const record: Record<string, unknown> = {
      ...previous,
      ...payload,
      cwd: relocations()[incomingCwd] ?? incomingCwd,
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
      archived: payload.archived === true,
      pinned: payload.pinned === true,
    };
    const nextRecords = { ...records(), [id]: record };
    writeStore("vibegrid.fixtureRecords", nextRecords);
    const key = String(record.cwd).replace(/\/+$/, "");
    const withoutMovedRow = Object.fromEntries(
      Object.entries(history()).map(([cwd, rows]) => [
        cwd,
        rows.filter((row) => (row as { id: string }).id !== id),
      ]),
    );
    const nextHistory = {
      ...withoutMovedRow,
      [key]: [summary(record), ...(withoutMovedRow[key] ?? [])],
    };
    writeStore("vibegrid.fixtureSessions", nextHistory);
    return summary(record);
  }
  if (command === "session_get") {
    const id = String(args.sessionId ?? "");
    const record = deletedIds().includes(id) ? null : (records()[id] ?? null);
    if (!holdSessionReads) return record;
    await new Promise<void>((resolve) => {
      const resolvers = sessionReadResolvers.get(id) ?? [];
      resolvers.push(resolve);
      sessionReadResolvers.set(id, resolvers);
    });
    return record;
  }
  if (command === "session_list_by_project") {
    const key = String(args.cwd ?? "").replace(/\/+$/, "");
    return (history()[key] ?? []).filter(
      (row) => !deletedIds().includes((row as { id: string }).id),
    );
  }
  if (command === "session_list_linked") return [];
  if (command === "session_search") {
    const options = args.options as { query?: unknown } | undefined;
    const query = String(options?.query ?? "").toLowerCase();
    const hits = Object.entries(history()).flatMap(([cwd, rows]) =>
      (rows as Record<string, unknown>[])
        .filter((row) => String(row.title).toLowerCase().includes(query))
        .map((row) => ({
          kind: "conversation",
          sessionId: row.id,
          cwd,
          harness: row.harness,
          title: row.title,
          updatedAt: row.updatedAt,
          preview: "",
        })),
    );
    return { hits, truncated: false };
  }
  if (command === "session_delete") {
    const id = String(args.sessionId ?? "");
    const nextRecords = { ...records() };
    delete nextRecords[id];
    writeStore("vibegrid.fixtureRecords", nextRecords);
    writeStore(
      "vibegrid.fixtureSessions",
      Object.fromEntries(
        Object.entries(history()).map(([cwd, rows]) => [
          cwd,
          rows.filter((row) => (row as { id: string }).id !== id),
        ]),
      ),
    );
    if (args.recordTombstone !== false && !deletedIds().includes(id))
      writeStore("vibegrid.fixtureDeletedSessions", [...deletedIds(), id]);
    return;
  }
  if (command === "project_relocate") {
    const oldRoot = String(args.oldRoot ?? "");
    const newRoot = String(args.newRoot ?? "");
    const current = relocations();
    const nextRelocations = Object.fromEntries(
      Object.entries(current).map(([oldCwd, newCwd]) => [
        oldCwd,
        newCwd === oldRoot ? newRoot : newCwd,
      ]),
    );
    delete nextRelocations[newRoot];
    if (oldRoot !== newRoot) nextRelocations[oldRoot] = newRoot;
    writeStore("vibegrid.fixtureRelocations", nextRelocations);
    const nextRecords = Object.fromEntries(
      Object.entries(records()).map(([id, record]) => [
        id,
        record.cwd === oldRoot ? { ...record, cwd: newRoot } : record,
      ]),
    );
    writeStore("vibegrid.fixtureRecords", nextRecords);
    const nextHistory: Record<string, unknown[]> = {};
    for (const record of Object.values(nextRecords)) {
      const key = String(record.cwd).replace(/\/+$/, "");
      (nextHistory[key] ??= []).push(summary(record));
    }
    writeStore("vibegrid.fixtureSessions", nextHistory);
    return Object.values(nextRecords).filter((record) => record.cwd === newRoot)
      .length;
  }
  if (command === "session_set_archived" || command === "session_set_pinned") {
    const id = String(args.sessionId ?? "");
    const field = command === "session_set_archived" ? "archived" : "pinned";
    const record = records()[id];
    if (!record) return;
    const next = { ...record, [field]: args[field] === true };
    writeStore("vibegrid.fixtureRecords", { ...records(), [id]: next });
    return;
  }
  if (command === "session_list_in_flight")
    return store("vibegrid.fixtureInFlight", []);
  if (command === "session_set_in_flight") {
    writeStore("vibegrid.fixtureInFlight", args.sessions ?? []);
    return;
  }
  if (command === "workspace_get_snapshot")
    return store("vibegrid.fixtureWorkspace", null);
  if (command === "workspace_set_snapshot") {
    writeStore("vibegrid.fixtureWorkspace", args.snapshot);
    return;
  }
  if (command === "harness_resolve_antigravity")
    return { path: "/fixture/agent tools/agy", args: ["acp"] };
  if (
    command === "harness_resolve_claude" ||
    command === "harness_resolve_codex" ||
    command === "harness_resolve_configured"
  )
    return { path: `/fixture/${fixtureHarness}` };
  if (command === "harness_spawn") {
    const sessionId = String(args.sessionId);
    const pid = ++nextPid;
    const account = args.account as { provider?: unknown } | undefined;
    const harness: HarnessId =
      args.binaryProvider === "antigravity"
        ? "antigravity"
        : account?.provider === "codex" || args.binaryProvider === "codex"
          ? "codex"
          : "claude";
    children.set(sessionId, {
      pid,
      harness,
      providerSessionId: `provider-${sessionId}`,
      ...(harness === "codex" ? { threadId: `thread-${sessionId}` } : {}),
    });
    return pid;
  }
  if (command === "harness_write") {
    const sessionId = String(args.sessionId);
    const payload = JSON.parse(String(args.line)) as Record<string, unknown>;
    const child = children.get(sessionId);
    if (child?.harness === "antigravity") {
      const result =
        payload.method === "session/new"
          ? { sessionId: crypto.randomUUID() }
          : { protocolVersion: 1, agentCapabilities: {} };
      emitLines(sessionId, [{ jsonrpc: "2.0", id: payload.id, result }]);
      return;
    }
    if (child?.harness === "codex") {
      const method = String(payload.method ?? "");
      if (payload.id != null) {
        const respond = (result: unknown) => {
          emitLines(sessionId, [{ id: payload.id, result }]);
        };
        if (method === "turn/start") {
          child.prompt = codexPromptText(payload);
          child.turnId = `turn-${sessionId}-${payload.id}`;
          respond({ turn: { id: child.turnId } });
          if (!holdTurns) completeTurn(sessionId);
          return;
        }
        if (method === "turn/interrupt") {
          respond({});
          emitLines(sessionId, [
            {
              method: "turn/aborted",
              params: {
                threadId: child.threadId,
                turn: { id: child.turnId, status: "interrupted" },
              },
            },
          ]);
          return;
        }
        if (method === "thread/start" || method === "thread/resume") {
          respond({ thread: { id: child.threadId } });
          return;
        }
        if (method === "account/read") {
          respond({ account: { id: "fixture" } });
          return;
        }
        if (method === "model/list") {
          respond({
            data: [
              {
                id: "gpt-5.4",
                displayName: "GPT-5.4",
                supportedReasoningEfforts: ["low", "medium", "high"],
                defaultReasoningEffort: "medium",
              },
            ],
          });
          return;
        }
        respond({});
        return;
      }
      return;
    }
    const request = payload.request as { subtype?: unknown } | undefined;
    if (request?.subtype === "initialize") {
      emitLines(sessionId, [
        {
          type: "system",
          subtype: "init",
          session_id: child?.providerSessionId,
        },
        {
          type: "control_response",
          response: {
            subtype: "success",
            request_id: payload.request_id,
            response: {},
          },
        },
      ]);
    } else if (payload.type === "user") {
      if (!child) return;
      child.prompt = promptText(payload);
      if (sessionId === "vibegrid-claude-text") {
        emitLines(sessionId, [
          {
            type: "assistant",
            message: {
              content: [{ type: "text", text: "Managed pane" }],
            },
          },
          { type: "result", subtype: "success", is_error: false },
        ]);
      } else if (!holdTurns) {
        completeTurn(sessionId);
      }
    }
    return;
  }
  if (command === "harness_kill") {
    const sessionId = String(args.sessionId);
    const child = children.get(sessionId);
    if (child) providerKills.push({ sessionId, provider: child.harness });
    children.delete(sessionId);
    return;
  }
  if (command === "harness_kill_all") {
    children.clear();
    return;
  }
  if (command === "pty_spawn" && typeof args.savedId === "string") {
    const saved = new Set(store<string[]>("vibegrid.fixtureSavedPtys", []));
    if (!saved.has(args.savedId) && !args.initialInput) {
      throw new Error("This CLI session has ended.");
    }
    saved.add(args.savedId);
    writeStore("vibegrid.fixtureSavedPtys", [...saved]);
    return;
  }
  if (command === "pty_saved_running")
    return store<string[]>("vibegrid.fixtureSavedPtys", []).includes(
      String(args.id),
    );
  if (command === "pty_stop_saved") {
    writeStore(
      "vibegrid.fixtureSavedPtys",
      store<string[]>("vibegrid.fixtureSavedPtys", []).filter(
        (id) => id !== args.id,
      ),
    );
    return;
  }
  if (command === "pty_status") return { foreground: null };
  if (command.startsWith("pty_")) return;
  if (command.startsWith("browser_")) return;
  if (
    command === "quit_poll_reply" ||
    command === "quit_decision" ||
    command === "quit_ready"
  )
    return;
  throw new Error(`Unavailable managed fleet fixture service: ${command}`);
}

const fixtureChildInvoke: ChildBackend["invoke"] = async <T,>(
  command: string,
  args?: Record<string, unknown>,
) => (await fixtureInvoke(command, args)) as T;

configureChildBackend({
  invoke: fixtureChildInvoke,
  listen: async <T,>(
    event: string,
    handler: (event: { payload: T }) => void,
  ) => {
    const handlers = listeners.get(event) ?? new Set();
    handlers.add(handler as (event: { payload: unknown }) => void);
    listeners.set(event, handlers);
    return () =>
      handlers.delete(handler as (event: { payload: unknown }) => void);
  },
});

Object.assign(window, {
  isTauri: true,
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
  __TAURI_INTERNALS__: {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main" },
    },
    transformCallback: () => 0,
    invoke: fixtureInvoke,
  },
  managedFleetCommands: commands,
  managedFleetRecords: records,
  managedFleetSnapshot: () => store("vibegrid.fixtureWorkspace", null),
  managedFleetCompleteTurn: completeTurn,
  managedFleetKilledProviders: () => providerKills,
  managedFleetHoldProjectLocation: () => {
    holdProjectLocation = true;
  },
  managedFleetResolveProjectLocation: () => {
    holdProjectLocation = false;
    for (const resolve of projectLocationResolvers.splice(0)) resolve();
  },
  managedFleetHoldTurnAuthorization: () => {
    holdTurnAuthorization = true;
  },
  managedFleetResolveTurnAuthorization: () => {
    holdTurnAuthorization = false;
    for (const resolve of turnAuthorizationResolvers.splice(0)) resolve();
  },
  managedFleetHoldProjectFiles: () => {
    holdProjectFiles = true;
  },
  managedFleetResolveProjectFiles: () => {
    holdProjectFiles = false;
    for (const resolve of projectFilesResolvers.splice(0)) resolve();
  },
  managedFleetHoldSessionWrites: () => {
    holdSessionWrites = true;
  },
  managedFleetResolveSessionWrites: () => {
    holdSessionWrites = false;
    for (const resolve of sessionWriteResolvers.splice(0)) resolve();
  },
  managedFleetHoldSessionReads: () => {
    holdSessionReads = true;
  },
  managedFleetResolveSessionRead: (sessionId: string) => {
    holdSessionReads = false;
    for (const resolve of sessionReadResolvers.get(sessionId) ?? []) resolve();
    sessionReadResolvers.delete(sessionId);
  },
});

const availability = Object.fromEntries(
  HARNESSES.map((id) => [
    id,
    id === "claude" || id === "codex" || id === "antigravity",
  ]),
) as Record<HarnessId, boolean>;
setHarnessAvailability(availability);
emitHarnessAvailability();
markHarnessAvailabilityProbed();
if (!localStorage.getItem("vibegrid.recentProjects"))
  localStorage.setItem(
    "vibegrid.recentProjects",
    JSON.stringify([{ path: PROJECT, openedAt: Date.now() }]),
  );
localStorage.setItem("vibegrid.onboardingCompleted", "true");
localStorage.setItem("vibegrid.pacedReveal", "0");

// Seed the workspace and transcripts that older builds persisted.
if (params.has("restoreFleet") && !store("vibegrid.fixtureWorkspace", null)) {
  const managed = createManagedFleet({
    harnessId: fixtureHarness,
    cwd: PROJECT,
    paneCount: 4,
    autonomous: params.has("autonomous"),
  });
  const blank = newSession(fixtureHarness, PROJECT);
  for (const session of managed.sessions) {
    await fixtureInvoke("session_upsert", { session });
  }
  writeStore(
    "vibegrid.fixtureWorkspace",
    collectWorkspaceSnapshot(
      [newTab(blank.id), managed.tab],
      [blank, ...managed.sessions],
      managed.tab.id,
      PROJECT,
      new Map(),
    ),
  );
}

const { initTypography } =
  await import("../../src/features/settings/model/typography");
initTypography();
const { loadBootWorkspace } = await import("../../src/app/model/appLifecycle");
const { default: App } = await import("../../src/app/App");
const boot = await loadBootWorkspace();
createRoot(document.getElementById("root")!).render(<App {...boot} />);
