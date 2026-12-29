import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { promisify } from "node:util";
import {
  isRemoteProvider,
  type RemoteProvider,
} from "../src/features/connections/model/protocol";
import { resolveModel } from "../src/features/sessions/model/models";
import type { Block } from "../src/features/sessions/model/session";
import {
  INSTRUCTIONS_MAX,
  MASCOT_SHAPES,
  NAME_MAX,
  ROLE_MAX,
  mascotForIndex,
} from "../src/features/teammates/model/templates";
import {
  TEAMMATE_MAIN_NAME,
  TEAMMATE_MAIN_ROLE,
} from "../src/features/teammates/model/types";
import type {
  ApprovalRule,
  CreateTeammateInput,
  PinnedSkill,
  TeammateAutonomy,
  TeammateCard,
  TeammateDelegation,
  TeammateMascot,
  TeammateProfile,
  TeammateReaction,
  TeammateScope,
  TeammateSettings,
  TeammateStatus,
  TeammateTask,
  TeammateWatch,
  TeammatesSnapshot,
  UpdateTeammateInput,
  UpdateTeammateSettingsInput,
} from "../src/features/teammates/model/types";
import type { HostEngine } from "./engine";

const execFileAsync = promisify(execFile);

const STATUSES: readonly TeammateStatus[] = ["idle", "working", "waiting", "paused"];
const SCHEDULE_TYPES = ["interval", "daily", "weekdays", "weekly", "cron", "once"];
const RULE_COMMAND_MAX = 4_000;
const PATH_GLOB_MAX = 256;
const SCOPE_PATHS_MAX = 32;
const PINNED_SKILLS_MAX = 16;
const SUGGESTIONS_MAX = 6;
const RECONCILE_INTERVAL_MS = 15_000;

export type HostTeammateSessionTarget = {
  sessionId: string;
  environmentId: string;
  cwd: string;
  projectId: string;
  projectCwd: string;
  projectName: string;
  profile: TeammateProfile;
};

export type HostTeammatesSnapshot = TeammatesSnapshot & {
  sessionCwds: Record<string, string>;
  sessionProjects: Record<
    string,
    { projectId: string; cwd: string; name: string }
  >;
};

type ProfileRow = {
  id: string;
  kind: string;
  session_id: string;
  request_id: string | null;
  status: string;
  revision: number;
  read_at: number | null;
  marked_unread: number;
  json: string;
  created_at: number;
  updated_at: number;
};

type SettingsRow = {
  recap_mode: string;
  control_without_asking: number;
  merge_proof_enabled: number;
  max_parallel_tasks: number;
  floating_tray_enabled: number;
  legacy_imported: number;
};

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const str = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

const finiteNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

function greetingText(profile: TeammateProfile): string {
  if (profile.kind === "main") {
    return `I'm ${profile.name}. Ask me for anything: I answer quick questions myself, hand work to the teammate that fits, and give you one short recap when it's done. Tasks run in their own worktree.`;
  }
  const role = profile.role.trim()
    ? profile.role.trim().endsWith(".")
      ? ` ${profile.role.trim()}`
      : ` ${profile.role.trim()}.`
    : "";
  return `I'm ${profile.name}.${role} Ask me for anything in my area: I answer directly or start tasks in their own worktree, and report back when they finish.`;
}

export function validateWatchGateUrl(raw: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return "The watch gate URL is not a valid URL.";
  }
  if (parsed.protocol !== "https:") return "The watch gate URL must use https.";
  if (parsed.username || parsed.password)
    return "The watch gate URL cannot carry credentials.";
  return null;
}

export function watchGateConfigError(
  scheduleType: string,
  gate: Record<string, unknown> | null | undefined,
): string | null {
  if (!gate) return null;
  if (!SCHEDULE_TYPES.includes(scheduleType))
    return "A watch gate schedule must be interval, daily, weekdays, weekly, cron, or once; its first check only records a baseline.";
  const kind = str(gate.type) ?? "";
  if (kind === "url") {
    const url = str(gate.url);
    if (!url) return "The watch gate URL is not a valid URL.";
    return validateWatchGateUrl(url);
  }
  if (kind !== "pr-checks" && kind !== "branch-head")
    return `Unknown watch gate type: ${kind}`;
  return null;
}

function valueMs(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    const n = Math.floor(value);
    return n > 0 && n < 100_000_000_000 ? n * 1000 : n;
  }
  if (typeof value === "string" && value.trim()) {
    const n = Number(value);
    if (Number.isFinite(n)) return valueMs(n);
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function intervalMs(schedule: Record<string, unknown>): number {
  const rawMs = finiteNumber(schedule.intervalMs) ?? finiteNumber(schedule.everyMs);
  if (rawMs !== undefined) return Math.max(10_000, rawMs);
  const mins =
    finiteNumber(schedule.minutes) ??
    finiteNumber(schedule.intervalMinutes) ??
    finiteNumber(schedule.every) ??
    30;
  return Math.max(0.2, mins) * 60_000;
}

function parseHhmm(schedule: Record<string, unknown>): [number, number] {
  const raw = str(schedule.time) ?? "09:00";
  const [hRaw, mRaw] = raw.split(":");
  const h = Number.parseInt(hRaw ?? "", 10);
  const m = Number.parseInt(mRaw ?? "", 10);
  return [
    Number.isFinite(h) ? Math.min(23, Math.max(0, h)) : 9,
    Number.isFinite(m) ? Math.min(59, Math.max(0, m)) : 0,
  ];
}

function weekdayNum(value: string): number | undefined {
  switch (value.trim().toLowerCase()) {
    case "sun":
    case "sunday":
    case "0":
      return 0;
    case "mon":
    case "monday":
    case "1":
      return 1;
    case "tue":
    case "tues":
    case "tuesday":
    case "2":
      return 2;
    case "wed":
    case "wednesday":
    case "3":
      return 3;
    case "thu":
    case "thur":
    case "thurs":
    case "thursday":
    case "4":
      return 4;
    case "fri":
    case "friday":
    case "5":
      return 5;
    case "sat":
    case "saturday":
    case "6":
      return 6;
    default:
      return undefined;
  }
}

function weekdayValue(value: unknown): number | undefined {
  if (typeof value === "string") return weekdayNum(value);
  if (typeof value === "number" && Number.isFinite(value))
    return Math.floor(value) % 7;
  return undefined;
}

function allowedWeekdays(
  scheduleType: string,
  schedule: Record<string, unknown>,
): number[] {
  if (Array.isArray(schedule.days)) {
    const days = schedule.days
      .map(weekdayValue)
      .filter((d): d is number => d !== undefined);
    if (days.length) return days;
  }
  if (scheduleType === "weekdays") return [1, 2, 3, 4, 5];
  if (scheduleType === "weekly")
    return [weekdayValue(schedule.day) ?? weekdayValue(schedule.weekday) ?? 1];
  return [0, 1, 2, 3, 4, 5, 6];
}

function onceTargetMs(schedule: Record<string, unknown>, nowMs: number): number {
  for (const key of ["at", "runAt", "timestamp"]) {
    const ms = valueMs(schedule[key]);
    if (ms !== undefined) return ms;
  }
  const mins = finiteNumber(schedule.minutes) ?? finiteNumber(schedule.inMinutes);
  if (mins !== undefined) return nowMs + Math.max(0, mins) * 60_000;
  return nowMs;
}

function cronFieldMatches(
  spec: string,
  value: number,
  min: number,
  max: number,
): boolean {
  for (const rawPart of spec.split(",")) {
    const part = rawPart.trim();
    if (!part) continue;
    const slash = part.indexOf("/");
    const base = slash >= 0 ? part.slice(0, slash) : part;
    const step = slash >= 0 ? Math.max(1, Number.parseInt(part.slice(slash + 1), 10) || 1) : 1;
    if (base === "*") {
      if ((value - min) % step === 0) return true;
      continue;
    }
    const dash = base.indexOf("-");
    if (dash >= 0) {
      const lo = Number.parseInt(base.slice(0, dash), 10);
      const hi = Number.parseInt(base.slice(dash + 1), 10);
      if (
        Number.isFinite(lo) &&
        Number.isFinite(hi) &&
        value >= lo &&
        value <= hi &&
        (value - lo) % step === 0
      )
        return true;
      continue;
    }
    const n = Number.parseInt(base, 10);
    if (!Number.isFinite(n)) continue;
    if (slash >= 0) {
      if (value >= n && value <= max && (value - n) % step === 0) return true;
    } else if (n === value) {
      return true;
    }
  }
  return false;
}

function cronNext(schedule: Record<string, unknown>, nowMs: number): number | undefined {
  const expr = str(schedule.expr) ?? str(schedule.cron);
  if (!expr) return undefined;
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) return undefined;
  const startMinute = Math.floor(nowMs / 60_000) * 60_000 + 60_000;
  for (let step = 0; step < 8 * 24 * 60; step++) {
    const candidate = startMinute + step * 60_000;
    const dt = new Date(candidate);
    const dow = dt.getDay();
    if (
      cronFieldMatches(fields[0]!, dt.getMinutes(), 0, 59) &&
      cronFieldMatches(fields[1]!, dt.getHours(), 0, 23) &&
      cronFieldMatches(fields[2]!, dt.getDate(), 1, 31) &&
      cronFieldMatches(fields[3]!, dt.getMonth() + 1, 1, 12) &&
      (cronFieldMatches(fields[4]!, dow, 0, 6) ||
        (dow === 0 && cronFieldMatches(fields[4]!, 7, 0, 7)))
    ) {
      return candidate;
    }
  }
  return undefined;
}

