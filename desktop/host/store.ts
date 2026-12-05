import { collectionPullRequests } from "../src/features/sessions/model/threadPullRequests";
import { DatabaseSync } from "node:sqlite";
import { randomUUID, createHash, randomBytes } from "node:crypto";
import { mkdirSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, parse, relative, resolve } from "node:path";
import {
  CHATS_PROJECT_NAME,
  removeChatWorkspace,
} from "./chatWorkspace";
import {
  MAX_LIVE_CODES,
  PAIRING_TTL_MS,
  normalizePairingCode,
  pairingCode,
  pairingHash,
} from "./pairing";
import type {
  CommandReceipt,
  HostProject,
  HostSession,
  HostSessionSummary,
  RemoteProvider,
  SessionSync,
} from "../src/features/connections/model/protocol";
import type { DevicePublicJwk } from "./deviceProof";
import type { LinkedWorkItem } from "../src/features/sessions/model/session";
import { sessionNeedsInput } from "../src/features/sessions/model/session";

const CACHED_SESSIONS = 32;

/** A day outlives any retry window by a wide margin. */
const OPERATION_TTL_MS = 24 * 60 * 60_000;
const PRUNE_INTERVAL_MS = 60 * 60_000;
/** Larger answers are not kept; replay then returns null, not a wrong value. */
/** How long a session credential is good for. Short enough that a copy taken
 * from a proxy stops working within a working day. */
export const SESSION_CREDENTIAL_TTL_MS = 12 * 60 * 60_000;
const MAX_OPERATION_RESULT = 64 * 1024;

export class HostStore {
  readonly db: DatabaseSync;
  readonly environmentId: string;
  readonly attachmentDir: string;
  // This process is the only session writer, so recently used snapshots are
  // served from memory instead of re-parsing whole transcripts. Callers must
  // treat returned values as immutable.
  private cache = new Map<string, HostSession>();

  /** This host's own data directory: its database and the files it keeps. */
  readonly dataDir: string;

