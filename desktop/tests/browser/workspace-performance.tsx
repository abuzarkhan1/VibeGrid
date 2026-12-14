import { Profiler } from "react";
import { captureReaderAnchor, readerAnchorTop } from "./readerAnchor";
import { createRoot } from "react-dom/client";
import {
  newSession,
  type Block,
} from "../../src/features/sessions/model/session";
import { SessionStateStore } from "../../src/features/sessions/model/sessionStateStore";
import { newTab } from "../../src/features/workspace/model/layout";
import type { SessionGoal } from "../../src/features/sessions/model/sessionGoal";
import {
  applyTodoPatch,
  type Todo,
  type TodoPatch,
} from "../../src/features/todos/model/todo";
import type { TodoDraft } from "../../src/features/todos/model/todoStore";
import "../../src/styles/index.css";

// Exercise the real workspace and its shortcut handler. Native services are
// isolated so this benchmark never launches agents or touches saved sessions.
const commands = new Set<string>();
const commandCalls: [string, Record<string, unknown>][] = [];
const params = new URLSearchParams(location.search);
const parity = params.has("parity");
const nativeRoot = params.get("nativeRoot");
const projectRoot = parity
  ? "/fixture/parity"
  : (nativeRoot ?? "/fixture/project");
const worktreeRoot = nativeRoot ? `${nativeRoot}-wt` : "/fixture/worktrees";
const nativeInternals = (
  window as unknown as {
    __TAURI_INTERNALS__?: {
      invoke: (
        command: string,
        args?: Record<string, unknown>,
      ) => Promise<unknown>;
    };
  }
).__TAURI_INTERNALS__;
const nativeInvoke = nativeRoot
  ? nativeInternals?.invoke.bind(nativeInternals)
  : undefined;