export function nextWatchRunAfter(
  schedule: Record<string, unknown>,
  nowMs: number,
): number | undefined {
  const kind = str(schedule.type) ?? "interval";
  if (kind === "once") return undefined;
  if (kind === "interval") return nowMs + intervalMs(schedule);
  if (kind === "cron") return cronNext(schedule, nowMs);
  if (kind === "daily" || kind === "weekdays" || kind === "weekly") {
    const [h, m] = parseHhmm(schedule);
    const allowed = allowedWeekdays(kind, schedule);
    const start = new Date(nowMs);
    start.setHours(0, 0, 0, 0);
    for (let offset = 0; offset <= 8; offset++) {
      const day = new Date(start);
      day.setDate(start.getDate() + offset);
      if (!allowed.includes(day.getDay())) continue;
      day.setHours(h, m, 0, 0);
      if (day.getTime() > nowMs) return day.getTime();
    }
    return undefined;
  }
  return undefined;
}

export function initialWatchNextRunAt(
  schedule: Record<string, unknown>,
  nowMs: number,
): number | undefined {
  const kind = str(schedule.type) ?? "interval";
  if (kind === "once") return Math.max(onceTargetMs(schedule, nowMs), nowMs);
  if (kind === "interval")
    return nowMs + (schedule.immediate === false ? intervalMs(schedule) : 0);
  return nextWatchRunAfter(schedule, nowMs);
}

function cleanCommandText(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > RULE_COMMAND_MAX) return undefined;
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return undefined;
  return trimmed;
}

function valueIsSet(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  if (typeof value === "string") return value.trim().length > 0;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  return false;
}

function safeCommandArgsObject(value: unknown): string | undefined {
  const obj = asRecord(value);
  if (!obj) return undefined;
  if (
    valueIsSet(obj.dangerouslyDisableSandbox) ||
    valueIsSet(obj.networkApprovalContext) ||
    valueIsSet(obj.additionalPermissions) ||
    valueIsSet(obj.proposedNetworkPolicyAmendments)
  )
    return undefined;
  const toolName = str(obj.toolName);
  if (toolName !== undefined && toolName !== "Bash") return undefined;
  return cleanCommandText(str(obj.command) ?? "");
}

const SHELL_KINDS = new Set([
  "execute",
  "command_execution",
  "shell",
  "bash",
  "command",
]);

export function commandFromApprovalBlock(
  block: Block,
  requestId: number,
): string | undefined {
  const approval = block.approval as
    | { requestId?: number; decided?: unknown }
    | undefined;
  if (!approval || Number(approval.requestId) !== requestId) return undefined;
  if (approval.decided !== undefined && approval.decided !== null) return undefined;
  const tool = block.tool as
    | { kind?: string; title?: string; detail?: string; command?: string }
    | undefined;
  const kind = tool?.kind?.trim();
  if (kind && !SHELL_KINDS.has(kind)) return undefined;
  const name = str((tool as Record<string, unknown> | undefined)?.name) ?? tool?.title;
  if (
    name &&
    ["Edit", "Write", "MultiEdit", "NotebookEdit", "Read", "Glob", "Grep", "WebFetch", "WebSearch"].includes(name)
  )
    return undefined;
  const detail = tool?.detail?.trim();
  if (detail) {
    try {
      const parsed: unknown = JSON.parse(detail);
      return typeof parsed === "string"
        ? cleanCommandText(parsed)
        : safeCommandArgsObject(parsed);
    } catch {
      return cleanCommandText(detail);
    }
  }
  const cmd = tool?.command && cleanCommandText(tool.command);
  if (cmd) return cmd;
  return cleanCommandText(block.text);
}

export function deriveHostTeammateStatus(
  stored: TeammateStatus,
  session: { status?: string; session: { busy?: boolean; pendingQuestion?: unknown; blocks: Block[] } } | undefined,
): TeammateStatus {
  const running = session?.status === "running" || session?.session.busy === true;
  const waiting = Boolean(
    session &&
      (session.session.pendingQuestion ||
        session.session.blocks.some((b) => b.approval && !b.approval.decided)),
  );
  if (running) return waiting ? "waiting" : "working";
  if (stored === "paused") return "paused";
  if (waiting) return "waiting";
  return stored === "working" ? "idle" : stored;
}

function slugFragment(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return (cleaned || randomUUID()).slice(0, 40);
}

function conflictMessage(currentRevision: number, profile: TeammateProfile): string {
  return JSON.stringify({
    code: "conflict",
    currentRevision,
    profile,
  });
}

export class HostTeammatesService {
  private closed = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private reconciling = false;