  constructor(path: string) {
    this.attachmentDir = join(dirname(path), "attachments");
    this.dataDir = dirname(path);
    this.db = new DatabaseSync(path);
    this.db
      .exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, cwd TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), snapshot TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, signature TEXT NOT NULL, receipt TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS events (session_id TEXT NOT NULL REFERENCES sessions(id), revision INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(session_id, revision));
      CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, public_jwk TEXT, jkt TEXT, key_generation INTEGER NOT NULL DEFAULT 0, last_used INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS pairing (hash TEXT PRIMARY KEY, created INTEGER NOT NULL, expires INTEGER NOT NULL);
      -- One row per request id that may be replayed. Pruned by age: a retry
      -- window is minutes, so a day is generous.
      CREATE TABLE IF NOT EXISTS operations (id TEXT PRIMARY KEY, method TEXT NOT NULL, signature TEXT NOT NULL, result TEXT NOT NULL, created INTEGER NOT NULL);
      -- Short-lived credentials issued to a device that opted in. The long-lived
      -- credential only opens these; a stolen copy then expires with them.
      CREATE TABLE IF NOT EXISTS session_credentials (hash TEXT PRIMARY KEY, device_id TEXT NOT NULL, generation INTEGER NOT NULL, expires INTEGER NOT NULL);
      -- Proof ids already accepted. Written down rather than kept in memory: a
      -- restart during the minute a proof is valid would otherwise forget them
      -- and let the same proof through twice.
      CREATE TABLE IF NOT EXISTS proof_ids (id TEXT PRIMARY KEY, device_id TEXT NOT NULL, seen INTEGER NOT NULL);`);
    const columns = this.db.prepare("PRAGMA table_info(sessions)").all();
    if (!columns.some((column) => column.name === "summary"))
      this.db.exec("ALTER TABLE sessions ADD COLUMN summary TEXT");
    // A project can span several source folders. Additive, so a database written
    // by an older host keeps working and simply has no extra folders.
    // A device that predates proofs has no key: it keeps working with its
    // bearer credential, and a key appears here only when it enrols one.
    const deviceColumns = this.db.prepare("PRAGMA table_info(devices)").all();
    for (const [name, definition] of [
      ["public_jwk", "TEXT"],
      ["jkt", "TEXT"],
      ["key_generation", "INTEGER NOT NULL DEFAULT 0"],
      ["last_used", "INTEGER NOT NULL DEFAULT 0"],
      // Set once a device has opened a session: from then on its long-lived
      // credential buys a new session and nothing else.
      ["session_only", "INTEGER NOT NULL DEFAULT 0"],
      // When this device last bound a key, so a person reading the list can see
      // a key that appeared when they did not expect one.
      ["key_added", "INTEGER NOT NULL DEFAULT 0"],
    ] as const)
      if (!deviceColumns.some((column) => column.name === name))
        this.db.exec(`ALTER TABLE devices ADD COLUMN ${name} ${definition}`);
    const projectColumns = this.db.prepare("PRAGMA table_info(projects)").all();
    if (!projectColumns.some((column) => column.name === "folders"))
      this.db.exec("ALTER TABLE projects ADD COLUMN folders TEXT");
    // Command receipts gain a timestamp so an old one can be dropped. Existing
    // rows read as 0, which the first prune clears: a receipt is only needed
    // while the desktop might still be retrying.
    const receiptColumns = this.db.prepare("PRAGMA table_info(receipts)").all();
    if (!receiptColumns.some((column) => column.name === "created"))
      this.db.exec(
        "ALTER TABLE receipts ADD COLUMN created INTEGER NOT NULL DEFAULT 0",
      );
    this.db
      .prepare("INSERT OR IGNORE INTO metadata VALUES ('environmentId', ?)")
      .run(randomUUID());
    this.environmentId = String(
      this.db
        .prepare("SELECT value FROM metadata WHERE key='environmentId'")
        .get()!.value,
    );
  }

  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const value = fn();
      this.db.exec("COMMIT");
      return value;
    } catch (error) {
      this.cache.clear();
      try {
        this.db.exec("ROLLBACK");
      } catch (rollbackError) {
        console.error("Could not roll back host transaction:", rollbackError);
      }
      throw error;
    }
  }

  /// The settings this machine owns, as a flat key/value document. A desktop can
  /// read and write them without this host having to know every section.
  settings(): Record<string, string> {
    const rows = this.db
      .prepare("SELECT key, value FROM settings ORDER BY key")
      .all() as { key: string; value: string }[];
    const out: Record<string, string> = {};
    for (const row of rows) out[row.key] = row.value;
    return out;
  }

  /// Replace the given keys. An empty string removes a key, so a desktop can go
  /// back to the host's own default rather than pinning a blank value.
  setSettings(values: Record<string, unknown>): Record<string, string> {
    const write = this.db.prepare(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value"
    );
    const remove = this.db.prepare("DELETE FROM settings WHERE key=?");
    this.transaction(() => {
      for (const [key, raw] of Object.entries(values)) {
        if (!/^[A-Za-z0-9._-]{1,64}$/.test(key))
          throw new Error(`"${key}" is not a settings key`);
        // A desktop says "no value" with null or an empty string; both mean the
        // key goes away. JSON.stringify(null) would store the word "null".
        const value =
          raw === null
            ? ""
            : typeof raw === "string"
              ? raw
              : JSON.stringify(raw);
        if (value.length > 4096) throw new Error(`"${key}" is too long`);
        if (value === "") remove.run(key);
        else write.run(key, value);
      }
    });
    return this.settings();
  }

  project(id: string): HostProject {
    const row = this.db.prepare("SELECT * FROM projects WHERE id=?").get(id);
    if (!row) throw new Error("Project is not registered on this machine");
    return publicProject(row as ProjectRow);
  }

  /**
   * The host's own project for chats that belong to none. Created on first use
   * so a host that never gets one keeps a project list unchanged.
   */
  chatProject(): HostProject {
    const cwd = join(this.dataDir, "chats");
    mkdirSync(cwd, { recursive: true });
    const existing = this.db
      .prepare("SELECT * FROM projects WHERE cwd=?")
      .get(cwd) as ProjectRow | undefined;
    if (existing) return publicProject(existing);
    const id = randomUUID();
    this.db
      .prepare("INSERT INTO projects (id, cwd, name) VALUES (?, ?, ?)")
      .run(id, cwd, CHATS_PROJECT_NAME);
    return this.project(id);
  }

  projects(): HostProject[] {
    return (
      this.db
        .prepare("SELECT * FROM projects ORDER BY name")
        .all() as unknown as ProjectRow[]
    ).map(publicProject);
  }

  /** The extra source folders this machine grants a project, if any. */
  projectFolders(projectId: string): string[] {
    const row = this.db
      .prepare("SELECT folders FROM projects WHERE id=?")
      .get(projectId) as { folders: string | null } | undefined;
    if (!row) throw new Error("Project is not registered on this machine");
    return parseFolders(row.folders);
  }

  /// Replace a project's extra source folders. Each one must be an absolute
  /// directory on this machine that is not the project itself, so a desktop
  /// cannot widen a provider's reach to something that is not a folder here.
  setProjectFolders(cwd: string, folders: unknown): HostProject {
    const row = this.db
      .prepare("SELECT * FROM projects WHERE cwd=?")
      .get(cwd) as ProjectRow | undefined;
    if (!row) throw new Error("Project is not registered on this machine");
    if (!Array.isArray(folders)) throw new Error("Folders must be a list");
    if (folders.length > 32) throw new Error("A project can span at most 32 folders");
    const kept: string[] = [];
    const seen = new Set<string>([normalizeFolder(row.cwd)]);
    for (const raw of folders) {
      if (typeof raw !== "string") throw new Error("Folders must be paths");
      const value = raw.trim();
      if (!value || value.length > 4096 || value.includes("\0"))
        throw new Error(`"${value}" is not a folder path`);
      if (!isAbsolute(value)) throw new Error(`Use an absolute path: ${value}`);
      const path = resolve(value);
      let isDirectory = false;
      try {
        isDirectory = statSync(path).isDirectory();
      } catch {
        throw new Error(`There is no folder at ${path} on this computer`);
      }
      if (!isDirectory) throw new Error(`${path} is not a folder`);
      // The resolved path is what the operating system will grant, so it is
      // what the checks run on: a symlink cannot launder a folder past them.
      const actual = realpathSync(path);
      // Dedupe on that same resolved path, but keep the path as it was given —
      // the desktop renders what it asked for, and on macOS a temp folder's
      // real name (/private/var/...) is not the one anyone typed. Saying "you
      // already have this folder" is right even when the folder is one of the
      // two below: there is nothing new to grant either way.
      const key = normalizeFolder(actual);
      if (seen.has(key)) continue;
      // The point of an extra folder is source a provider may edit. The
      // filesystem root is not that, and this host's own data directory holds
      // credentials, the database and the files it serves: a grant there would
      // hand a turn everything the host keeps private, so both are refused.
      if (isFilesystemRoot(actual))
        throw new Error("The whole filesystem is not a project folder");
      if (keepsHostData(realpathSync(this.dataDir), actual))
        throw new Error(
          "This computer keeps its own data there, so it cannot be a project folder",
        );
      seen.add(key);
      kept.push(path);
    }
    this.db
      .prepare("UPDATE projects SET folders=? WHERE id=?")
      .run(kept.length ? JSON.stringify(kept) : null, row.id);
    return this.project(row.id);
  }

  /// Drop a project this machine registered, but only when it holds no
  /// conversations: a removal that silently orphaned a thread's history would
  /// lose the user's work. Returns the cwd that was removed.
  removeEmptyProject(cwd: string): string {
    const row = this.db
      .prepare("SELECT id FROM projects WHERE cwd=?")
      .get(cwd) as { id: string } | undefined;
    if (!row) throw new Error("Project is not registered on this machine");
    const live = this.db
      .prepare("SELECT COUNT(*) AS count FROM sessions WHERE project_id=?")
      .get(row.id) as { count: number };
    if (live.count > 0)
      throw new Error(
        `This project still holds ${live.count === 1 ? "1 conversation" : `${live.count} conversations`}. Delete them here first, or leave the project on this machine.`
      );
    this.db.prepare("DELETE FROM projects WHERE id=?").run(row.id);
    return cwd;
  }

  addProject(cwd: string, name: string): HostProject {
    this.db
      .prepare("INSERT OR IGNORE INTO projects (id, cwd, name) VALUES (?, ?, ?)")
      .run(randomUUID(), cwd, name);
    return this.project(
      (
        this.db.prepare("SELECT id FROM projects WHERE cwd=?").get(cwd) as {
          id: string;
        }
      ).id,
    );
  }

  private remember(value: HostSession): HostSession {
    this.cache.delete(value.session.id);
    this.cache.set(value.session.id, value);
    if (this.cache.size > CACHED_SESSIONS)
      this.cache.delete(this.cache.keys().next().value!);
    return value;
  }

  private find(id: string): HostSession | undefined {
    const cached = this.cache.get(id);
    if (cached) return this.remember(cached);
    const row = this.db
      .prepare("SELECT snapshot FROM sessions WHERE id=?")
      .get(id);
    if (!row) return undefined;
    // A snapshot read from disk cannot be running work: no provider process
    // survived this host's restart. A persisted `running` task would offer a
    // Stop that can never reach anything, so it settles as lost instead.
    const value = reconcileRestoredTasks(
      JSON.parse(String(row.snapshot)) as HostSession,
    );
    return this.remember(value);
  }

  session(id: string): HostSession {
    const value = this.find(id);
    if (!value) throw new Error("Session not found on this machine");
    return value;
  }

  summaries(projectId: string): HostSessionSummary[] {
    return this.db
      .prepare("SELECT id, summary FROM sessions WHERE project_id=?")
      .all(projectId)
      .map((row) => {
        const cached = row.summary
          ? (JSON.parse(String(row.summary)) as HostSessionSummary)
          : undefined;
        if (
          cached?.model &&
          cached.needsInput !== undefined &&
          cached.providerSessionId !== undefined
        )
          return cached;
        const fresh = summary(this.session(String(row.id)));
        this.db.prepare("UPDATE sessions SET summary=? WHERE id=?").run(
          JSON.stringify(fresh),
          String(row.id),
        );
        return fresh;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  sync(id: string, revision?: number): SessionSync {
    const value = this.session(id);
    const { blockRevisions, ...snapshot } = value;
    if (revision === value.revision) return { kind: "unchanged", revision };
    if (revision === undefined || revision > value.revision || !blockRevisions)
      return { kind: "snapshot", value: snapshot };
    const {
      session: { blocks, ...session },
      ...rest
    } = snapshot;
    return {
      kind: "delta",
      base: revision,
      value: { ...rest, session },
      blockIds: blocks.map((block) => block.id),
      blocks: blocks.filter(
        (block) => (blockRevisions[block.id] ?? value.revision) > revision,
      ),
    };
  }

  sessions(projectId?: string): HostSession[] {
    const rows = projectId
      ? this.db
          .prepare("SELECT snapshot FROM sessions WHERE project_id=?")
          .all(projectId)
      : this.db.prepare("SELECT snapshot FROM sessions").all();
    return rows
      .map((row) => JSON.parse(String(row.snapshot)) as HostSession)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** Returns the saved value, stamped with per-block change revisions. */
  save(input: HostSession, event: unknown): HostSession {
    const previous = this.find(input.session.id);
    const value = {
      ...input,
      // Older snapshots have no creation time. Preserve their last recorded
      // timestamp when they are first written by this version of the host.
      createdAt:
        input.createdAt ?? previous?.createdAt ?? previous?.updatedAt ?? input.updatedAt,
      blockRevisions: blockRevisions(previous, input),
    };
    this.db
      .prepare(
        "INSERT INTO sessions (id, project_id, snapshot, summary) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot, summary=excluded.summary",
      )
      .run(
        value.session.id,
        value.projectId,
        JSON.stringify(value),
        JSON.stringify(summary(value)),
      );
    this.db
      .prepare("INSERT INTO events VALUES (?, ?, ?)")
      .run(value.session.id, value.revision, JSON.stringify(event));
    this.db
      .prepare("DELETE FROM events WHERE session_id=? AND revision<?")
      .run(value.session.id, value.revision - 2_000);
    return this.remember(value);
  }

  updateSession(
    id: string,
    patch: { title?: string; archived?: boolean; pinned?: boolean; linkedWorkItem?: LinkedWorkItem | null },
  ): HostSessionSummary {
    return this.transaction(() => {
      const current = this.session(id);
      if (patch.title !== undefined && (!patch.title.trim() || patch.title.length > 200))
        throw new Error("Invalid session title");
      const next = this.save(
        {
          ...current,
          revision: current.revision + 1,
          archived: patch.archived ?? current.archived,
          pinned: patch.pinned ?? current.pinned,
          session: {
            ...current.session,
            ...(patch.title === undefined ? {} : { title: patch.title.trim() }),
            ...(patch.linkedWorkItem === undefined
              ? {}
              : { linkedWorkItem: patch.linkedWorkItem ?? undefined }),
          },
        },
        { type: "session.metadata", patch },
      );
      return summary(next);
    });
  }

  deleteSession(id: string): void {
    this.transaction(() => {
      const current = this.session(id);
      if (current.status === "running")
        throw new Error("Stop this session before deleting it");
      this.db.prepare("DELETE FROM events WHERE session_id=?").run(id);
      this.db.prepare("DELETE FROM sessions WHERE id=?").run(id);
      this.cache.delete(id);
      // A chat with no project owns a folder; deleting it deletes the folder.
      if (relative(join(this.dataDir, "chats"), current.session.cwd) === id)
        removeChatWorkspace(this.dataDir, id);
    });
  }

  receipt(id: string, signature: string): CommandReceipt | undefined {
    const row = this.db.prepare("SELECT * FROM receipts WHERE id=?").get(id);
    if (!row) return undefined;
    if (row.signature !== signature)
      throw new Error("Command ID was already used with a different payload");
    return JSON.parse(String(row.receipt)) as CommandReceipt;
  }

  /** The answer this request id already produced, if the same request repeats.
   * A different payload under the same id is a desktop bug worth reporting, not
   * a replay: returning the old answer would silently drop the new request. */
  operation(
    method: string,
    id: string,
    signature: string,
  ): { result: unknown; truncated?: boolean } | undefined {
    const row = this.db
      .prepare("SELECT * FROM operations WHERE id=?")
      .get(id) as
      | { method: string; signature: string; result: string }
      | undefined;
    if (!row) return undefined;
    if (row.method !== method || row.signature !== signature)
      throw new Error("Request ID was already used with a different payload");
    const kept = JSON.parse(String(row.result)) as unknown;
    // An answer too large to keep is still recorded as "this id ran", which is
    // what stops a second effect. The reply says so, rather than pretending the
    // call returned null.
    return kept === null ? { result: null, truncated: true } : { result: kept };
  }

  recordOperation(
    method: string,
    id: string,
    signature: string,
    result: unknown,
    now = Date.now(),
  ): void {
    this.pruneOperations(now);
    // A mutating answer is small (an id, a path, a URL). Anything larger is not
    // kept: replaying a request is worth a request, not an unbounded payload.
    const serialized = JSON.stringify(result ?? null);
    this.db
      .prepare("INSERT OR REPLACE INTO operations VALUES (?, ?, ?, ?, ?)")
      .run(
        id,
        method,
        signature,
        serialized.length > MAX_OPERATION_RESULT ? "null" : serialized,
        now,
      );
  }

  /** Drops replay records and command receipts older than a day. */
  pruneStale(now = Date.now()): void {
    const cut = now - OPERATION_TTL_MS;
    this.db.prepare("DELETE FROM operations WHERE created<?").run(cut);
    this.db.prepare("DELETE FROM receipts WHERE created<?").run(cut);
  }

  private lastPrune = 0;
  private pruneOperations(now: number): void {
    if (now - this.lastPrune < PRUNE_INTERVAL_MS) return;
    this.lastPrune = now;
    this.pruneStale(now);
  }

  recordReceipt(
    signature: string,
    receipt: CommandReceipt,
    now = Date.now(),
  ): void {
    this.pruneOperations(now);
    this.db
      .prepare("INSERT INTO receipts VALUES (?, ?, ?, ?)")
      .run(receipt.commandId, signature, JSON.stringify(receipt), now);
  }

  events(
    id: string,
    after: number,
  ): { snapshot?: HostSession; events?: unknown[]; revision: number } {
    const snapshot = this.session(id);
    const rows = this.db
      .prepare(
        "SELECT revision, payload FROM events WHERE session_id=? AND revision>? ORDER BY revision",
      )
      .all(id, after);
    if (
      after > snapshot.revision ||
      (after < snapshot.revision && Number(rows[0]?.revision) !== after + 1)
    ) {
      return { snapshot, revision: snapshot.revision };
    }
    return {
      events: rows.map((row) => ({
        revision: row.revision,
        event: JSON.parse(String(row.payload)),
      })),
      revision: snapshot.revision,
    };
  }

  /** A single-use pairing code; only its digest is stored. */
  issuePairingCode(now = Date.now(), ttlMs = PAIRING_TTL_MS): string {
    return this.transaction(() => {
      this.db.prepare("DELETE FROM pairing WHERE expires<=?").run(now);
      const live = this.db
        .prepare("SELECT hash FROM pairing ORDER BY created")
        .all();
      for (const row of live.slice(0, Math.max(0, live.length - MAX_LIVE_CODES + 1)))
        this.db.prepare("DELETE FROM pairing WHERE hash=?").run(String(row.hash));
      const code = pairingCode();
      this.db
        .prepare("INSERT INTO pairing VALUES (?, ?, ?)")
        .run(pairingHash(code), now, now + ttlMs);
      return code;
    });
  }

  /** Consumes a code and issues one device credential. Every rejection is
   * indistinguishable to the caller. */
  redeemPairing(
    code: string,
    now = Date.now(),
    deviceName = "Desktop",
    key?: { publicJwk: DevicePublicJwk; jkt: string },
  ): { id: string; token: string; name: string } | undefined {
    let normalized: string;
    try {
      normalized = normalizePairingCode(code);
    } catch {
      return undefined;
    }
    return this.transaction(() => {
      const hash = pairingHash(normalized);
      const row = this.db
        .prepare("SELECT expires FROM pairing WHERE hash=?")
        .get(hash);
      if (!row) return undefined;
      this.db.prepare("DELETE FROM pairing WHERE hash=?").run(hash);
      if (Number(row.expires) <= now) return undefined;
      const device = this.issueDevice(deviceName, key);
      return { ...device, name: deviceName };
    });
  }

  issueDevice(
    name: string,
    key?: { publicJwk: DeviceKeyRow["publicJwk"]; jkt: string },
  ): { id: string; token: string } {
    const id = randomUUID();
    const token = randomBytes(32).toString("base64url");
    this.db
      .prepare(
        "INSERT INTO devices (id, name, hash, public_jwk, jkt, key_generation) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(
        id,
        name,
        this.hash(token),
        key ? JSON.stringify(key.publicJwk) : null,
        key?.jkt ?? null,
        key ? 1 : 0,
      );
    return { id, token };
  }

  /** Issues a short-lived credential for one device, and remembers that this
   * device has opted into them. The generation is stamped in, so re-keying the
   * device invalidates every session it holds. */
  openSession(
    deviceId: string,
    now = Date.now(),
    ttlMs = SESSION_CREDENTIAL_TTL_MS,
  ): { sessionToken: string; expiresAt: number } | undefined {
    const row = this.db
      .prepare("SELECT key_generation FROM devices WHERE id=?")
      .get(deviceId) as { key_generation: number } | undefined;
    if (!row) return undefined;
    const token = randomBytes(32).toString("base64url");
    const expires = now + ttlMs;
    this.transaction(() => {
      // Expired rows are dead weight; a live one is kept so a second window
      // holding it keeps working until it expires on its own.
      this.db
        .prepare("DELETE FROM session_credentials WHERE device_id=? AND expires<=?")
        .run(deviceId, now);
      this.db
        .prepare("INSERT INTO session_credentials VALUES (?, ?, ?, ?)")
        .run(this.hash(token), deviceId, Number(row.key_generation) || 0, expires);
      this.db
        .prepare("UPDATE devices SET session_only=1 WHERE id=?")
        .run(deviceId);
    });
    return { sessionToken: token, expiresAt: expires };
  }

  /** The device a session credential belongs to, if it is live, unexpired and
   * still matches the device's current key generation. */
  sessionDevice(
    token: string,
    now = Date.now(),
  ): AuthenticatedDevice | undefined {
    const row = this.db
      .prepare("SELECT device_id, generation, expires FROM session_credentials WHERE hash=?")
      .get(this.hash(token)) as
      | { device_id: string; generation: number; expires: number }
      | undefined;
    if (!row) return undefined;
    if (Number(row.expires) <= now) {
      this.db.prepare("DELETE FROM session_credentials WHERE hash=?").run(this.hash(token));
      return undefined;
    }
    const device = this.authenticatedDeviceById(String(row.device_id));
    if (!device || device.keyGeneration !== Number(row.generation)) return undefined;
    return { ...device, fromSession: true };
  }

  private authenticatedDeviceById(id: string): AuthenticatedDevice | undefined {
    const row = this.db
      .prepare(
        "SELECT id, name, public_jwk, jkt, last_used, key_generation, session_only FROM devices WHERE id=?",
      )
      .get(id) as DeviceRow | undefined;
    return row ? deviceFrom(row, false) : undefined;
  }

  /** Takes a proof id, or answers that it was already used. A proof outlives a
   * restart only for the minute it is valid, so the rows are pruned by age. */
  claimProofId(deviceId: string, jti: string, now = Date.now()): boolean {
    this.pruneProofIds(now);
    const changes = Number(
      this.db
        .prepare("INSERT OR IGNORE INTO proof_ids VALUES (?, ?, ?)")
        .run(`${deviceId}:${jti}`, deviceId, now).changes,
    );
    return changes > 0;
  }

  private lastProofPrune = 0;
  private pruneProofIds(now: number): void {
    if (now - this.lastProofPrune < 60_000) return;
    this.lastProofPrune = now;
    this.db.prepare("DELETE FROM proof_ids WHERE seen<?").run(now - 5 * 60_000);
  }

  /** Whether this device has opted into session credentials. */
  usesSessions(id: string): boolean {
    const row = this.db
      .prepare("SELECT session_only FROM devices WHERE id=?")
      .get(id) as { session_only: number } | undefined;
    return Number(row?.session_only) > 0;
  }

  /** Binds a key to a credential that already exists, so a device that paired
   * before proofs adds it without re-pairing. A key that is already bound is
   * replaced only when the device asks with the credential that owns it. */
  bindDeviceKey(
    id: string,
    publicJwk: DeviceKeyRow["publicJwk"],
    jkt: string,
    now = Date.now(),
  ): boolean {
    const row = this.db
      .prepare("SELECT jkt, key_added FROM devices WHERE id=?")
      .get(id) as { jkt: string | null; key_added: number } | undefined;
    if (!row) return false;
    // The same key again is the same device state: bumping the generation would
    // end the sessions a desktop is using for no reason and cost it a handshake.
    if (row.jkt === jkt) return true;
    return (
      Number(
        this.db
          .prepare(
            "UPDATE devices SET public_jwk=?, jkt=?, key_generation=key_generation+1, key_added=? WHERE id=?",
          )
          .run(JSON.stringify(publicJwk), jkt, now, id).changes,
      ) > 0
    );
  }

  deviceKey(id: string): DeviceKeyRow | undefined {
    const row = this.db
      .prepare("SELECT id, name, public_jwk, jkt, last_used FROM devices WHERE id=?")
      .get(id) as
      | { id: string; name: string; public_jwk: string | null; jkt: string | null; last_used: number }
      | undefined;
    if (!row) return undefined;
    return {
      id: row.id,
      name: row.name,
      publicJwk: row.public_jwk ? (JSON.parse(row.public_jwk) as DeviceKeyRow["publicJwk"]) : null,
      jkt: row.jkt,
      lastUsed: Number(row.last_used) || 0,
    };
  }

  /** When each device last made a request, so a person can see the one they do
   * not recognise. Written at most once a minute per device: it is for a human
   * reading a list, not for an audit trail. */
  noteDeviceUse(id: string, now = Date.now()): void {
    this.db
      .prepare("UPDATE devices SET last_used=? WHERE id=? AND last_used<?")
      .run(now, id, now - 60_000);
  }

  devices(): {
    id: string;
    name: string;
    hasKey: boolean;
    /** The key's fingerprint, short enough to compare by eye with the desktop
     * that holds it. This is how a person tells their laptop's key from one
     * that appeared without them. */
    keyId: string | null;
    keyAdded: number;
    lastUsed: number;
  }[] {
    return (
      this.db
        .prepare(
          "SELECT id, name, jkt, key_added, last_used FROM devices ORDER BY last_used DESC, name",
        )
        .all() as {
        id: string;
        name: string;
        jkt: string | null;
        key_added: number;
        last_used: number;
      }[]
    ).map((row) => ({
      id: row.id,
      name: row.name,
      hasKey: !!row.jkt,
      keyId: row.jkt ? `${row.jkt.slice(0, 8)}…` : null,
      keyAdded: Number(row.key_added) || 0,
      lastUsed: Number(row.last_used) || 0,
    }));
  }

  revokeDevice(id: string): boolean {
    const removed = this.transaction(() => {
      this.db.prepare("DELETE FROM session_credentials WHERE device_id=?").run(id);
      return Number(this.db.prepare("DELETE FROM devices WHERE id=?").run(id).changes) > 0;
    });
    return removed;
  }

  /** Lets a desktop revoke only the credential it is using. */
  revokeToken(token: string): boolean {
    const row = this.db
      .prepare("SELECT id FROM devices WHERE hash=?")
      .get(this.hash(token)) as { id: string } | undefined;
    // A session credential belongs to the same device, so it goes too.
    if (!row) return false;
    return this.revokeDevice(String(row.id));
  }

  authenticated(token: string): boolean {
    return !!this.authenticatedDevice(token);
  }

  authenticatedDevice(token: string): AuthenticatedDevice | undefined {
    // One lookup: this runs on every request, and the device's own row already
    // carries whether it has opted into sessions.
    const row = this.db
      .prepare(
        "SELECT id, name, public_jwk, jkt, last_used, key_generation, session_only FROM devices WHERE hash=?",
      )
      .get(this.hash(token)) as DeviceRow | undefined;
    if (!row) return undefined;
    // The key travels with the caller: the request has to be checked against it
    // before anything is dispatched.
    return deviceFrom(row, false);
  }

  private hash(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }
  close(): void {
    this.db.close();
  }
}

/** A device row as SQLite holds it. */
type DeviceRow = {
  id: string;
  name: string;
  public_jwk: string | null;
  jkt: string | null;
  last_used: number;
  key_generation: number;
  session_only: number;
};

function deviceFrom(row: DeviceRow, fromSession: boolean): AuthenticatedDevice {
  return {
    id: row.id,
    name: row.name,
    publicJwk: row.public_jwk
      ? (JSON.parse(row.public_jwk) as DevicePublicJwk)
      : null,
    jkt: row.jkt,
    lastUsed: Number(row.last_used) || 0,
    keyGeneration: Number(row.key_generation) || 0,
    sessionOnly: Number(row.session_only) > 0,
    fromSession,
  };
}

/** One device, as the host knows it. A device with no key paired before proofs
 * existed; it keeps its bearer credential and gains a key when it enrols one. */
export type DeviceKeyRow = {
  id: string;
  name: string;
  publicJwk: DevicePublicJwk | null;
  jkt: string | null;
  lastUsed: number;
};

/** A device as a request presents itself: the row, plus whether this credential
 * is a short-lived session one. */
export type AuthenticatedDevice = DeviceKeyRow & {
  /** This device has opted into session credentials, so its long-lived one only
   * buys a new session. */
  sessionOnly: boolean;
  /** This request presented a session credential, not the device's own. */
  fromSession: boolean;
  keyGeneration: number;
};

export function summary(value: HostSession): HostSessionSummary {
  // The host owns the whole transcript, so the count is authoritative even for
  // a thread a desktop has never opened or has only partly paged in.
  const pullRequests = collectionPullRequests(value.session.blocks);
  return {
    projectId: value.projectId,
    revision: value.revision,
    runId: value.runId,
    status: value.status,
    updatedAt: value.updatedAt,
    id: value.session.id,
    cwd: value.session.cwd,
    title: value.session.title,
    harness: value.session.harness as RemoteProvider,
    model: value.session.model,
    runtimeMode: value.session.runtimeMode,
    providerSessionId: value.session.providerSessionId ?? null,
    createdAt: value.createdAt ?? value.updatedAt,
    archived: value.archived,
    pinned: value.pinned,
    linkedWorkItem: value.session.linkedWorkItem,
    ...(pullRequests.length ? { pullRequests } : {}),
    needsInput: sessionNeedsInput(value.session),
    draft: value.session.blocks.some((block) => block.role === "user" && block.draft),
  };
}

/** Unchanged blocks keep their previous stamp. Identity is the fast path;
 * values re-read from disk fall back to a structural comparison. */
export function blockRevisions(
  previous: HostSession | undefined,
  next: HostSession,
): Record<string, number> {
  const before = new Map(
    previous?.session.blocks.map((block) => [block.id, block]),
  );
  const revisions: Record<string, number> = {};
  for (const block of next.session.blocks) {
    const old = before.get(block.id);
    const stamp = previous?.blockRevisions?.[block.id];
    revisions[block.id] =
      old &&
      stamp !== undefined &&
      (old === block || JSON.stringify(old) === JSON.stringify(block))
        ? stamp
        : next.revision;
  }
  return revisions;
}

/** A project row as SQLite stores it: `folders` is the raw JSON column. */
type ProjectRow = {
  id: string;
  cwd: string;
  name: string;
  folders?: string | null;
};

function parseFolders(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value)
      ? value.filter((entry): entry is string => typeof entry === "string")
      : [];
  } catch {
    return [];
  }
}

/** The shape the protocol promises: folders are a list, not a JSON column. */
function publicProject(row: ProjectRow): HostProject {
  return { id: row.id, cwd: row.cwd, name: row.name, folders: parseFolders(row.folders) };
}

/** Two paths that name the same folder on this machine. */
function normalizeFolder(path: string): string {
  const resolved = resolve(path).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" || process.platform === "darwin"
    ? resolved.toLowerCase()
    : resolved;
}

/** Whether a path names the root of a filesystem, where every file lives. */
function isFilesystemRoot(path: string): boolean {
  const resolved = resolve(path);
  return parse(resolved).root === resolved;
}

/** Whether `path` is the host's own data directory or inside it. The database,
 * the attachments and the credentials all live under it, so a grant of any part
 * of it hands a turn what this host keeps private. */
function keepsHostData(dataDir: string, path: string): boolean {
  const inside = relative(dataDir, path);
  return inside === "" || (!inside.startsWith("..") && !isAbsolute(inside));
}

/** Settle background work that no live process can still own after a restart. */
export function reconcileRestoredTasks(value: HostSession): HostSession {
  const session = value.session;
  const tasks = Array.isArray(session.backgroundTaskInfos)
    ? session.backgroundTaskInfos
    : undefined;
  const running = tasks?.filter((task) => task.status === "running") ?? [];
  if (!running.length && !session.backgroundTasks?.length) return value;
  const now = Date.now();
  return {
    ...value,
    session: {
      ...session,
      backgroundTasks: [],
      ...(tasks
        ? {
            backgroundTaskInfos: tasks.map((task) =>
              task.status === "running"
                ? {
                    ...task,
                    status: "failed" as const,
                    completedAt: now,
                    outputTail: "Host restarted; the task's process is gone.",
                  }
                : task,
            ),
          }
        : {}),
    },
  };
}
