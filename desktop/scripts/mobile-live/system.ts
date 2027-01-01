import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";

type Values = Record<string, unknown>;

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8" });

const text = (value: unknown) => (typeof value === "string" ? value : "");

function worktrees(cwd: string) {
  return git(cwd, "worktree", "list", "--porcelain")
    .trim()
    .split("\n\n")
    .map((entry, index) => {
      const field = (name: string) =>
        entry
          .split("\n")
          .find((line) => line.startsWith(`${name} `))
          ?.slice(name.length + 1);
      return {
        path: field("worktree") ?? cwd,
        branch: field("branch")?.replace("refs/heads/", "") ?? null,
        head: field("HEAD") ?? "",
        isMain: index === 0,
        locked: false,
        prunable: false,
        missing: false,
        dirty: false,
        unpushed: 0,
        sessionIds: [],
      };
    });
}

export function installSystem(root: string) {
  const goals = new Map<string, Values>();
  const missing = new Set<string>();
  const now = Date.now();
  const commands: Record<string, (args: Values) => unknown> = {
    session_goal_get: ({ sessionId }) => goals.get(text(sessionId)) ?? null,
    session_goal_set: ({ sessionId, goal }) => {
      const saved = {
        sessionId,
        goal,
        startedAt: Date.now(),
        updatedAt: Date.now(),
      };
      goals.set(text(sessionId), saved);
      return saved;
    },
    session_goal_set_paused: ({ sessionId, paused }) => {
      const goal = goals.get(text(sessionId));
      if (!goal) return null;
      const next = {
        ...goal,
        pausedAt: paused ? Date.now() : undefined,
        updatedAt: Date.now(),
      };
      goals.set(text(sessionId), next);
      return next;
    },
    session_goal_clear: ({ sessionId }) => {
      goals.delete(text(sessionId));
    },
    inspect_paths: ({ paths }) =>
      (paths as string[]).map((path) => ({
        path,
        name: basename(path),
        size: statSync(path).size,
        isDir: false,
      })),
    read_file_base64: ({ path }) => readFileSync(text(path)).toString("base64"),
    git_worktrees: ({ cwd }) => ({
      worktrees: worktrees(text(cwd)),
      defaultRoot: join(root, "worktrees"),
    }),
    git_worktree_create: ({ cwd, branch, base }) => {
      const path = join(root, "worktrees", text(branch).replace(/\W+/g, "-"));
      git(text(cwd), "worktree", "add", "-b", text(branch), path, text(base));
      return worktrees(text(cwd)).find((tree) => tree.branch === branch);
    },
    list_skills: () => [
      {
        name: "review",
        description: "Reviews the current change",
        path: join(root, "skills/review/SKILL.md"),
        scope: "project",
        source: "claude",
      },
    ],
    mcp_discover: () => [],
    claude_mcp_list: () => "",
    usage_query_turns: () => [
      {
        project: join(root, "cart"),
        provider: "claude",
        usageReported: true,
        inputTokens: 1200,
        outputTokens: 640,
        cacheReadTokens: 90,
        reportedCostUsd: 0.04,
      },
    ],
    automations_list: () => [
      {
        id: "nightly",
        name: "Nightly tests",
        cwd: join(root, "cart"),
        prompt: "Run the tests",
        enabled: true,
        nextRunAt: now + 3_600_000,
        createdAt: now,
        updatedAt: now,
        schedule: { kind: "daily", hour: 2, minute: 0 },
      },
    ],
    automation_runs_list: () => [],
    session_checkpoint_ensure: () => null,
    session_checkpoint_status: ({ cwd }) => ({
      files: git(text(cwd), "diff", "--name-only")
        .split("\n")
        .filter(Boolean)
        .map((relative) => ({ relative })),
    }),
    session_checkpoint_undo: ({ cwd }) => {
      git(text(cwd), "checkout", "--", ".");
      return { files: [] };
    },
  };
  const kept = new Map<string, string>();
  const store = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
    clear: () => kept.clear(),
    key: () => null,
    length: 0,
  };
  const events = new EventTarget();
  const internals = {
    invoke: async (command: string, args: Values = {}) => {
      const run = commands[command];
      if (run) return run(args);
      if (!missing.has(command)) {
        missing.add(command);
        console.log(`no stand-in for ${command}`);
      }
      throw new Error(`no stand-in for ${command}`);
    },
    transformCallback: () => 0,
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
  };
  const page = Object.assign(events, {
    __TAURI_INTERNALS__: internals,
    localStorage: store,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  });
  Object.assign(globalThis, { window: page, localStorage: store });
}