  constructor(
    private readonly engine: HostEngine,
    private readonly availableProviders: readonly RemoteProvider[],
    options: { autoStart?: boolean } = {},
  ) {
    engine.store.db.exec(`
      CREATE TABLE IF NOT EXISTS teammate_profiles (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        session_id TEXT NOT NULL,
        request_id TEXT,
        status TEXT NOT NULL DEFAULT 'idle',
        revision INTEGER NOT NULL DEFAULT 1,
        read_at INTEGER,
        marked_unread INTEGER NOT NULL DEFAULT 0,
        json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS teammate_profiles_main
        ON teammate_profiles(kind) WHERE kind = 'main';
      CREATE INDEX IF NOT EXISTS teammate_profiles_request
        ON teammate_profiles(request_id);
      CREATE TABLE IF NOT EXISTS teammate_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        recap_mode TEXT NOT NULL DEFAULT 'request',
        control_without_asking INTEGER NOT NULL DEFAULT 1,
        merge_proof_enabled INTEGER NOT NULL DEFAULT 0,
        max_parallel_tasks INTEGER NOT NULL DEFAULT 8,
        floating_tray_enabled INTEGER NOT NULL DEFAULT 1,
        legacy_imported INTEGER NOT NULL DEFAULT 0
      );
      INSERT OR IGNORE INTO teammate_settings (id) VALUES (1);
      CREATE TABLE IF NOT EXISTS teammate_watches (
        watch_id TEXT PRIMARY KEY,
        teammate_id TEXT NOT NULL,
        enabled INTEGER NOT NULL,
        next_run_at INTEGER,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS teammate_cards (
        card_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        resolved_at INTEGER,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS teammate_rules (
        teammate_id TEXT NOT NULL,
        command TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (teammate_id, command)
      );
      CREATE TABLE IF NOT EXISTS teammate_delegations (
        delegation_id TEXT PRIMARY KEY,
        to_session_id TEXT NOT NULL,
        state TEXT NOT NULL,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS teammate_tasks (
        task_id TEXT PRIMARY KEY,
        teammate_id TEXT NOT NULL,
        worker_session_id TEXT,
        state TEXT NOT NULL,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS teammate_reactions (
        session_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        emoji TEXT NOT NULL,
        actor TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (session_id, message_id, emoji, actor)
      );
    `);
    if (options.autoStart !== false) {
      this.timer = setInterval(() => {
        void this.reconcileDelegations().catch(() => undefined);
      }, RECONCILE_INTERVAL_MS);
      this.timer.unref?.();
    }
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private rowToProfile(row: ProfileRow): TeammateProfile {
    const base = JSON.parse(row.json) as TeammateProfile;
    return {
      ...base,
      id: row.id,
      kind: row.kind === "main" ? "main" : "specialist",
      sessionId: row.session_id,
      status: (STATUSES.includes(row.status as TeammateStatus)
        ? row.status
        : "idle") as TeammateStatus,
      revision: row.revision,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      ...(row.read_at !== null ? { readAt: row.read_at } : { readAt: undefined }),
      markedUnread: row.marked_unread === 1,
      rules: this.rulesFor(row.id),
    };
  }

  private loadProfileRow(id: string): ProfileRow | undefined {
    return this.engine.store.db
      .prepare("SELECT * FROM teammate_profiles WHERE id=?")
      .get(id) as unknown as ProfileRow | undefined;
  }

  private getProfileOrThrow(id: string): TeammateProfile {
    const row = this.loadProfileRow(id);
    if (!row) throw new Error(`Teammate not found: ${id}`);
    return this.rowToProfile(row);
  }

  private rulesFor(teammateId: string): ApprovalRule[] {
    const rows = this.engine.store.db
      .prepare(
        "SELECT command, created_at FROM teammate_rules WHERE teammate_id=? ORDER BY created_at ASC, command ASC",
      )
      .all(teammateId) as unknown as { command: string; created_at: number }[];
    return rows.map((r) => ({ command: r.command, createdAt: r.created_at }));
  }

  private settings(): TeammateSettings {
    const row = this.engine.store.db
      .prepare("SELECT * FROM teammate_settings WHERE id=1")
      .get() as unknown as SettingsRow;
    return {
      recapMode: row.recap_mode === "task" ? "task" : "request",
      controlWithoutAsking: row.control_without_asking !== 0,
      mergeProofEnabled: row.merge_proof_enabled !== 0,
      maxParallelTasks: Math.min(12, Math.max(1, row.max_parallel_tasks)),
      floatingTrayEnabled: row.floating_tray_enabled !== 0,
    };
  }

  updateSettings(patch: UpdateTeammateSettingsInput): TeammateSettings {
    const current = this.settings();
    if (
      patch.recapMode !== undefined &&
      patch.recapMode !== "request" &&
      patch.recapMode !== "task"
    )
      throw new Error("Invalid recap mode");
    for (const key of [
      "controlWithoutAsking",
      "mergeProofEnabled",
      "floatingTrayEnabled",
    ] as const) {
      if (patch[key] !== undefined && typeof patch[key] !== "boolean")
        throw new Error(`Invalid ${key}`);
    }
    if (
      patch.maxParallelTasks !== undefined &&
      (!Number.isInteger(patch.maxParallelTasks) ||
        patch.maxParallelTasks < 1 ||
        patch.maxParallelTasks > 12)
    )
      throw new Error("Parallel tasks must be between 1 and 12");
    const next: TeammateSettings = {
      recapMode: patch.recapMode ?? current.recapMode,
      controlWithoutAsking: patch.controlWithoutAsking ?? current.controlWithoutAsking,
      mergeProofEnabled: patch.mergeProofEnabled ?? current.mergeProofEnabled,
      maxParallelTasks: patch.maxParallelTasks ?? current.maxParallelTasks,
      floatingTrayEnabled: patch.floatingTrayEnabled ?? current.floatingTrayEnabled,
    };
    this.engine.store.db
      .prepare(
        "UPDATE teammate_settings SET recap_mode=?, control_without_asking=?, merge_proof_enabled=?, max_parallel_tasks=?, floating_tray_enabled=? WHERE id=1",
      )
      .run(
        next.recapMode,
        next.controlWithoutAsking ? 1 : 0,
        next.mergeProofEnabled ? 1 : 0,
        next.maxParallelTasks,
        next.floatingTrayEnabled ? 1 : 0,
      );
    return next;
  }

  private listCards(): TeammateCard[] {
    return this.engine.store.db
      .prepare("SELECT json FROM teammate_cards ORDER BY rowid ASC")
      .all()
      .map((r) => JSON.parse(String((r as { json: string }).json)) as TeammateCard)
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  private getCardOrThrow(cardId: string): TeammateCard {
    const row = this.engine.store.db
      .prepare("SELECT json FROM teammate_cards WHERE card_id=?")
      .get(cardId) as unknown as { json: string } | undefined;
    if (!row) throw new Error(`Card not found: ${cardId}`);
    return JSON.parse(row.json) as TeammateCard;
  }

  private saveCard(card: TeammateCard): TeammateCard {
    this.engine.store.db
      .prepare(
        `INSERT INTO teammate_cards (card_id, session_id, kind, resolved_at, json)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(card_id) DO UPDATE SET session_id=excluded.session_id, kind=excluded.kind, resolved_at=excluded.resolved_at, json=excluded.json`,
      )
      .run(
        card.cardId,
        card.sessionId,
        card.kind,
        card.resolvedAt ?? null,
        JSON.stringify(card),
      );
    return card;
  }

  private saveDelegation(delegation: TeammateDelegation): TeammateDelegation {
    this.engine.store.db
      .prepare(
        `INSERT INTO teammate_delegations (delegation_id, to_session_id, state, json)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(delegation_id) DO UPDATE SET to_session_id=excluded.to_session_id, state=excluded.state, json=excluded.json`,
      )
      .run(
        delegation.delegationId,
        delegation.toSessionId,
        delegation.state,
        JSON.stringify(delegation),
      );
    return delegation;
  }

  private saveTask(task: TeammateTask): TeammateTask {
    this.engine.store.db
      .prepare(
        `INSERT INTO teammate_tasks (task_id, teammate_id, worker_session_id, state, json)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(task_id) DO UPDATE SET teammate_id=excluded.teammate_id, worker_session_id=excluded.worker_session_id, state=excluded.state, json=excluded.json`,
      )
      .run(
        task.taskId,
        task.teammateId,
        task.workerSessionId ?? null,
        task.state,
        JSON.stringify(task),
      );
    return task;
  }

  snapshot(): HostTeammatesSnapshot {
    const db = this.engine.store.db;
    const profileRows = db
      .prepare("SELECT * FROM teammate_profiles ORDER BY created_at ASC")
      .all() as unknown as ProfileRow[];
    const profiles = profileRows
      .map((row) => this.rowToProfile(row))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.createdAt - b.createdAt);

    const hostSessions = new Map(
      this.engine.store.sessions().map((s) => [s.session.id, s]),
    );
    const hostProjects = new Map(
      this.engine.store.projects().map((p) => [p.id, p]),
    );
    const sessionCwds: Record<string, string> = {};
    const sessionProjects: HostTeammatesSnapshot["sessionProjects"] = {};
    for (const profile of profiles) {
      const session = hostSessions.get(profile.sessionId);
      const status = deriveHostTeammateStatus(profile.status, session);
      profile.status = status;
      if (session) {
        sessionCwds[session.session.id] = session.session.cwd;
        const project = hostProjects.get(session.projectId);
        if (project)
          sessionProjects[session.session.id] = {
            projectId: project.id,
            cwd: project.cwd,
            name: project.name,
          };
      }
    }
    for (const row of db
      .prepare("SELECT worker_session_id FROM teammate_tasks WHERE worker_session_id IS NOT NULL")
      .all() as unknown as { worker_session_id: string }[]) {
      const session = hostSessions.get(row.worker_session_id);
      if (session && !sessionCwds[row.worker_session_id]) {
        sessionCwds[row.worker_session_id] = session.session.cwd;
        const project = hostProjects.get(session.projectId);
        if (project)
          sessionProjects[row.worker_session_id] = {
            projectId: project.id,
            cwd: project.cwd,
            name: project.name,
          };
      }
    }

    const watches = (
      db.prepare("SELECT json FROM teammate_watches").all() as unknown as {
        json: string;
      }[]
    ).map((r) => JSON.parse(r.json) as TeammateWatch);
    const delegations = (
      db
        .prepare("SELECT json FROM teammate_delegations")
        .all() as unknown as { json: string }[]
    ).map((r) => JSON.parse(r.json) as TeammateDelegation);
    const tasks = (
      db
        .prepare("SELECT json FROM teammate_tasks")
        .all() as unknown as { json: string }[]
    ).map((r) => JSON.parse(r.json) as TeammateTask);
    const reactions = (
      db
        .prepare(
          "SELECT session_id, message_id, emoji, actor, created_at FROM teammate_reactions",
        )
        .all() as unknown as {
        session_id: string;
        message_id: string;
        emoji: string;
        actor: string;
        created_at: number;
      }[]
    ).map((r) => ({
      sessionId: r.session_id,
      messageId: r.message_id,
      emoji: r.emoji,
      actor: (r.actor === "teammate" ? "teammate" : "user") as "user" | "teammate",
      createdAt: r.created_at,
    }));
    const settingsRow = db
      .prepare("SELECT legacy_imported FROM teammate_settings WHERE id=1")
      .get() as unknown as { legacy_imported: number };

    return {
      profiles,
      settings: this.settings(),
      delegations,
      tasks,
      cards: this.listCards(),
      reactions,
      watches,
      legacyImported: settingsRow.legacy_imported !== 0,
      fetchedAt: Date.now(),
      sessionCwds,
      sessionProjects,
    };
  }

  ensureMain(): TeammateProfile {
    const existing = this.engine.store.db
      .prepare("SELECT * FROM teammate_profiles WHERE kind='main' LIMIT 1")
      .get() as unknown as ProfileRow | undefined;
    if (existing) return this.rowToProfile(existing);
    return this.createProfile({
      kind: "main",
      name: TEAMMATE_MAIN_NAME,
      role: TEAMMATE_MAIN_ROLE,
      mascot: { shape: "vibegrid", color: "#2b2a30" },
      scope: { projects: "all", paths: [] },
      pinned: true,
      autonomy: "auto",
    });
  }

  private validateFields(
    name: string,
    role: string,
    instructions: string,
    mascot: TeammateMascot,
    scope: TeammateScope,
    skills: PinnedSkill[],
  ): void {
    const nameLen = [...name.trim()].length;
    if (nameLen === 0 || nameLen > NAME_MAX)
      throw new Error(`Name must be 1..${NAME_MAX} characters`);
    if ([...role].length > ROLE_MAX)
      throw new Error(`Role must be at most ${ROLE_MAX} characters`);
    if ([...instructions].length > INSTRUCTIONS_MAX)
      throw new Error(
        `Instructions must be at most ${INSTRUCTIONS_MAX} characters`,
      );
    if (!MASCOT_SHAPES.includes(mascot.shape))
      throw new Error(`Unknown mascot shape: ${String(mascot.shape)}`);
    if (!/^#[0-9a-fA-F]{6}$/.test(mascot.color))
      throw new Error("Mascot color must be a #RRGGBB hex value");
    if (!scope || (scope.projects !== "all" && !Array.isArray(scope.projects)))
      throw new Error("Scope projects must be 'all' or a list of paths");
    if (!Array.isArray(scope.paths) || scope.paths.length > SCOPE_PATHS_MAX)
      throw new Error(`Scope allows at most ${SCOPE_PATHS_MAX} folder globs`);
    for (const glob of scope.paths) {
      const trimmed = String(glob).trim();
      if (!trimmed || [...trimmed].length > PATH_GLOB_MAX)
        throw new Error(
          `Each folder glob must be 1..${PATH_GLOB_MAX} characters`,
        );
      if (trimmed.startsWith("/") || trimmed.includes(".."))
        throw new Error(`Folder globs must be relative paths: ${trimmed}`);
    }
    if (!Array.isArray(skills) || skills.length > PINNED_SKILLS_MAX)
      throw new Error(`At most ${PINNED_SKILLS_MAX} pinned skills are allowed`);
  }

  create(input: CreateTeammateInput): TeammateProfile {
    if (!input || typeof input !== "object")
      throw new Error("Invalid teammate input");
    return this.createProfile(input);
  }

  private createProfile(input: CreateTeammateInput): TeammateProfile {
    const db = this.engine.store.db;
    const requestId = input.requestId?.trim();
    if (requestId) {
      const existing = db
        .prepare("SELECT * FROM teammate_profiles WHERE request_id=? LIMIT 1")
        .get(requestId) as unknown as ProfileRow | undefined;
      if (existing) return this.rowToProfile(existing);
    }
    const kind = input.kind === "main" ? "main" : "specialist";
    if (kind === "main") {
      const main = db
        .prepare("SELECT * FROM teammate_profiles WHERE kind='main' LIMIT 1")
        .get() as unknown as ProfileRow | undefined;
      if (main) return this.rowToProfile(main);
    }
    const id = input.id?.trim() || randomUUID();
    if (!/^[A-Za-z0-9-]{1,64}$/.test(id))
      throw new Error("Teammate id may only use letters, digits and hyphens");
    if (this.loadProfileRow(id))
      throw new Error(`Teammate already exists: ${id}`);

    const name =
      kind === "main"
        ? input.name?.trim() || TEAMMATE_MAIN_NAME
        : (input.name ?? "").trim();
    const role =
      kind === "main"
        ? input.role?.trim() || TEAMMATE_MAIN_ROLE
        : (input.role ?? "").trim();
    const mascot: TeammateMascot =
      input.mascot ??
      (kind === "main"
        ? { shape: "vibegrid", color: "#2b2a30" }
        : mascotForIndex(this.specialistCount()));
    const scope: TeammateScope =
      kind === "main"
        ? { projects: "all", paths: [] }
        : (input.scope ?? { projects: "all", paths: [] });
    const instructions = input.instructions ?? "";
    const skills = input.pinnedSkills ?? [];
    this.validateFields(name, role, instructions, mascot, scope, skills);

    const autonomy: TeammateAutonomy = input.autonomy === "ask" ? "ask" : "auto";
    const pinned = input.pinned ?? kind === "main";
    const now = Date.now();
    const profile: TeammateProfile = {
      id,
      kind,
      name,
      role,
      mascot,
      scope,
      chatModelSelection: {
        harness: input.chatHarness?.trim() || "claude",
        model: input.chatModel ?? "",
        ...(input.chatModelSettings
          ? { modelSettings: input.chatModelSettings }
          : {}),
      },
      ...(input.taskHarness?.trim() && input.taskModel
        ? {
            taskModelSelection: {
              harness: input.taskHarness.trim(),
              model: input.taskModel,
              ...(input.taskModelSettings
                ? { modelSettings: input.taskModelSettings }
                : {}),
            },
          }
        : {}),
      autonomy,
      pinnedSkills: skills,
      pinned,
      sessionId: "",
      status: "idle",
      revision: 1,
      createdAt: now,
      updatedAt: now,
      instructions,
      memory: "",
      ...(requestId ? { requestId } : {}),
      rules: [],
    };

    const sessionId = this.createHostSessionForProfile(profile);
    profile.sessionId = sessionId;
    db.prepare(
      `INSERT INTO teammate_profiles
        (id, kind, session_id, request_id, status, revision, read_at, marked_unread, json, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'idle', 1, NULL, 0, ?, ?, ?)`,
    ).run(
      profile.id,
      profile.kind,
      profile.sessionId,
      requestId ?? null,
      JSON.stringify(profile),
      profile.createdAt,
      profile.updatedAt,
    );
    return this.getProfileOrThrow(profile.id);
  }

  private specialistCount(): number {
    const row = this.engine.store.db
      .prepare(
        "SELECT COUNT(*) AS count FROM teammate_profiles WHERE kind='specialist'",
      )
      .get() as unknown as { count: number };
    return row.count;
  }

  private projectIdForScope(scope: TeammateScope): string | undefined {
    if (!Array.isArray(scope.projects) || !scope.projects.length) return undefined;
    const first = scope.projects[0]!;
    const project = this.engine.store
      .projects()
      .find((p) => p.cwd === first || p.id === first);
    return project?.id;
  }

  private createHostSessionForProfile(profile: TeammateProfile): string {
    const settings = this.engine.store.settings();
    const preferredHarness = profile.chatModelSelection.harness.trim();
    const orderedHarnesses = [
      preferredHarness,
      settings.defaultProvider ?? "",
      ...this.availableProviders,
      "codex",
      "claude",
    ].filter((h, i, arr): h is RemoteProvider =>
      isRemoteProvider(h) && arr.indexOf(h) === i,
    );
    const projectId = this.projectIdForScope(profile.scope);
    let lastError: unknown;
    for (const harness of orderedHarnesses) {
      if (
        this.availableProviders.length > 0 &&
        !this.availableProviders.includes(harness) &&
        harness !== preferredHarness
      )
        continue;
      const preferredModel =
        harness === preferredHarness
          ? profile.chatModelSelection.model.trim()
          : settings.defaultModel?.trim() || "";
      const model =
        preferredModel ||
        settings.defaultModel?.trim() ||
        resolveModel(harness, undefined)?.id ||
        "";
      if (!model) continue;
      try {
        const receipt = this.engine.command({
          type: "create",
          commandId: `teammate-create-${profile.id}-${randomUUID()}`,
          ...(projectId ? { projectId } : {}),
          harness,
          model,
          ...(harness === preferredHarness &&
          profile.chatModelSelection.modelSettings
            ? { modelSettings: profile.chatModelSelection.modelSettings }
            : {}),
          runtimeMode: "auto",
        });
        const now = Date.now();
        const blockId = `teammate-greeting-${profile.id}`;
        this.engine.store.transaction(() => {
          const current = this.engine.store.session(receipt.sessionId);
          const blocks = current.session.blocks.some((b) => b.id === blockId)
            ? current.session.blocks
            : [
                ...current.session.blocks,
                {
                  id: blockId,
                  role: "assistant" as const,
                  text: greetingText(profile),
                  startedAt: now,
                  sentAt: now,
                },
              ];
          this.engine.store.save(
            {
              ...current,
              revision: current.revision + 1,
              updatedAt: now,
              session: {
                ...current.session,
                title: profile.name,
                blocks,
              },
            },
            { type: "teammate-greeting", profileId: profile.id },
          );
        });
        return receipt.sessionId;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new Error("Could not create a session for this teammate on the host");
  }

  createMany(inputs: CreateTeammateInput[]): TeammateProfile[] {
    if (!Array.isArray(inputs))
      throw new Error("Teammate batch must be a list");
    if (inputs.length > 16)
      throw new Error("Cannot create more than 16 teammates in one batch");
    return inputs.map((input) => this.createProfile(input));
  }

  update(
    id: string,
    patch: UpdateTeammateInput,
    expectedRevision?: number,
  ): TeammateProfile {
    const current = this.getProfileOrThrow(id);
    const revision = expectedRevision ?? current.revision;
    if (current.revision !== revision)
      throw new Error(conflictMessage(current.revision, current));
    if (current.kind === "main" && patch.scope) {
      if (
        patch.scope.projects !== "all" ||
        !Array.isArray(patch.scope.paths) ||
        patch.scope.paths.length > 0
      )
        throw new Error("The main coordinator keeps all-project scope");
    }
    const name = patch.name !== undefined ? patch.name.trim() : current.name;
    const role = patch.role !== undefined ? patch.role.trim() : current.role;
    const mascot = patch.mascot ?? current.mascot;
    const scope = patch.scope ?? current.scope;
    const instructions =
      patch.instructions !== undefined
        ? patch.instructions
        : current.instructions;
    const pinnedSkills = patch.pinnedSkills ?? current.pinnedSkills;
    this.validateFields(name, role, instructions, mascot, scope, pinnedSkills);
    if (patch.status !== undefined && !STATUSES.includes(patch.status))
      throw new Error(`Invalid teammate status: ${patch.status}`);

    const now = Date.now();
    const chatSettings = patch.clearChatModelSettings
      ? undefined
      : patch.chatModelSettings !== undefined
        ? patch.chatModelSettings
        : current.chatModelSelection.modelSettings;
    const nextChat: TeammateProfile["chatModelSelection"] = {
      harness:
        patch.chatHarness !== undefined
          ? patch.chatHarness.trim()
          : current.chatModelSelection.harness,
      model:
        patch.chatModel !== undefined
          ? patch.chatModel
          : current.chatModelSelection.model,
      ...(chatSettings ? { modelSettings: chatSettings } : {}),
    };
    let taskModel = current.taskModelSelection;
    if (patch.clearTaskModel) taskModel = undefined;
    else if (patch.taskHarness !== undefined || patch.taskModel !== undefined) {
      const harness =
        patch.taskHarness ?? taskModel?.harness ?? nextChat.harness;
      taskModel = {
        harness,
        model: patch.taskModel ?? taskModel?.model ?? nextChat.model,
        ...(patch.taskModelSettings !== undefined
          ? { modelSettings: patch.taskModelSettings }
          : taskModel?.modelSettings
            ? { modelSettings: taskModel.modelSettings }
            : {}),
      };
    }

    const updated: TeammateProfile = {
      ...current,
      name,
      role,
      mascot,
      scope,
      instructions,
      pinnedSkills,
      chatModelSelection: nextChat,
      ...(taskModel ? { taskModelSelection: taskModel } : {}),
      autonomy:
        patch.autonomy !== undefined ? patch.autonomy : current.autonomy,
      pinned: patch.pinned ?? current.pinned,
      status: patch.status ?? current.status,
      revision: current.revision + 1,
      updatedAt: now,
    };
    this.persistProfile(updated);

    if (updated.name !== current.name) {
      try {
        const hostSession = this.engine.store.session(updated.sessionId);
        if (hostSession.session.title === current.name)
          this.engine.updateSession(updated.sessionId, { title: updated.name });
      } catch {
      }
    }
    if (patch.status === "paused" && current.status !== "paused") {
      this.cancelTurn(updated.sessionId);
    }
    return this.getProfileOrThrow(id);
  }

  private persistProfile(profile: TeammateProfile): void {
    const db = this.engine.store.db;
    const clean: Record<string, unknown> = { ...profile };
    delete clean.rules;
    delete clean.readAt;
    delete clean.markedUnread;
    db.prepare(
      `UPDATE teammate_profiles SET session_id=?, status=?, revision=?, json=?, updated_at=? WHERE id=?`,
    ).run(
      profile.sessionId,
      profile.status,
      profile.revision,
      JSON.stringify(clean),
      profile.updatedAt,
      profile.id,
    );
  }

  private cancelTurn(sessionId: string): void {
    try {
      const value = this.engine.store.session(sessionId);
      if (value.status === "running" && value.runId)
        this.engine.command({
          type: "cancel",
          commandId: `teammate-cancel-${randomUUID()}`,
          sessionId,
          runId: value.runId,
        });
    } catch {
    }
  }

  setStatus(id: string, status: TeammateStatus): void {
    if (!STATUSES.includes(status))
      throw new Error(`Invalid teammate status: ${status}`);
    const row = this.loadProfileRow(id);
    if (!row) throw new Error(`Teammate not found: ${id}`);
    this.engine.store.db
      .prepare("UPDATE teammate_profiles SET status=?, updated_at=? WHERE id=?")
      .run(status, Date.now(), id);
    if (status === "paused") this.cancelTurn(row.session_id);
  }

  markRead(teammateId: string, readAt?: number, markedUnread?: boolean): void {
    if (!this.loadProfileRow(teammateId))
      throw new Error(`Teammate not found: ${teammateId}`);
    const at =
      typeof readAt === "number" && Number.isFinite(readAt)
        ? Math.floor(readAt)
        : Date.now();
    this.engine.store.db
      .prepare(
        "UPDATE teammate_profiles SET read_at=?, marked_unread=? WHERE id=?",
      )
      .run(at, markedUnread === true ? 1 : 0, teammateId);
  }

  remove(id: string): void {
    const row = this.loadProfileRow(id);
    if (!row) return;
    if (row.kind === "main")
      throw new Error("The main coordinator cannot be removed");
    const now = Date.now();
    const tasks = (
      this.engine.store.db
        .prepare("SELECT json FROM teammate_tasks WHERE teammate_id=?")
        .all(id) as unknown as { json: string }[]
    ).map((r) => JSON.parse(r.json) as TeammateTask);
    const sessionIds = new Set<string>([row.session_id]);
    for (const task of tasks) {
      if (
        task.workerSessionId &&
        ["queued", "starting", "working", "waiting"].includes(task.state)
      )
        sessionIds.add(task.workerSessionId);
      this.saveTask({
        ...task,
        state: "cancelled",
        stoppedByUser: true,
        queueReason: undefined,
        revision: task.revision + 1,
        updatedAt: now,
      });
    }
    const delegations = (
      this.engine.store.db
        .prepare(
          "SELECT json FROM teammate_delegations WHERE json LIKE ?",
        )
        .all(`%${id}%`) as unknown as { json: string }[]
    )
      .map((r) => JSON.parse(r.json) as TeammateDelegation)
      .filter(
        (d) =>
          (d.fromTeammateId === id || d.toTeammateId === id) &&
          !["completed", "failed", "cancelled"].includes(d.state),
      );
    for (const d of delegations)
      this.saveDelegation({
        ...d,
        state: "cancelled",
        settledAt: d.settledAt ?? now,
        updatedAt: now,
      });

    this.engine.store.db
      .prepare("DELETE FROM teammate_profiles WHERE id=?")
      .run(id);
    for (const table of ["teammate_rules", "teammate_watches"]) {
      this.engine.store.db
        .prepare(`DELETE FROM ${table} WHERE teammate_id=?`)
        .run(id);
    }
    for (const sessionId of sessionIds) this.cancelTurn(sessionId);
  }

  stopAll(): { delegations: number; tasks: number } {
    const now = Date.now();
    const db = this.engine.store.db;
    const delegations = (
      db.prepare("SELECT json FROM teammate_delegations").all() as unknown as {
        json: string;
      }[]
    ).map((r) => JSON.parse(r.json) as TeammateDelegation);
    let delegationCount = 0;
    for (const d of delegations) {
      if (!["completed", "failed", "cancelled"].includes(d.state)) {
        this.saveDelegation({
          ...d,
          state: "cancelled",
          settledAt: d.settledAt ?? now,
          resultSummary: d.resultSummary ?? "Stopped by Stop all",
          updatedAt: now,
        });
        delegationCount++;
      }
    }
    const tasks = (
      db.prepare("SELECT json FROM teammate_tasks").all() as unknown as {
        json: string;
      }[]
    ).map((r) => JSON.parse(r.json) as TeammateTask);
    let taskCount = 0;
    const toStop = new Set<string>();
    for (const t of tasks) {
      if (["queued", "starting", "working", "waiting"].includes(t.state)) {
        this.saveTask({
          ...t,
          state: "cancelled",
          stoppedByUser: true,
          queueReason: undefined,
          revision: t.revision + 1,
          updatedAt: now,
        });
        taskCount++;
        if (t.workerSessionId) toStop.add(t.workerSessionId);
      }
    }
    const profiles = db
      .prepare("SELECT session_id FROM teammate_profiles")
      .all() as unknown as { session_id: string }[];
    for (const p of profiles) toStop.add(p.session_id);
    db.prepare(
      "UPDATE teammate_profiles SET status='idle', updated_at=?",
    ).run(now);
    for (const sessionId of toStop) this.cancelTurn(sessionId);
    return { delegations: delegationCount, tasks: taskCount };
  }

  ensureSession(idOrTeammateId: string): HostTeammateSessionTarget {
    const id = String(idOrTeammateId ?? "").trim();
    if (!id) throw new Error("A teammate id is required");
    const profile = this.getProfileOrThrow(id);
    let sessionId = profile.sessionId;
    let hostSession;
    try {
      hostSession = sessionId
        ? this.engine.store.session(sessionId)
        : undefined;
    } catch {
      hostSession = undefined;
    }
    if (!hostSession) {
      sessionId = this.createHostSessionForProfile(profile);
      const updated: TeammateProfile = {
        ...profile,
        sessionId,
        updatedAt: Date.now(),
      };
      this.persistProfile(updated);
      hostSession = this.engine.store.session(sessionId);
    } else if (
      hostSession.session.title === "New remote session" &&
      hostSession.status !== "running"
    ) {
      this.engine.updateSession(sessionId, { title: profile.name });
    }
    const project = this.engine.store.project(hostSession.projectId);
    return {
      sessionId: hostSession.session.id,
      environmentId: this.engine.store.environmentId,
      cwd: hostSession.session.cwd,
      projectId: project.id,
      projectCwd: project.cwd,
      projectName: project.name,
      profile: this.getProfileOrThrow(id),
    };
  }

  saveWatch(watch: TeammateWatch): TeammateWatch {
    if (!watch || typeof watch !== "object")
      throw new Error("Invalid watch");
    const schedule = asRecord(watch.schedule) ?? {};
    const scheduleType = str(schedule.type) ?? "interval";
    if (!SCHEDULE_TYPES.includes(scheduleType))
      throw new Error(`Unknown watch schedule type: ${scheduleType}`);
    const gateError = watchGateConfigError(
      scheduleType,
      asRecord(watch.watchGate) ?? null,
    );
    if (gateError) throw new Error(gateError);
    if ((watch.title ?? "").length > 200)
      throw new Error("Watch title must be at most 200 characters");
    if (!(watch.prompt ?? "").trim() || [...watch.prompt].length > 32_000)
      throw new Error("A watch needs a prompt of 1..32000 characters");
    if (!watch.teammateId || !this.loadProfileRow(watch.teammateId))
      throw new Error(`Teammate not found: ${watch.teammateId}`);

    const existing = this.engine.store.db
      .prepare("SELECT json FROM teammate_watches WHERE watch_id=?")
      .get(watch.watchId) as unknown as { json: string } | undefined;
    const previous = existing
      ? (JSON.parse(existing.json) as TeammateWatch)
      : undefined;
    const now = Date.now();
    const scheduleChanged =
      JSON.stringify(previous?.schedule) !== JSON.stringify(schedule);
    const reenabled = watch.enabled && !previous?.enabled;
    const nextRunAt = !watch.enabled
      ? undefined
      : scheduleChanged || reenabled
        ? (watch.nextRunAt !== undefined && watch.nextRunAt >= now
            ? watch.nextRunAt
            : undefined) ?? initialWatchNextRunAt(schedule, now)
        : (watch.nextRunAt ?? previous?.nextRunAt);
    const saved: TeammateWatch = {
      ...watch,
      watchId: watch.watchId || randomUUID(),
      schedule: { ...schedule, type: scheduleType },
      enabled: Boolean(watch.enabled),
      createdAt: previous?.createdAt ?? watch.createdAt ?? now,
      updatedAt: now,
      ...(nextRunAt !== undefined ? { nextRunAt } : { nextRunAt: undefined }),
    };
    this.engine.store.db
      .prepare(
        `INSERT INTO teammate_watches (watch_id, teammate_id, enabled, next_run_at, json)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(watch_id) DO UPDATE SET teammate_id=excluded.teammate_id, enabled=excluded.enabled, next_run_at=excluded.next_run_at, json=excluded.json`,
      )
      .run(
        saved.watchId,
        saved.teammateId,
        saved.enabled ? 1 : 0,
        nextRunAt ?? null,
        JSON.stringify(saved),
      );
    return saved;
  }

  deleteWatch(watchId: string): void {
    const id = String(watchId ?? "").trim();
    if (!id) throw new Error("A watch id is required");
    this.engine.store.db
      .prepare("DELETE FROM teammate_watches WHERE watch_id=?")
      .run(id);
  }

  addRule(params: Record<string, unknown>): ApprovalRule {
    const teammateId = String(
      params.teammateId ?? params.teammate_id ?? "",
    ).trim();
    if (!this.loadProfileRow(teammateId))
      throw new Error(`Teammate not found: ${teammateId}`);
    if (
      typeof params.requestId !== "number" ||
      !Number.isInteger(params.requestId)
    ) {
      throw new Error(
        "A pending approval requestId is required; client-supplied commands are not accepted",
      );
    }
    const profile = this.getProfileOrThrow(teammateId);
    const ownedSessionIds = new Set<string>([profile.sessionId]);
    const taskRows = this.engine.store.db
      .prepare("SELECT json FROM teammate_tasks WHERE teammate_id=?")
      .all(teammateId) as unknown as { json: string }[];
    for (const r of taskRows) {
      try {
        const t = JSON.parse(r.json) as TeammateTask;
        if (t.workerSessionId) ownedSessionIds.add(t.workerSessionId);
      } catch {
      }
    }
    const requestedSession = str(params.sessionId)?.trim();
    if (requestedSession && !ownedSessionIds.has(requestedSession)) {
      throw new Error("Approval session does not belong to this teammate");
    }
    const candidateSessions = requestedSession
      ? [requestedSession]
      : [...ownedSessionIds];
    let command: string | undefined;
    for (const sid of candidateSessions) {
      try {
        const session = this.engine.store.session(sid);
        const block = session.session.blocks.find(
          (b) => b.approval && b.approval.requestId === params.requestId && !b.approval.decided,
        );
        if (block) {
          command = commandFromApprovalBlock(block, params.requestId);
          break;
        }
      } catch {
      }
    }
    if (!command)
      throw new Error("Approval request was not found or is no longer pending");
    const existing = this.engine.store.db
      .prepare(
        "SELECT created_at FROM teammate_rules WHERE teammate_id=? AND command=?",
      )
      .get(teammateId, command) as unknown as { created_at: number } | undefined;
    if (!existing) {
      const countRow = this.engine.store.db
        .prepare("SELECT COUNT(*) as c FROM teammate_rules WHERE teammate_id=?")
        .get(teammateId) as unknown as { c: number } | undefined;
      if ((countRow?.c ?? 0) >= 200) {
        throw new Error("At most 200 approval rules are allowed per teammate");
      }
    }
    const createdAt = existing?.created_at ?? Date.now();
    this.engine.store.db
      .prepare(
        "INSERT OR REPLACE INTO teammate_rules (teammate_id, command, created_at) VALUES (?, ?, ?)",
      )
      .run(teammateId, command, createdAt);
    return { command, createdAt };
  }

  removeRule(teammateId: string, command: string): void {
    const id = String(teammateId ?? "").trim();
    this.engine.store.db
      .prepare("DELETE FROM teammate_rules WHERE teammate_id=? AND command=?")
      .run(id, command.trim());
  }

  react(
    sessionId: string,
    messageId: string,
    emoji: string,
    actor: "user" | "teammate" = "user",
  ): { added: boolean; reactions: TeammateReaction[] } {
    const sid = String(sessionId ?? "").trim();
    const mid = String(messageId ?? "").trim();
    const emo = String(emoji ?? "").trim();
    if (!sid || !mid || !emo) throw new Error("Invalid reaction");
    const resolvedActor = actor === "teammate" ? "teammate" : "user";
    const db = this.engine.store.db;
    const existing = db
      .prepare(
        "SELECT 1 FROM teammate_reactions WHERE session_id=? AND message_id=? AND emoji=? AND actor=?",
      )
      .get(sid, mid, emo, resolvedActor);
    let added = false;
    if (existing) {
      db.prepare(
        "DELETE FROM teammate_reactions WHERE session_id=? AND message_id=? AND emoji=? AND actor=?",
      ).run(sid, mid, emo, resolvedActor);
    } else {
      db.prepare(
        "INSERT INTO teammate_reactions (session_id, message_id, emoji, actor, created_at) VALUES (?, ?, ?, ?, ?)",
      ).run(sid, mid, emo, resolvedActor, Date.now());
      added = true;
    }
    const reactions = (
      db
        .prepare(
          "SELECT session_id, message_id, emoji, actor, created_at FROM teammate_reactions WHERE session_id=? AND message_id=?",
        )
        .all(sid, mid) as unknown as {
        session_id: string;
        message_id: string;
        emoji: string;
        actor: string;
        created_at: number;
      }[]
    ).map((r) => ({
      sessionId: r.session_id,
      messageId: r.message_id,
      emoji: r.emoji,
      actor: (r.actor === "teammate" ? "teammate" : "user") as "user" | "teammate",
      createdAt: r.created_at,
    }));
    return { added, reactions };
  }

  async cardAction(
    cardId: string,
    optionId: string,
    payload?: Record<string, unknown> | null,
  ): Promise<TeammateCard> {
    const card = this.getCardOrThrow(String(cardId ?? ""));
    if (card.resolvedAt) return card;
    const option = String(optionId ?? "").trim();
    if (!option) throw new Error("A card option is required");
    const extra = asRecord(payload) ?? {};
    const now = Date.now();
    const resolve = (
      opt: string,
      label: string,
      outcome: Record<string, unknown>,
    ): TeammateCard =>
      this.saveCard({
        ...card,
        optionId: opt,
        label,
        outcome,
        resolvedAt: now,
        updatedAt: now,
      });

    if (option === "dismiss" || option === "not-now" || option === "cancel") {
      const delegationId = str(card.payload.delegationId) ?? str(extra.delegationId);
      if (card.kind === "delegation-start" && delegationId) {
        try {
          this.setDelegationStart(delegationId, false);
        } catch {
        }
      }
      return resolve(
        option,
        option === "dismiss" ? "Dismissed" : "Not now",
        { dismissed: true },
      );
    }

    if (card.kind === "mate-proposal" && option === "create") {
      const merged: Record<string, unknown> = { ...card.payload };
      for (const [k, v] of Object.entries(extra))
        if (k !== "humanRooted") merged[k] = v;
      const input = this.draftInputFromValue(
        merged,
        `card-proposal-${card.cardId}`,
      );
      const profile = this.createProfile(input);
      const celebrationId = `created-${card.cardId}`;
      const hasCelebration = Boolean(
        this.engine.store.db
          .prepare("SELECT 1 FROM teammate_cards WHERE card_id=?")
          .get(celebrationId),
      );
      if (!hasCelebration) this.saveCard(this.celebrationCard(card, profile, celebrationId));
      return resolve("create", `Created ${profile.name}`, {
        profileId: profile.id,
        name: profile.name,
      });
    }

    if (card.kind === "mate-suggestions" && option === "create") {
      const rawDrafts = Array.isArray(card.payload.drafts)
        ? card.payload.drafts
        : [];
      const drafts = rawDrafts
        .map((d) => asRecord(d))
        .filter((d): d is Record<string, unknown> => Boolean(d));
      const selectedValues = Array.isArray(extra.selected)
        ? extra.selected
        : undefined;
      const wantedNames = selectedValues?.map((v) =>
        typeof v === "string" ? v : str(asRecord(v)?.name),
      );
      const chosen: Record<string, unknown>[] = [];
      const seen = new Set<string>();
      for (const draft of drafts) {
        const name = str(draft.name);
        if (!name) continue;
        if (
          wantedNames &&
          !wantedNames.some((w) => w === name)
        )
          continue;
        if (seen.has(name)) continue;
        seen.add(name);
        chosen.push(draft);
      }
      if (chosen.length === 0) {
        for (const item of selectedValues ?? []) {
          const rec = asRecord(item);
          const name = str(rec?.name);
          if (!name || seen.has(name)) continue;
          seen.add(name);
          chosen.push(rec!);
        }
      }
      if (chosen.length === 0)
        throw new Error("Select at least one teammate to create.");
      chosen.length = Math.min(chosen.length, SUGGESTIONS_MAX);
      const names: string[] = [];
      const ids: string[] = [];
      for (const draft of chosen) {
        const nameHint = str(draft.name) ?? "teammate";
        const input = this.draftInputFromValue(
          draft,
          `card-sugg-${card.cardId}-${slugFragment(nameHint)}`,
        );
        const profile = this.createProfile(input);
        names.push(profile.name);
        if (!ids.includes(profile.id)) ids.push(profile.id);
        const celebrationId = `created-${card.cardId}-${profile.id}`;
        this.saveCard(this.celebrationCard(card, profile, celebrationId));
      }
      const label =
        names.length === 1
          ? `Created ${names[0]}`
          : `Created ${names.length} teammates`;
      return resolve("create", label, { profileIds: ids, names });
    }

    if (card.kind === "git-init" && option === "init") {
      const path = str(card.payload.path)?.trim();
      if (!path) throw new Error("This git-init card has no folder path.");
      let isDir = false;
      try {
        isDir = statSync(path).isDirectory();
      } catch {
        isDir = false;
      }
      if (!isDir) throw new Error(`Folder does not exist: ${path}`);
      await execFileAsync("git", ["init"], { cwd: path, timeout: 15_000 });
      return resolve("init", `Initialized git in ${path}`, {
        path,
        initialized: true,
      });
    }

    if (card.kind === "delegation-start" && option === "start") {
      const delegationId = str(card.payload.delegationId);
      if (!delegationId)
        throw new Error("This delegation-start card has no delegationId.");
      this.setDelegationStart(delegationId, true);
      return this.getCardOrThrow(card.cardId);
    }

    throw new Error(
      `Unsupported action '${option}' for card kind '${card.kind}'`,
    );
  }

  private celebrationCard(
    source: TeammateCard,
    profile: TeammateProfile,
    cardId: string,
  ): TeammateCard {
    const now = Date.now();
    return {
      cardId,
      sessionId: source.sessionId,
      teammateId: profile.id,
      kind: "created",
      payload: {
        profileId: profile.id,
        teammateId: profile.id,
        name: profile.name,
        role: profile.role,
        mascot: profile.mascot,
        sourceCardId: source.cardId,
      },
      createdAt: now,
      updatedAt: now,
    };
  }

  private draftInputFromValue(
    value: Record<string, unknown>,
    requestId: string,
  ): CreateTeammateInput {
    const name = str(value.name)?.trim() ?? "";
    if (!name) throw new Error("A proposed teammate needs a name.");
    const chatSel = asRecord(value.chatModelSelection);
    const taskSel = asRecord(value.taskModelSelection);
    const scope = asRecord(value.scope);
    return {
      requestId,
      name,
      role: str(value.role) ?? "",
      mascot: asRecord(value.mascot) as unknown as TeammateMascot | undefined,
      scope: scope as unknown as TeammateScope | undefined,
      instructions: str(value.instructions) ?? "",
      chatHarness: str(value.chatHarness) ?? str(chatSel?.harness),
      chatModel: str(value.chatModel) ?? str(chatSel?.model),
      chatModelSettings:
        asRecord(value.chatModelSettings) as Record<string, string> | undefined ??
        (asRecord(chatSel?.modelSettings) as Record<string, string> | undefined),
      taskHarness: str(value.taskHarness) ?? str(taskSel?.harness),
      taskModel: str(value.taskModel) ?? str(taskSel?.model),
      autonomy: value.autonomy === "ask" ? "ask" : "auto",
      pinned: typeof value.pinned === "boolean" ? value.pinned : true,
    };
  }

  private setDelegationStart(
    delegationId: string,
    start: boolean,
  ): TeammateDelegation {
    const row = this.engine.store.db
      .prepare("SELECT json FROM teammate_delegations WHERE delegation_id=?")
      .get(delegationId) as unknown as { json: string } | undefined;
    if (!row) throw new Error(`Delegation not found: ${delegationId}`);
    const current = JSON.parse(row.json) as TeammateDelegation;
    if (["completed", "failed", "cancelled"].includes(current.state))
      return current;
    const now = Date.now();
    if (!start) {
      const cancelled: TeammateDelegation = {
        ...current,
        state: "cancelled",
        settledAt: now,
        updatedAt: now,
      };
      this.saveDelegation(cancelled);
      const cards = this.engine.store.db
        .prepare("SELECT json FROM teammate_cards WHERE kind='delegation-start'")
        .all() as unknown as { json: string }[];
      for (const r of cards) {
        const c = JSON.parse(r.json) as TeammateCard;
        if (c.payload.delegationId === delegationId && !c.resolvedAt) {
          this.saveCard({
            ...c,
            optionId: "not-now",
            label: "Not now",
            outcome: { dismissed: true },
            resolvedAt: now,
            updatedAt: now,
          });
        }
      }
      return cancelled;
    }

    const target = this.getProfileOrThrow(current.toTeammateId);
    const text = [
      `Crew delegation ${current.delegationId} from ${str(current.fromTeammateId) ?? "Lead"}.`,
      current.brief,
      "When the work is done, end with a short result (what you did and what you did not verify, in at most 3 lines).",
    ].join("\n\n");
    const updated: TeammateDelegation = {
      ...current,
      state: current.state === "working" ? "working" : "sent",
      updatedAt: now,
    };
    this.saveDelegation(updated);
    this.dispatchDelegationIfIdle(updated, target, text);
    return this.getDelegation(delegationId);
  }

  private getDelegation(delegationId: string): TeammateDelegation {
    const row = this.engine.store.db
      .prepare("SELECT json FROM teammate_delegations WHERE delegation_id=?")
      .get(delegationId) as unknown as { json: string };
    return JSON.parse(row.json) as TeammateDelegation;
  }

  private dispatchDelegationIfIdle(
    delegation: TeammateDelegation,
    target: TeammateProfile,
    text?: string,
  ): void {
    try {
      const value = this.engine.store.session(delegation.toSessionId);
      if (value.status === "running" || value.session.busy) return;
      const prompt =
        text ??
        [
          `Crew delegation ${delegation.delegationId} for ${target.name}.`,
          delegation.brief,
        ].join("\n\n");
      this.engine.command({
        type: "send",
        commandId: `teammate-delegation-${delegation.delegationId}`,
        sessionId: value.session.id,
        text: prompt,
      });
      this.saveDelegation({
        ...delegation,
        state: "working",
        startedAt: delegation.startedAt ?? Date.now(),
        updatedAt: Date.now(),
      });
    } catch (error) {
      this.saveDelegation({
        ...delegation,
        state: "failed",
        resultSummary:
          error instanceof Error ? error.message : "Host could not start the delegation",
        settledAt: Date.now(),
        updatedAt: Date.now(),
      });
    }
  }

  async reconcileDelegations(): Promise<void> {
    if (this.closed || this.reconciling) return;
    this.reconciling = true;
    try {
      const rows = this.engine.store.db
        .prepare(
          "SELECT json FROM teammate_delegations WHERE state IN ('sent', 'working')",
        )
        .all() as unknown as { json: string }[];
      for (const row of rows) {
        const delegation = JSON.parse(row.json) as TeammateDelegation;
        try {
          const value = this.engine.store.session(delegation.toSessionId);
          if (!delegation.startedAt) {
            let target: TeammateProfile | undefined;
            try {
              target = this.getProfileOrThrow(delegation.toTeammateId);
            } catch {
              target = undefined;
            }
            this.dispatchDelegationIfIdle(
              delegation,
              target ?? ({ name: "Teammate" } as TeammateProfile),
            );
            continue;
          }
          if (value.status !== "running" && !value.session.busy) {
            const now = Date.now();
            const lastReply = [...value.session.blocks]
              .reverse()
              .find(
                (b) =>
                  b.role === "assistant" &&
                  !b.tool &&
                  !b.draft &&
                  b.text.trim().length > 0,
              );
            this.saveDelegation({
              ...delegation,
              state: value.status === "interrupted" ? "cancelled" : "completed",
              resultSummary: lastReply?.text.trim().slice(0, 800) || "Finished on the host.",
              settledAt: now,
              updatedAt: now,
            });
          }
        } catch (error) {
          const now = Date.now();
          this.saveDelegation({
            ...delegation,
            state: "failed",
            resultSummary:
              error instanceof Error ? error.message : "Host session is unavailable",
            settledAt: now,
            updatedAt: now,
          });
        }
      }
    } finally {
      this.reconciling = false;
    }
  }

  upsertDelegation(delegation: TeammateDelegation): TeammateDelegation {
    if (!delegation || typeof delegation !== "object")
      throw new Error("Invalid delegation");
    if (delegation.fromTeammateId === delegation.toTeammateId)
      throw new Error("A teammate cannot delegate to itself");
    if (delegation.depth < 1 || delegation.depth > 3)
      throw new Error("Delegation depth must be 1..3");
    return this.saveDelegation(delegation);
  }

  upsertTask(task: TeammateTask): TeammateTask {
    if (!task || typeof task !== "object") throw new Error("Invalid task");
    return this.saveTask(task);
  }

  upsertCard(card: TeammateCard): TeammateCard {
    if (!card || typeof card !== "object") throw new Error("Invalid card");
    return this.saveCard(card);
  }
}
