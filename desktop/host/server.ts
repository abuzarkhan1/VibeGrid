import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { hostname, homedir } from "node:os";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { promisify } from "node:util";
import {
  HOST_PROTOCOL_VERSION,
  type HostModelCatalog,
  type RemoteProvider,
} from "../src/features/connections/model/protocol";
import {
  advertisedCapabilities,
} from "./capabilities";
import { HostEngine } from "./engine";
import { writeAttachmentChunk, readAttachmentChunk } from "./attachments";
import type { LinkedWorkItem } from "../src/features/sessions/model/session";
import { parseGithubWorkItemUrl } from "../src/features/sessions/model/sessionWorkItem";
import { SyncTransfers } from "./sync-transfer";
import { policyFor } from "./retry";
import {
  PROOF_WINDOW_SECS,
  thumbprint,
  validatePublicJwk,
  verifyDeviceProof,
  type DeviceProof,
  type DevicePublicJwk,
} from "./deviceProof";
import type { DeviceKeyRow, HostStore } from "./store";
import { HandshakeLimiter } from "./pairing";
import { RequestBudget } from "./budget";
import { browseHostDirectories } from "./browse";
import {
  createHostBranch,
  hostBranches,
  switchHostBranch,
} from "./git-branches";
import {
  createHostWorktree,
  hostWorktrees,
  resolveHostWorktreeAsync,
} from "./git-worktrees";
import {
  createHostPath,
  hostFileDiff,
  hostGitAction,
  hostGitIndex,
  indexHostFiles,
  listHostFiles,
  readHostFile,
  searchHostContent,
  searchHostFiles,
  writeHostFile,
} from "./workspace";
import { WorkspaceCommands } from "./workspace-commands";
import { discoverCodexModels } from "../src/integrations/harness/providers/codex/codexCatalog";
import { discoverClaudeModels } from "../src/integrations/harness/providers/claude/claudeCatalog";
import { discoverCursorModels } from "../src/integrations/harness/providers/cursor/cursorCatalog";
import { discoverGrokModels } from "../src/integrations/harness/providers/grok/grokCatalog";
import { discoverOpenCodeModels } from "../src/integrations/harness/providers/opencode/opencodeCatalog";
import { discoverPiModels, discoverOmpModels } from "../src/integrations/harness/providers/pi/piCatalog";
import { discoverFxModels } from "../src/integrations/harness/providers/fx/fxCatalog";
import { discoverHermesModels } from "../src/integrations/harness/providers/hermes/hermesCatalog";
import { discoverAntigravityModels } from "../src/integrations/harness/providers/antigravity/antigravityCatalog";
import { discoverKimiModels } from "../src/integrations/harness/providers/kimi/kimiCatalog";
import { discoverCommandcodeModels } from "../src/integrations/harness/providers/commandcode/commandcodeCatalog";
import { discoverDevinModels } from "../src/integrations/harness/providers/devin/devinCatalog";
import { discoverMinimaxModels } from "../src/integrations/harness/providers/minimax/minimaxCatalog";
import { setHarnessModels, type AgentModel } from "../src/features/sessions/model/models";
import {
  resolveAntigravityBinary,
  resolveKimiBinary,
  resolveCommandcodeBinary,
  resolveClaudeBinary,
  resolveCodexBinary,
  resolveCursorBinary,
  resolveDevinBinary,
  resolveFxBinary,
  resolveGrokBinary,
  resolveHermesBinary,
  resolveOmpBinary,
  resolveOpenCodeBinary,
  resolvePiBinary,
  resolveMinimaxBinary,
} from "../src/integrations/harness/core/child";