let store: SessionStateStore | undefined;
const update = SessionStateStore.prototype.update;
SessionStateStore.prototype.update = function (...args) {
  store = this;
  return update.apply(this, args);
};
const source = Array.from(
  { length: 80 },
  (_, index) => `export const value${index} = ${index};`,
).join("\n");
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
window.addEventListener(
  "keydown",
  (event) => {
    if (event.metaKey && /^[1-9]$/.test(event.key))
      Object.assign(window, { workspaceKeyAt: performance.now() });
  },
  true,
);
const layoutReads: { name: string; duration: number; stack?: string }[] = [];
if (new URLSearchParams(location.search).has("traceLayout")) {
  for (const [prototype, names] of [
    [Element.prototype, ["scrollHeight", "clientHeight", "clientWidth"]],
    [HTMLElement.prototype, ["offsetHeight", "offsetWidth"]],
  ] as const) {
    for (const name of names) {
      const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
      if (!descriptor?.get) continue;
      Object.defineProperty(prototype, name, {
        ...descriptor,
        get() {
          const start = performance.now();
          const result = descriptor.get!.call(this);
          const duration = performance.now() - start;
          if (duration > 2)
            layoutReads.push({ name, duration, stack: new Error().stack });
          return result;
        },
      });
    }
  }
  const measure = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function () {
    const start = performance.now();
    const result = measure.call(this);
    const duration = performance.now() - start;
    if (duration > 2)
      layoutReads.push({
        name: `rect:${this.className}`,
        duration,
        stack: new Error().stack,
      });
    return result;
  };
  const focus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (options) {
    const start = performance.now();
    focus.call(this, options);
    const duration = performance.now() - start;
    if (duration > 2)
      layoutReads.push({
        name: `focus:${this.className}`,
        duration,
        stack: new Error().stack?.split("\n").slice(0, 5).join("\n"),
      });
  };
  const computed = window.getComputedStyle;
  window.getComputedStyle = function (element, pseudo) {
    const style = computed.call(window, element, pseudo);
    return new Proxy(style, {
      get(target, property) {
        const start = performance.now();
        const value = Reflect.get(target, property, target);
        const duration = performance.now() - start;
        if (duration > 2)
          layoutReads.push({
            name: `style:${String(property)}`,
            duration,
            stack: new Error().stack?.split("\n").slice(0, 5).join("\n"),
          });
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  };
}
const eventListeners = new Map<string, Map<number, (event: any) => void>>();
const callbacks = new Map<number, (event: any) => void>();
const controlReplies = new Map<
  string,
  (response: { ok: boolean; result?: unknown; error?: string }) => void
>();
let nextCallbackId = 1;
const transformCallback = (handler: (event: any) => void) => {
  const id = nextCallbackId++;
  callbacks.set(id, handler);
  return id;
};
const fixtureInvoke = async (
  command: string,
  args: Record<string, unknown> = {},
) => {
  commands.add(command);
  commandCalls.push([command, args]);
  if (command === "plugin:app|version")
    return new URLSearchParams(location.search).get("release") ?? "0.0.0";
  if (
    nativeInvoke &&
    (command.startsWith("plugin:event|") ||
      command === "keybindings_set_overrides")
  )
    return nativeInvoke(command, args);
  if (command === "plugin:event|listen") {
    const event = String(args.event);
    const id = Number(args.handler);
    const listeners = eventListeners.get(event) ?? new Map();
    listeners.set(id, callbacks.get(id) ?? (() => {}));
    eventListeners.set(event, listeners);
    return id;
  }
  if (command === "plugin:event|unlisten") {
    const id = Number(args.id);
    eventListeners.get(String(args.event))?.delete(id);
    callbacks.delete(id);
    return;
  }
  if (command === "control_reply") {
    const resolve = controlReplies.get(String(args.id));
    controlReplies.delete(String(args.id));
    resolve?.(
      args.response as { ok: boolean; result?: unknown; error?: string },
    );
    return;
  }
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
  if (
    nativeInvoke &&
    [
      "list_project_files",
      "git_diff_stats",
      "git_diff_index",
      "git_diff_files",
      "git_file_diff",
      "read_text_file",
      "resource_usage",
      "resource_processes",
      "resource_stop_tool",
      "harness_kill",
      "control_turn_finished",
      "quit_poll_reply",
      "quit_decision",
      "quit_ready",
    ].includes(command)
  )
    return nativeInvoke(command, args);
  const cwd = String(args.cwd ?? projectRoot);
  if (command === "list_project_files") return filesFor(cwd);
  if (command === "read_text_file") return source;
  if (command === "git_diff_stats")
    return { files: 1, additions: 1, deletions: 1 };
  if (command === "git_diff_index" || command === "git_diff_files")
    return {
      branch: `worktree-${cwd.split("/").pop()}`,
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
      current: source.replace("value0 = 0", "value0 = 1"),
      binary: false,
      tooLarge: false,
    };
  if (command === "resource_usage")
    return { cpuPercent: 20, memoryPressure: 1 };
  if (command === "home_dir") return "/fixture/home";
  if (command === "harness_runtime_binary_paths") return {};
  if (command === "app_icon_set" || command === "ui_ready") return;
  if (command === "remote_set_auto_reconnect") return;
  if (command === "remote_machines")
    return [
      {
        id: "fixture-machine",
        name: "Fixture computer",
        endpoint: "http://127.0.0.1:9",
        environmentId: "fixture-machine",
        kind: "url",
      },
    ];
  if (command === "remote_request") {
    if (args.method === "tasks.stop") {
      const params = args.params as { sessionId: string; taskId: string };
      store?.update((current) =>
        current.map((session) =>
          session.id === params.sessionId
            ? {
                ...session,
                backgroundTaskInfos: (session.backgroundTaskInfos ?? []).map(
                  (task) =>
                    typeof task === "object" && task.id === params.taskId
                      ? { ...task, status: "stopped", completedAt: Date.now() }
                      : task,
                ),
              }
            : session,
        ),
      );
    }
    return null;
  }
  if (command === "take_window_transfer") {
    if (!parity || !params.has("transfer")) return null;
    return JSON.stringify({
      tabs,
      sessions,
      activeTabId: tabs[0].id,
      projectCwd: projectRoot,
      dirtyFileIds: [],
    });
  }
  if (command === "workspace_get_snapshot") return null;
  if (command === "session_list_in_flight")
    return parity ? [{ sessionId: sessions[0].id }] : [];
  if (command === "session_goal_get")
    return fixtureGoals()[String(args.sessionId)] ?? null;
  if (command === "session_goal_set") {
    const sessionId = String(args.sessionId);
    const now = Date.now();
    const goal: SessionGoal = {
      sessionId,
      goal: String(args.goal).trim(),
      startedAt: now,
      pausedAt: null,
      updatedAt: now,
      outcome: "active",
      blockedTurns: 0,
      outcomeAt: null,
    };
    const next = { ...fixtureGoals(), [sessionId]: goal };
    localStorage.setItem("vibegrid.fixtureGoals", JSON.stringify(next));
    return goal;
  }
  if (command === "session_goal_set_paused") {
    const sessionId = String(args.sessionId);
    const current = fixtureGoals()[sessionId];
    if (!current) return null;
    const now = Date.now();
    const goal = {
      ...current,
      pausedAt: args.paused ? (current.pausedAt ?? now) : null,
      updatedAt: now,
    };
    const next = { ...fixtureGoals(), [sessionId]: goal };
    localStorage.setItem("vibegrid.fixtureGoals", JSON.stringify(next));
    return goal;
  }
  if (command === "session_goal_signal") {
    const sessionId = String(args.sessionId);
    const current = fixtureGoals()[sessionId];
    if (!current) return null;
    if (current.outcome === "achieved" || current.outcome === "blocked")
      return current;
    const now = Date.now();
    const blockedTurns =
      (current.blockedTurns ?? 0) + (args.outcome === "blocked" ? 1 : 0);
    const requestedOutcome = args.outcome === "achieved" ? "achieved" : "blocked";
    const goal: SessionGoal = {
      ...current,
      outcome:
        requestedOutcome === "achieved" || blockedTurns >= 3
          ? requestedOutcome
          : "active",
      blockedTurns,
      outcomeAt: args.outcome === "achieved" || blockedTurns >= 3 ? now : null,
      updatedAt: now,
    };
    const next = { ...fixtureGoals(), [sessionId]: goal };
    localStorage.setItem("vibegrid.fixtureGoals", JSON.stringify(next));
    return goal;
  }
  if (command === "session_goal_clear") {
    const next = { ...fixtureGoals() };
    delete next[String(args.sessionId)];
    localStorage.setItem("vibegrid.fixtureGoals", JSON.stringify(next));
    return;
  }
  if (command === "todos_list") return fixtureTodos();
  if (command === "todos_create") {
    const draft = args.todo as TodoDraft;
    if (fixtureTodos().some((todo) => todo.id === draft.id))
      throw new Error("That task already exists");
    const now = Date.now();
    const todo: Todo = {
      ...draft,
      threadId: null,
      delegationBaseTurnId: null,
      linkedAt: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    localStorage.setItem(
      "vibegrid.fixtureTodos",
      JSON.stringify([...fixtureTodos(), todo]),
    );
    return todo;
  }
  if (command === "todos_update") {
    const patch = args.patch as TodoPatch;
    const current = fixtureTodos().find((todo) => todo.id === patch.id);
    if (!current) throw new Error("This task no longer exists.");
    if (
      patch.expectedThreadId !== undefined &&
      patch.expectedThreadId !== current.threadId
    )
      throw new Error("The linked chat changed. Refresh and try again.");
    const todo = applyTodoPatch(current, patch, Date.now());
    localStorage.setItem(
      "vibegrid.fixtureTodos",
      JSON.stringify(
        fixtureTodos().map((entry) => (entry.id === todo.id ? todo : entry)),
      ),
    );
    return todo;
  }
  if (command === "todos_delete") {
    localStorage.setItem(
      "vibegrid.fixtureTodos",
      JSON.stringify(fixtureTodos().filter((todo) => todo.id !== args.id)),
    );
    return;
  }
  if (command === "list_skills") return [];
  if (command === "git_branch") return "main";
  if (
    command === "autosave_set_enabled" ||
    command === "keybindings_set_overrides"
  )
    return;
  if (command === "quick_composer_take") return null;
  if (command === "fetch_claude_usage")
    return {
      status: "ok",
      body: JSON.stringify({
        five_hour: {
          utilization: 20,
          resets_at: new Date(Date.now() + 2 * 60 * 60_000).toISOString(),
        },
        seven_day: {
          utilization: 35,
          resets_at: new Date(Date.now() + 4 * 24 * 60 * 60_000).toISOString(),
        },
      }),
    };
  if (command === "fetch_opencode_go_usage")
    return {
      status: "ok",
      body: JSON.stringify({
        rolling: { status: "ok", percent: 40 },
        weekly: { status: "ok", percent: 55 },
        monthly: { status: "ok", percent: 10 },
      }),
    };
  // Rail and search specs seed history through these keys; benchmarks leave
  // them empty and see the live sessions alone.
  if (command === "session_list_general") {
    return JSON.parse(localStorage.getItem("vibegrid.fixtureGeneralSessions") ?? "[]");
  }
  if (command === "chat_workspace") return `/fixture/chats/${String(args.sessionId ?? "")}`;
  if (command === "session_list_by_project") {
    const key = String(args.cwd ?? "").replace(/\/+$/, "");
    return fixtureHistory()[key] ?? [];
  }
  if (command === "session_get")
    return fixtureRecords()[String(args.sessionId ?? "")] ?? null;
  if (command === "session_search") {
    const options = args.options as { query?: unknown } | undefined;
    const query = String(options?.query ?? "").toLowerCase();
    const hits = Object.entries(fixtureHistory()).flatMap(([cwd, rows]) =>
      (
        rows as {
          id: string;
          harness: string;
          title: string;
          updatedAt: number;
        }[]
      )
        .filter((row) => !!query && row.title.toLowerCase().includes(query))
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
  if (command === "connector_list")
    return fixtureStore("vibegrid.fixtureConnectors", []);
  if (command === "connector_presets") return [];
  if (command === "search_project") return { matches: [], truncated: false };
  if (
    command === "cancel_session_search" ||
    command === "cancel_project_search"
  )
    return;
  // Dock panes: the shell and the native browser are Rust-owned in the app.
  // The browser fixture only needs their React side to mount cleanly.
  if (command === "pty_status") return { foreground: null };
  if (command.startsWith("pty_")) return;
  if (command === "browser_navigate" || command === "browser_open_external")
    return "";
  if (command === "browser_close_session") return [];
  if (command === "browser_session_state")
    return { access: false, takenOver: false };
  if (command === "browser_page_tools" || command === "browser_set_page_tools")
    return {
      pane: String(args.paneId ?? ""),
      origin: "",
      enabled: false,
      tools: [],
      dropped: 0,
      truncated: false,
      untrusted: true,
    };
  if (command === "hooks_config_load")
    return localStorage.getItem("vibegrid.fixtureHooksConfig");
  if (command === "hooks_config_save") {
    localStorage.setItem(
      "vibegrid.fixtureHooksConfig",
      String(args.config ?? ""),
    );
    return;
  }
  if (command === "hooks_run") {
    const request = (args.request ?? {}) as { command?: string };
    if (String(request.command ?? "").includes("fail-lint"))
      return {
        ok: false,
        exitCode: 1,
        stdout: "",
        stderr: "lint exploded",
        timedOut: false,
        durationMs: 2,
      };
    return {
      ok: true,
      exitCode: 0,
      stdout: "",
      stderr: "",
      timedOut: false,
      durationMs: 2,
    };
  }
  if (command === "browser_vault_cookie_sources") return [];
  if (command === "browser_vault_status")
    return {
      protection: { configured: false, locked: false, osProtected: false },
      settings: { offerSave: true, autosave: false },
      logins: [],
      ready: true,
    };
  if (command === "browser_mcp_server")
    return { name: "browser", command: "", args: [], env: {} };
  if (command === "browser_annotate_collect") return [];
  if (command.startsWith("browser_")) return;
  if (command === "computer_use_status")
    return fixtureStore("vibegrid.fixtureComputerUseStatus", {
      platform: "macos",
      supported: false,
      permissionGranted: false,
      accessibilityPermissionGranted: false,
      killShortcutRegistered: false,
      authorization: {
        killed: false,
        generation: 0,
        grants: [],
        queuedActions: 0,
        auditEvents: 0,
      },
    });
  if (command === "computer_use_revoke") {
    const grantId = String(args.grantId ?? "");
    const revoked = fixtureStore<string[]>("vibegrid.fixtureRevokedGrants", []);
    revoked.push(grantId);
    localStorage.setItem("vibegrid.fixtureRevokedGrants", JSON.stringify(revoked));
    const current = fixtureStore<{
      authorization: { grants: { id: string }[] };
    }>("vibegrid.fixtureComputerUseStatus", {
      authorization: { grants: [] },
    });
    localStorage.setItem(
      "vibegrid.fixtureComputerUseStatus",
      JSON.stringify({
        ...current,
        authorization: {
          ...current.authorization,
          grants: current.authorization.grants.filter((grant) => grant.id !== grantId),
        },
      }),
    );
    return;
  }
  if (command === "appsnap_open_permission_settings") {
    const panes = fixtureStore<string[]>("vibegrid.fixturePermissionPanes", []);
    panes.push(String(args.pane ?? ""));
    localStorage.setItem("vibegrid.fixturePermissionPanes", JSON.stringify(panes));
    return;
  }
  throw new Error(`Unavailable fixture service: ${command}`);
};
function fixtureStore<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "") as T;
  } catch {
    return fallback;
  }
}
function fixtureHistory(): Record<string, unknown[]> {
  return fixtureStore("vibegrid.fixtureSessions", {});
}
function fixtureRecords(): Record<string, unknown> {
  return fixtureStore("vibegrid.fixtureRecords", {});
}
function fixtureGoals(): Record<string, SessionGoal> {
  return fixtureStore("vibegrid.fixtureGoals", {});
}
function fixtureTodos(): Todo[] {
  return fixtureStore("vibegrid.fixtureTodos", []);
}
Object.assign(window, {
  workspaceLayoutReads: layoutReads,
  workspaceCommands: () => commandCalls,
  workspaceInvoke: fixtureInvoke,
  workspaceControlRequest: (request: {
    requestId: string;
    action: string;
    input?: Record<string, unknown>;
  }) =>
    new Promise((resolve) => {
      controlReplies.set(request.requestId, resolve);
      for (const handler of eventListeners
        .get("vibegrid-control-request")
        ?.values() ?? [])
        handler({
          event: "vibegrid-control-request",
          id: 0,
          payload: {
            id: request.requestId,
            namespace: "app",
            sessionId: sessions[0].id,
            requestId: request.requestId,
            action: request.action,
            input: request.input ?? {},
          },
        });
    }),
  workspacePatchSession: (sessionId: string, patch: Record<string, unknown>) =>
    store?.update((current) =>
      current.map((session) =>
        session.id === sessionId ? { ...session, ...patch } : session,
      ),
    ),
});
// Tauri's native IPC properties are read-only. The benchmark build aliases
// the public invoke import; browser-only tests install a normal mock bridge.
if (!nativeInvoke)
  Object.assign(window, {
    __TAURI_EVENT_PLUGIN_INTERNALS__: {
      unregisterListener: (event: string, id: number) => {
        eventListeners.get(event)?.delete(id);
      },
    },
    __TAURI_INTERNALS__: {
      metadata: {
        currentWindow: { label: params.get("window") ?? "main" },
        currentWebview: { label: params.get("window") ?? "main" },
      },
      transformCallback,
      invoke: fixtureInvoke,
    },
  });
if (nativeInvoke) {
  const showError = (message: string) => {
    const error = document.createElement("pre");
    error.style.cssText =
      "position:fixed;inset:80px 20px;z-index:99999;overflow:auto;background:#222;color:#fff;padding:16px";
    error.textContent = message;
    document.body.append(error);
  };
  window.addEventListener("error", (event) =>
    showError(event.error?.stack ?? event.message),
  );
  window.addEventListener("unhandledrejection", (event) =>
    showError(event.reason?.stack ?? String(event.reason)),
  );
}

localStorage.setItem("vibegrid.pacedReveal", "0");
localStorage.setItem("vibegrid.diffViewer", "unified");
localStorage.setItem("vibegrid.measureNavigation", "1");
localStorage.setItem("vibegrid.measureStreaming", "1");
const sessions = Array.from({ length: parity ? 1 : 6 }, (_, index) => {
  const blocks: Block[] = Array.from(
    { length: parity ? 2 : 100 },
    (_, turn) => [
      {
        id: `${index}-u${turn}`,
        role: "user" as const,
        text: `Inspect module ${turn}.`,
      },
      {
        id: `${index}-a${turn}`,
        role: "assistant" as const,
        text: `## Module ${turn}\n\nReview [sample.ts](sample.ts).\n\n${"This module processes the local sample data and records its result. ".repeat(12)}\n\n\`\`\`typescript\n${Array.from({ length: 25 }, (_, line) => `const value${line} = processItem(${line});`).join("\n")}\n\`\`\``,
      },
    ],
  ).flat();
  return {
    ...newSession("claude", projectRoot),
    id: parity ? "parity-session" : `workspace-session-${index}`,
    title: parity ? "Parity session" : `Session ${index + 1}`,
    blocks: params.has("cold")
      ? [
          {
            id: `${index}-cold-user`,
            role: "user" as const,
            text: "Earlier message",
            startedAt: Date.now() - 2 * 60 * 60 * 1000,
            durationMs: 1000,
          },
          {
            id: `${index}-cold-answer`,
            role: "assistant" as const,
            text: "Earlier answer",
          },
        ]
      : blocks,
    ...(params.has("cold")
      ? { context: { used: 180_000, window: 200_000 } }
      : {}),
    worktreeCwd: `${worktreeRoot}/${index}`,
  };
});
if (params.has("sidechats")) {
  const first = sessions[0].blocks[0];
  first.btwThreads = [
    {
      id: "fixture-sidechat",
      sourceEndBlockId: first.id,
      createdAt: Date.now() - 60_000,
      updatedAt: Date.now() - 30_000,
      status: "ready",
      messages: [
        {
          id: "fixture-sidechat-q",
          role: "user",
          text: "Why this change?\nA fixture question.",
          createdAt: Date.now() - 60_000,
        },
        {
          id: "fixture-sidechat-a",
          role: "assistant",
          text: "Because the fixture says so.",
          createdAt: Date.now() - 30_000,
        },
      ],
    },
  ];
}
const tabs = sessions.map((session) => newTab(session.id));
if (parity)
  localStorage.setItem(
    "vibegrid.fixtureRecords",
    JSON.stringify({
      [sessions[0].id]: {
        ...sessions[0],
        modelSettings: {},
        blocks: sessions[0].blocks.map((block) => ({
          id: block.id,
          role: block.role,
          text: block.text,
        })),
      },
    }),
  );
const commits: { duration: number; at: number }[] = [];
Object.assign(window, {
  workspaceCommits: commits,
  workspaceSessions: sessions,
});
const { initTypography } =
  await import("../../src/features/settings/model/typography");
initTypography();
if (params.has("boot")) {
  await import("../../src/main");
} else {
  const { default: App } = await import("../../src/app/App");
  createRoot(document.getElementById("root")!).render(
    <Profiler
      id="workspace"
      onRender={(_id, _phase, duration, _base, _start, at) => {
        commits.push({ duration, at });
      }}
    >
      <App
        resumed={
          params.has("empty")
            ? null
            : {
                sessions,
                tabs,
                activeTabId: tabs[0].id,
                projectCwd: projectRoot,
              }
        }
      />
    </Profiler>,
  );
}

// Drive the same queue, reducer and per-session subscriptions as provider output.
// A disposable new/closed tab first captures the real workspace store.
const { HarnessEventQueue } = await import("../../src/app/model/harnessFlush");
const { applyHarnessEvents } = await import("../../src/integrations/harness");
const { noteStreamApplied } =
  await import("../../src/features/sessions/model/streamingPerformance");
const foreground = (id: string) =>
  document
    .querySelector<HTMLElement>(`[data-session-drop="${id}"]`)
    ?.checkVisibility() ?? false;
const queue = new HarnessEventQueue(foreground, (batches) => {
  store?.update(
    (current) =>
      current.map((session) => {
        const events = batches.get(session.id);
        if (!events) return session;
        const next = applyHarnessEvents(session, events);
        noteStreamApplied(
          session.blocks,
          next.blocks,
          events,
          foreground(session.id),
        );
        return next;
      }),
    [...batches.values()].every((events) =>
      events.every((event) => event.type === "message.delta"),
    ),
  );
});
// App flushes its real provider queue in a layout effect on activation. This
// synthetic queue must follow that boundary too, rather than leave the newly
// visible session waiting for its old 250ms background timer.
const activationObserver = new MutationObserver((records) => {
  if (
    records.some((record) =>
      (record.target as Element).hasAttribute("data-workspace-tab"),
    )
  )
    queue.flushForeground();
});
activationObserver.observe(document.body, {
  attributes: true,
  attributeFilter: ["aria-hidden"],
  subtree: true,
});
let timer = 0;
let streamDeadline = 0;
let sequence = 0;
const beginStreams = () => {
  if (!store)
    throw new Error(
      "Open and close a disposable new tab before starting the fixture streams",
    );
  clearInterval(timer);
  clearTimeout(streamDeadline);
  if (nativeInvoke)
    streamDeadline = window.setTimeout(() => finishStreams(), 60_000);
  const run = ++sequence;
  store.update((current) =>
    current.map((session) =>
      sessions.some((entry) => entry.id === session.id)
        ? {
            ...session,
            busy: true,
            blocks: [
              ...session.blocks,
              {
                id: `${session.id}-stream-user-${run}`,
                role: "user",
                text: "Explain the sample while I review adjacent files.",
              },
              {
                id: `${session.id}-stream-answer-${run}`,
                role: "assistant",
                text: "Review [sample.ts](sample.ts).\n\n",
                streaming: true,
              },
            ],
          }
        : session,
    ),
  );
  let tick = 0;
  timer = window.setInterval(() => {
    for (const session of sessions)
      queue.enqueue(session.id, {
        type: "message.delta",
        text:
          tick % 8 === 7
            ? "\n\n```typescript\nconst result = processItem(42);\n```\n\n"
            : "The sample remains visible while this reply grows. ".repeat(3),
      });
    tick++;
  }, 80);
};
const finishStreams = () => {
  clearInterval(timer);
  clearTimeout(streamDeadline);
  for (const session of sessions) {
    queue.enqueue(session.id, { type: "message.completed" });
    queue.enqueue(session.id, { type: "session.ended", code: 0 });
  }
  queue.flush();
  // The real host clears busy in its exit callback after applying final output.
  store?.update((current) =>
    current.map((session) =>
      sessions.some((entry) => entry.id === session.id)
        ? { ...session, busy: false }
        : session,
    ),
  );
};
let frame = 0;
let lastFrame = 0;
const frames: number[] = [];
const sampleFrame = (now: number) => {
  if (lastFrame && frames.length < 10_000) frames.push(now - lastFrame);
  lastFrame = now;
  frame = requestAnimationFrame(sampleFrame);
};
const resetMetrics = () => {
  performance.clearMeasures();
  frames.length = 0;
  lastFrame = 0;
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(sampleFrame);
};
const metrics = () => ({
  navigation: performance
    .getEntriesByName("vibegrid:tab-switch")
    .map((entry) => ({
      duration: entry.duration,
      detail: (entry as PerformanceMeasure).detail,
    })),
  streaming: performance
    .getEntriesByName("vibegrid:stream-visible")
    .map((entry) => ({
      duration: entry.duration,
      detail: (entry as PerformanceMeasure).detail,
    })),
  frames,
});
const saveMetrics = () =>
  nativeInvoke?.("write_text_file", {
    path: "/private/tmp/vibegrid-native-metrics.json",
    content: JSON.stringify(metrics()),
  });
const startLoad = async () => {
  const binaryPath = params.get("nativeAgent");
  if (!nativeInvoke || !binaryPath)
    throw new Error("A disposable native fixture agent is required");
  for (let index = 0; index < sessions.length; index++)
    await nativeInvoke("harness_spawn", {
      sessionId: sessions[index].id,
      command: binaryPath,
      binaryPath,
      binaryProvider: "claude",
      args: [String(index)],
      cwd: sessions[index].worktreeCwd,
    });
};
Object.assign(window, {
  workspaceBeginStreams: beginStreams,
  workspaceFinishStreams: finishStreams,
  workspaceResetMetrics: resetMetrics,
  workspaceMetrics: metrics,
  workspaceHasStore: () => !!store,
  captureReaderAnchor,
  readerAnchorTop,
});
if (nativeInvoke) {
  // Native automation can finish a run before inspecting its accessibility
  // tree. Inspecting a continuously changing tree can itself stall the test.
  const actions = [
    beginStreams,
    finishStreams,
    resetMetrics,
    saveMetrics,
    startLoad,
  ];
  window.addEventListener(
    "keydown",
    (event) => {
      if (!event.ctrlKey || !event.shiftKey || event.metaKey || event.altKey)
        return;
      const index = /^F(?:[6-9]|10)$/.test(event.key)
        ? Number(event.key.slice(1)) - 6
        : -1;
      if (index < 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void Promise.resolve().then(actions[index]);
    },
    true,
  );
  const controls = document.createElement("div");
  controls.style.cssText =
    "position:fixed;bottom:4px;left:4px;z-index:99999;display:flex;gap:4px;font:11px sans-serif";
  for (const [label, action] of [
    ["Start streams", beginStreams],
    ["Finish streams", finishStreams],
    ["Reset metrics", resetMetrics],
    ["Save metrics", saveMetrics],
    ["Start load (45s)", startLoad],
  ] as const) {
    const button = document.createElement("button");
    button.textContent = label;
    button.style.cssText =
      "padding:3px 6px;background:#333;color:white;border-radius:4px";
    button.onclick = () => {
      void Promise.resolve()
        .then(action)
        .catch((error) => {
          button.textContent = String(error);
        });
    };
    controls.append(button);
  }
  document.body.append(controls);
}