const exec = promisify(execFile);
// Providers also add models server-side, without a CLI update.
const CATALOG_MAX_AGE_MS = 5 * 60_000;
const resolveBinary: Record<RemoteProvider, () => Promise<{ path: string }>> = {
  codex: () => resolveCodexBinary(),
  claude: () => resolveClaudeBinary(),
  cursor: () => resolveCursorBinary(),
  grok: () => resolveGrokBinary(),
  opencode: () => resolveOpenCodeBinary(),
  pi: () => resolvePiBinary(),
  omp: () => resolveOmpBinary(),
  fx: () => resolveFxBinary(),
  hermes: () => resolveHermesBinary(),
  antigravity: () => resolveAntigravityBinary(),
  devin: () => resolveDevinBinary(),
  kimi: () => resolveKimiBinary(),
  commandcode: () => resolveCommandcodeBinary(),
  minimax: () => resolveMinimaxBinary(),
};
// A 1 MiB text file can expand to 6 MiB when JSON escapes control characters.
// Existing files.write sends both the original and replacement contents.
const MAX_BODY = 16 * 1024 * 1024;
const discoverModels: Record<RemoteProvider, (cwd: string) => Promise<AgentModel[]>> = {
  codex: discoverCodexModels,
  claude: discoverClaudeModels,
  cursor: discoverCursorModels,
  grok: discoverGrokModels,
  opencode: discoverOpenCodeModels,
  pi: discoverPiModels,
  omp: discoverOmpModels,
  fx: discoverFxModels,
  hermes: discoverHermesModels,
  antigravity: discoverAntigravityModels,
  devin: discoverDevinModels,
  kimi: discoverKimiModels,
  commandcode: discoverCommandcodeModels,
  minimax: discoverMinimaxModels,
};

async function body(
  request: IncomingMessage,
): Promise<{ value: Record<string, unknown>; text: string }> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error("Request is too large");
    chunks.push(chunk);
  }
  // The text, not the parsed value, is what a device proof signs: a body edited
  // in flight is then a body the host refuses, with no canonical JSON to agree on.
  const text = Buffer.concat(chunks).toString("utf8");
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid request");
  return { value: value as Record<string, unknown>, text };
}

/** Requests that set up a connection rather than use it. They do not stamp a
 * device as "used", which is what lets a first key binding happen at setup. */
const HANDSHAKE_METHODS = new Set([
  "environment.describe",
  "session.open",
  "devices.registerKey",
  "devices.list",
]);

/** Proofs already accepted, so one cannot be replayed inside its window. Kept in
 * the database: an in-memory set forgets everything on restart, and a restart
 * inside the minute a proof is valid would let it through again. */
class StoredProofGuard {
  constructor(private readonly store: HostStore) {}
  claim(deviceId: string, jti: string, now = Date.now()): boolean {
    return this.store.claimProofId(deviceId, jti, now);
  }
}

/** Null when the request is proved, or the sentence to refuse it with. */
function checkProof(input: {
  guard: { claim(deviceId: string, jti: string): boolean };
  device: DeviceKeyRow;
  method: string;
  body: string;
  environmentId: string;
  header: string | string[] | undefined;
}): string | null {
  const jwk = input.device.publicJwk;
  if (!jwk) return null;
  const header = Array.isArray(input.header) ? input.header[0] : input.header;
  if (!header)
    return "This host needs this device to prove itself. Update VibeGrid on this computer, or pair it again.";
  let proof: DeviceProof;
  try {
    const decoded: unknown = JSON.parse(Buffer.from(header, "base64url").toString("utf8"));
    if (!decoded || typeof decoded !== "object") throw new Error("bad proof");
    proof = decoded as DeviceProof;
  } catch {
    return "This request's proof is not valid. Pair this computer again.";
  }
  const failure = verifyDeviceProof({
    jwk,
    method: input.method,
    body: input.body,
    environmentId: input.environmentId,
    proof,
  });
  if (failure) {
    // A proof refused for its moment is almost always two clocks that disagree,
    // so say what this host's clock reads and what the proof claimed.
    const skew = Math.abs(Math.floor(Date.now() / 1_000) - Number(proof.iat));
    return skew > PROOF_WINDOW_SECS
      ? `${failure} This host's clock says ${new Date().toISOString()}; the request was signed for ${new Date(Number(proof.iat) * 1_000).toISOString()}.`
      : failure;
  }
  // Only after the signature checks out is the id worth remembering: an
  // unsigned request must not be able to burn an id a real proof would use.
  if (!input.guard.claim(input.device.id, String(proof.jti)))
    return "This request's proof was already used. Pair this computer again.";
  return null;
}

/** The payload a request id is bound to. A repeat with a different payload is a
 * desktop bug: answering it with the old result would drop the new request. */
function requestSignature(method: string, params: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify({ method, params }))
    .digest("hex");
}

/** Identifies each installed provider CLI. An update changes its real path or
 * modification time, which invalidates the catalog the old version reported. */
async function providerBinaries(providers: RemoteProvider[]): Promise<string> {
  const binaries = await Promise.all(
    providers.map(async (provider) => {
      try {
        const file = await realpath((await resolveBinary[provider]()).path);
        return `${file}:${(await stat(file)).mtimeMs}`;
      } catch {
        return "";
      }
    }),
  );
  return binaries.join("\n");
}

export function createHostServer(
  engine: HostEngine,
  providers: RemoteProvider[],
  lifecycle?: (request: IncomingMessage, response: ServerResponse) => void,
) {
  const catalogs = new Map<
    string,
    { binaries: string; probed: number; catalog: Promise<HostModelCatalog> }
  >();
  const transfers = new SyncTransfers();
  const workspace = new WorkspaceCommands(
    engine.store,
    (projectId, action) => engine.withIdleProject(projectId, action),
  );
  const handshake = new HandshakeLimiter();
  const proofGuard = new StoredProofGuard(engine.store);
  const budget = new RequestBudget();
  const capabilities = advertisedCapabilities();
  const models = async (projectId?: unknown) => {
    const cwd =
      typeof projectId === "string"
        ? engine.store.project(projectId).cwd
        : homedir();
    const binaries = await providerBinaries(providers);
    const cached = catalogs.get(cwd);
    let catalog =
      cached?.binaries === binaries &&
      Date.now() - cached.probed < CATALOG_MAX_AGE_MS
        ? cached.catalog
        : undefined;
    if (!catalog) {
      catalog = (async () => {
        const result: HostModelCatalog = { models: {}, errors: {} };
        await Promise.all(
          providers.map(async (provider) => {
            try {
              const discovered = await discoverModels[provider](cwd);
              result.models[provider] = discovered;
              if (discovered.length) setHarnessModels(provider, discovered);
            } catch (error) {
              result.errors[provider] =
                error instanceof Error ? error.message : String(error);
            }
          }),
        );
        return result;
      })().then(
        (result) => {
          if (
            Object.keys(result.errors).length &&
            catalogs.get(cwd)?.catalog === catalog
          )
            catalogs.delete(cwd);
          return result;
        },
        (error) => {
          if (catalogs.get(cwd)?.catalog === catalog) catalogs.delete(cwd);
          throw error;
        },
      );
      catalogs.set(cwd, { binaries, probed: Date.now(), catalog });
    }
    return catalog;
  };
  return createServer(
    { requestTimeout: 20_000, headersTimeout: 10_000, maxHeaderSize: 8192 },
    async (request, response) => {
      if (request.url === "/lifecycle" && lifecycle) {
        lifecycle(request, response);
        return;
      }
      response.setHeader("Content-Type", "application/json");
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");
      try {
        // Desktop native HTTP supplies credentials. This endpoint intentionally
        // accepts no browser origin and provides no permissive CORS escape hatch.
        if (
          request.headers.origin ||
          request.method !== "POST" ||
          request.url !== "/rpc"
        ) {
          response
            .writeHead(403)
            .end(
              JSON.stringify({ error: "Unsupported request origin or route" }),
            );
          return;
        }
        const token = request.headers.authorization?.match(
          /^Bearer ([A-Za-z0-9_-]{43})$/,
        )?.[1];
        if (
          !token ||
          (!engine.store.authenticated(token) &&
            !engine.store.sessionDevice(token))
        ) {
          // The only unauthenticated operation exchanges a single-use pairing
          // code for one device credential. Every rejection looks the same.
          const { value: input } = await body(request);
          if (input.method !== "pair.exchange") {
            response.writeHead(401).end(
              JSON.stringify({
                error: "Device credential is invalid or revoked",
              }),
            );
            return;
          }
          if (!handshake.attempt(Date.now())) {
            response
              .writeHead(429)
              .end(JSON.stringify({ error: "Too many requests" }));
            return;
          }
          if (input.version !== HOST_PROTOCOL_VERSION)
            throw new Error("Incompatible protocol version");
          const params =
            input.params &&
            typeof input.params === "object" &&
            !Array.isArray(input.params)
              ? (input.params as Record<string, unknown>)
              : {};
          const requestedName =
            typeof params.deviceName === "string"
              ? params.deviceName.trim().slice(0, 100)
              : "";
          // A device may offer its key as it pairs; a client that does not is
          // paired exactly as before, with a credential and no proof.
          let pairingKey: { publicJwk: DevicePublicJwk; jkt: string } | undefined;
          if (params.publicJwk !== undefined) {
            try {
              const publicJwk = validatePublicJwk(params.publicJwk);
              pairingKey = { publicJwk, jkt: thumbprint(publicJwk) };
            } catch (error) {
              response.writeHead(400).end(
                JSON.stringify({
                  error:
                    error instanceof Error ? error.message : "Device key is invalid",
                }),
              );
              return;
            }
          }
          const device = engine.store.redeemPairing(
            typeof params.code === "string" ? params.code : "",
            Date.now(),
            requestedName || "Desktop",
            pairingKey,
          );
          if (!device) {
            response.writeHead(401).end(
              JSON.stringify({ error: "Pairing code is invalid or expired" }),
            );
            return;
          }
          response.end(
            JSON.stringify({
              result: {
                protocolVersion: HOST_PROTOCOL_VERSION,
                environmentId: engine.store.environmentId,
                name: hostname(),
                platform: process.platform,
                capabilities,
                device,
              },
            }),
          );
          return;
        }
        const { value: input, text: rawBody } = await body(request);
        // Reading a request body yields: a device may have been revoked since
        // the headers arrived. Reject it before dispatching any operation.
        const device =
          engine.store.authenticatedDevice(token) ??
          engine.store.sessionDevice(token);
        if (!device) {
          response.writeHead(401).end(JSON.stringify({
            error: "Device credential is invalid or revoked",
          }));
          return;
        }
        // A device that has opened a session keeps its long-lived credential for
        // exactly one thing: opening the next session. A copy of that credential
        // is then worth at most the twelve hours the session has left.
        if (
          device.sessionOnly &&
          !device.fromSession &&
          input.method !== "session.open"
        ) {
          response.writeHead(401).end(JSON.stringify({
            error:
              "This desktop must use a session credential. Open one with session.open.",
          }));
          return;
        }
        if (!budget.take(device.id, Date.now())) {
          response
            .writeHead(429)
            .end(JSON.stringify({ error: "Too many requests" }));
          return;
        }
        // A device that bound a key must prove every request with it. A device
        // that never bound one keeps the bearer credential it has always used,
        // so an older desktop is not locked out by a host update.
        if (device.publicJwk) {
          const failure = checkProof({
            guard: proofGuard,
            device,
            method: String(input.method),
            body: rawBody,
            environmentId: engine.store.environmentId,
            header: request.headers["x-vibegrid-proof"],
          });
          if (failure) {
            response.writeHead(401).end(JSON.stringify({ error: failure }));
            return;
          }
        }
        // Every device is stamped, not only a keyed one: "last used" is what
        // tells a person a device they do not recognise has been working, and it
        // is also what makes a first key binding provable below. The handshake
        // and the enrolment itself do not count: a desktop that connects and
        // then binds its key in the next breath has not been used yet.
        if (!HANDSHAKE_METHODS.has(String(input.method)))
          engine.store.noteDeviceUse(device.id);
        if (input.version !== HOST_PROTOCOL_VERSION)
          throw new Error("Incompatible protocol version");
        if (
          input.method !== "environment.describe" &&
          input.environmentId !== engine.store.environmentId
        )
          throw new Error(
            "Host identity changed; reconnect this machine explicitly",
          );
        const params =
          input.params &&
          typeof input.params === "object" &&
          !Array.isArray(input.params)
            ? (input.params as Record<string, unknown>)
            : {};
        // A request the desktop may repeat carries an id it minted once. A
        // repeat answers with the first answer instead of running again, so a
        // lost response costs a request rather than a second commit.
        const retry = policyFor(String(input.method), params);
        const requestId =
          typeof input.requestId === "string" ? input.requestId.trim() : "";
        if (retry === "dedupe" && requestId) {
          const previous = engine.store.operation(
            String(input.method),
            requestId,
            requestSignature(String(input.method), params),
          );
          if (previous) {
            response.end(
              JSON.stringify({
                result: previous.result,
                // The first answer was too large to keep. The id still proves
                // the call ran, so the desktop must not run it again.
                ...(previous.truncated ? { truncated: true } : {}),
              }),
            );
            return;
          }
        }
        let result: unknown;
        switch (input.method) {
          case "environment.describe":
            result = {
              protocolVersion: HOST_PROTOCOL_VERSION,
              environmentId: engine.store.environmentId,
              name: hostname(),
              platform: process.platform,
              // Older clients validate this list against Codex and Claude only.
              providers: providers.filter((provider) =>
                Array.isArray(params.supportedProviders)
                  ? params.supportedProviders.includes(provider)
                  : provider === "codex" || provider === "claude"
              ),
              capabilities,
            };
            break;
          case "projects.list":
            result = engine.store.projects();
            break;
          case "projects.browse":
            result = await browseHostDirectories(params.path);
            break;
          case "tasks.stop":
            // Authorisation is the paired device's token: a paired device may
            // act on any session in this environment, the same trust boundary
            // every other RPC here uses. The session must still belong to this
            // host, which the engine checks before it reaches a provider.
            await engine.stopBackgroundTask(
              String(params.sessionId ?? ""),
              String(params.taskId ?? ""),
            );
            result = { stopped: true };
            break;
          case "settings.get":
            result = { settings: engine.store.settings() };
            break;
          case "settings.set":
            result = {
              settings: engine.store.setSettings(
                (params.values ?? {}) as Record<string, unknown>
              ),
            };
            break;
          case "projects.remove":
            result = { cwd: engine.store.removeEmptyProject(String(params.cwd ?? "")) };
            break;
          case "projects.open":
            result = await engine.openProject(String(params.cwd ?? ""));
            break;
          case "projects.setFolders":
            result = {
              project: engine.store.setProjectFolders(
                String(params.cwd ?? ""),
                params.folders,
              ),
            };
            break;
          case "models.list":
            result = await models(params.projectId);
            break;
          case "sessions.list": {
            const projectId = String(params.projectId ?? "");
            const project = engine.store.project(projectId);
            const summaries = engine.store.summaries(projectId);
            const paths = [...new Set(summaries.map((session) => session.cwd ?? project.cwd))];
            const branches = new Map(await Promise.all(paths.map(async (cwd) => {
              const branch = await exec("git", ["symbolic-ref", "--quiet", "--short", "HEAD"], {
                cwd, timeout: 2_000,
              }).then(({ stdout }) => stdout.trim()).catch(() => "");
              return [cwd, branch] as const;
            })));
            result = summaries.map((session) => ({
              ...session,
              repo: project.name,
              branch: branches.get(session.cwd ?? project.cwd) || undefined,
              worktreeCwd: session.cwd && session.cwd !== project.cwd
                ? session.cwd : undefined,
            }));
            break;
          }
          case "sessions.update": {
            const sessionId = String(params.sessionId ?? "");
            const current = engine.store.session(sessionId);
            if (current.projectId !== params.projectId)
              throw new Error("Session does not belong to this project");
            const patch: { title?: string; archived?: boolean; pinned?: boolean; linkedWorkItem?: LinkedWorkItem | null } = {};
            if (params.title !== undefined) {
              if (typeof params.title !== "string") throw new Error("Invalid session title");
              patch.title = params.title;
            }
            if (params.archived !== undefined) {
              if (typeof params.archived !== "boolean") throw new Error("Invalid archive value");
              patch.archived = params.archived;
            }
            if (params.pinned !== undefined) {
              if (typeof params.pinned !== "boolean") throw new Error("Invalid pin value");
              patch.pinned = params.pinned;
            }
            if (params.linkedWorkItem !== undefined) {
              const item = params.linkedWorkItem;
              const parsed = item && typeof item === "object" && !Array.isArray(item)
                ? parseGithubWorkItemUrl(String((item as LinkedWorkItem).url ?? ""))
                : null;
              if (item !== null && (
                typeof item !== "object" || Array.isArray(item) ||
                !parsed ||
                parsed.kind !== (item as LinkedWorkItem).kind ||
                parsed.repo !== (item as LinkedWorkItem).repo ||
                parsed.number !== (item as LinkedWorkItem).number ||
                parsed.url !== (item as LinkedWorkItem).url
              )) throw new Error("Invalid linked work item");
              patch.linkedWorkItem = item as LinkedWorkItem | null;
            }
            if (Object.keys(patch).length === 0) throw new Error("No session changes supplied");
            result = engine.updateSession(sessionId, patch);
            break;
          }
          case "sessions.delete": {
            const sessionId = String(params.sessionId ?? "");
            const current = engine.store.session(sessionId);
            if (current.projectId !== params.projectId)
              throw new Error("Session does not belong to this project");
            engine.store.deleteSession(sessionId);
            result = { deleted: true };
            break;
          }
          case "sessions.sync": {
            const sessionId = String(params.sessionId ?? "");
            result = transfers.respond(
              sessionId,
              engine.store.sync(
                sessionId,
                Number.isSafeInteger(params.revision)
                  ? Number(params.revision)
                  : undefined,
              ),
            );
            break;
          }
          case "sessions.syncChunk":
            result = transfers.chunk(
              String(params.sessionId ?? ""),
              String(params.transfer ?? ""),
              Number(params.offset),
            );
            break;
          case "sessions.get": {
            const value = engine.store.session(String(params.sessionId ?? ""));
            result = value.revision === params.revision ? null : value;
            break;
          }
          case "events.read": {
            if (!Number.isSafeInteger(params.after) || Number(params.after) < 0)
              throw new Error("Invalid event cursor");
            result = engine.store.events(
              String(params.sessionId ?? ""),
              Number(params.after),
            );
            break;
          }
          case "commands.dispatch":
            result = engine.command(params);
            break;
          case "attachments.upload":
            result = writeAttachmentChunk(engine.store, params);
            break;
          case "attachments.read":
            result = readAttachmentChunk(engine.store, params);
            break;
          case "session.open": {
            // Takes the device's own credential, gives back a short-lived one.
            // A device that never calls this is never asked for one.
            if (device.fromSession)
              throw new Error("A session credential cannot open a session");
            const issued = engine.store.openSession(device.id);
            if (!issued) throw new Error("This device is no longer registered");
            result = issued;
            break;
          }
          case "devices.registerKey": {
            // Binds a key to the credential that is already in use: only its
            // holder can make this call, and only for itself.
            const publicJwk = validatePublicJwk(params.publicJwk);
            // Replacing a key already needs that key, because a keyed device
            // must prove every request. A *first* key is the one case where the
            // credential alone would do, and a stolen credential could then bind
            // its own key and lock the real desktop out. A device that has never
            // talked to this host binds one as it first connects; one that has a
            // history has to pair again.
            if (!device.publicJwk && device.lastUsed > 0)
              throw new Error(
                "This device has been used before, so it cannot be given a key for the first time. Pair it again.",
              );
            result = {
              bound: engine.store.bindDeviceKey(
                device.id,
                publicJwk,
                thumbprint(publicJwk),
              ),
            };
            break;
          }
          case "devices.list":
            // Who can reach this host, so a person can spot a device they do
            // not recognise. Nothing here is a credential.
            result = {
              devices: engine.store.devices().map((entry) => ({
                ...entry,
                current: entry.id === device.id,
              })),
            };
            break;
          case "devices.revoke": {
            const id = String(params.deviceId ?? "");
            // Revoking the caller is allowed: it is what `revokeSelf` does, and
            // refusing it here would make the list's own row a special case.
            result = { revoked: id ? engine.store.revokeDevice(id) : false };
            break;
          }
          case "devices.revokeSelf":
            // Only the caller's own device. The credential that asked may be
            // the short-lived one, so the device is taken from what the request
            // resolved to rather than from the token it arrived on: looking the
            // token up as a device credential would answer "not found" to a
            // desktop that is very much connected.
            result = { revoked: engine.store.revokeDevice(device.id) };
            break;
          case "git.diff": {
            const project = engine.store.project(
              String(params.projectId ?? ""),
            );
            const diff = await exec(
              "git",
              [
                "-c",
                "core.pager=cat",
                "diff",
                "--no-ext-diff",
                "--no-textconv",
                "HEAD",
                "--",
              ],
              {
                cwd: await resolveHostWorktreeAsync(project.cwd, params.cwd),
                timeout: 10_000,
                maxBuffer: 2 * 1024 * 1024,
              },
            );
            result = diff.stdout;
            break;
          }
          case "git.branches": {
            const project = engine.store.project(
              String(params.projectId ?? ""),
            );
            result = await hostBranches(
              await resolveHostWorktreeAsync(project.cwd, params.cwd),
            );
            break;
          }
          case "git.switch": {
            const project = engine.store.project(
              String(params.projectId ?? ""),
            );
            const cwd = await resolveHostWorktreeAsync(project.cwd, params.cwd);
            result = await engine.withIdleProject(project.id, () =>
              switchHostBranch(cwd, params.branch, params.remote),
            );
            break;
          }
          case "git.createBranch": {
            const project = engine.store.project(
              String(params.projectId ?? ""),
            );
            const cwd = await resolveHostWorktreeAsync(project.cwd, params.cwd);
            result = await engine.withIdleProject(project.id, () =>
              createHostBranch(cwd, params.branch),
            );
            break;
          }
          case "git.worktrees": {
            const project = engine.store.project(
              String(params.projectId ?? ""),
            );
            result = await hostWorktrees(project.cwd);
            break;
          }
          case "git.worktreeCreate": {
            const project = engine.store.project(
              String(params.projectId ?? ""),
            );
            const cwd = await resolveHostWorktreeAsync(project.cwd, params.cwd);
            result = await engine.withIdleProject(project.id, () =>
              createHostWorktree(
                project.cwd,
                params.branch,
                params.base,
                params.existing,
                cwd,
              ),
            );
            workspace.invalidateRoots();
            break;
          }
          case "files.read": {
            const project = engine.store.project(
              String(params.projectId ?? ""),
            );
            result = await readHostFile(
              await resolveHostWorktreeAsync(project.cwd, params.cwd),
              params.path,
            );
            break;
          }
          case "files.list": {
            const project = engine.store.project(
              String(params.projectId ?? ""),
            );
            result = await listHostFiles(
              await resolveHostWorktreeAsync(project.cwd, params.cwd),
              params.path,
            );
            break;
          }
          case "files.index": {
            const project = engine.store.project(
              String(params.projectId ?? ""),
            );
            result = await indexHostFiles(
              await resolveHostWorktreeAsync(project.cwd, params.cwd),
            );
            break;
          }
          case "workspace.run":
            result = (await workspace.run(params.command, params.args)) ?? null;
            break;
          case "files.search": {
            const project = engine.store.project(
              String(params.projectId ?? ""),
            );
            result = await searchHostFiles(
              await resolveHostWorktreeAsync(project.cwd, params.cwd),
              params.query,
            );
            break;
          }
          case "files.searchContent": {
            const project = engine.store.project(
              String(params.projectId ?? ""),
            );
            result = await searchHostContent(
              await resolveHostWorktreeAsync(project.cwd, params.cwd),
              params,
            );
            break;
          }
          case "files.create": {
            const project = engine.store.project(
              String(params.projectId ?? ""),
            );
            result = await createHostPath(
              await resolveHostWorktreeAsync(project.cwd, params.cwd),
              params.parent,
              params.name,
              params.isDir,
            );
            break;
          }
          case "files.write": {
            const project = engine.store.project(
              String(params.projectId ?? ""),
            );
            result =
              (await writeHostFile(
                await resolveHostWorktreeAsync(project.cwd, params.cwd),
                params.path,
                params.expected,
                params.content,
              )) ?? null;
            break;
          }
          case "git.index": {
            const project = engine.store.project(
              String(params.projectId ?? ""),
            );
            result = await hostGitIndex(
              await resolveHostWorktreeAsync(project.cwd, params.cwd),
            );
            break;
          }
          case "git.fileDiff": {
            const project = engine.store.project(
              String(params.projectId ?? ""),
            );
            result = await hostFileDiff(
              await resolveHostWorktreeAsync(project.cwd, params.cwd),
              params.path,
              params.staged === true,
            );
            break;
          }
          case "git.action": {
            const project = engine.store.project(
              String(params.projectId ?? ""),
            );
            const cwd = await resolveHostWorktreeAsync(project.cwd, params.cwd);
            result =
              (await engine.withIdleProject(project.id, () =>
                hostGitAction(
                  cwd,
                  params.action,
                  params.path,
                  params.message,
                  params.content,
                ),
              )) ?? null;
            break;
          }
          default:
            throw new Error("Unsupported host method");
        }
        if (retry === "dedupe" && requestId) {
          engine.store.recordOperation(
            String(input.method),
            requestId,
            requestSignature(String(input.method), params),
            result,
          );
        }
        response.end(JSON.stringify({ result }));
      } catch (error) {
        if (!response.destroyed)
          response.writeHead(400).end(
            JSON.stringify({
              error:
                error instanceof Error ? error.message : "Host request failed",
            }),
          );
      }
    },
  );
}
