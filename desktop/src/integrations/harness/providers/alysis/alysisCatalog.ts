import { setHarnessModels } from "../../../../features/sessions/model/models";
import { AcpClient } from "../../core/acp";
import {
  killChild,
  probeHarnessDir,
  resolveAlysisBinary,
  spawnChild,
  unwatchChild,
  watchChild,
} from "../../core/child";
import {
  ALYSIS_CLIENT_CAPABILITIES_META,
  alysisSpawnCwd,
  isAlysisBroadWorkspaceError,
  isDegradedAlysisPlanCatalog,
  modelsFromSessionNew,
} from "./alysisProtocol";

const PROBE_ID = "vibegrid-alysis-probe";
const INIT_TIMEOUT_MS = 20_000;
// EXTERNAL(Alysis Code): `alysis acp` allocates up to 12s (`_READ_SECONDS`) to query connected
// AI sources over the network during `session/new`, so the probe timeout must leave headroom.
const SESSION_TIMEOUT_MS = 25_000;
let inflight: Promise<void> | null = null;

export function refreshAlysisCatalog(): Promise<void> {
  if (inflight) return inflight;
  inflight = discoverAlysisModels()
    .then((models) => {
      if (models.length > 0) setHarnessModels("alysis", models);
    })
    .catch((error: unknown) => {
      console.debug("[vibegrid] alysis catalog", error);
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

// EXTERNAL(Alysis Code): `session/new` refuses broad workspaces such as `~` or `/tmp`, so the
// catalog probe runs in an idempotent empty scratch folder managed by the backend and falls
// back to it if a supplied directory is rejected as broad.
export async function discoverAlysisModels(workingDirectory?: string) {
  const { path, args } = await resolveAlysisBinary();
  const cwd = workingDirectory || (await probeHarnessDir("alysis"));
  return withAlysisAcp(path, args, cwd, async (acp) => {
    let raw: unknown;
    try {
      raw = await newSession(acp, cwd);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (!workingDirectory || !isAlysisBroadWorkspaceError(detail)) {
        throw error;
      }
      const fallback = await probeHarnessDir("alysis");
      if (fallback === cwd) throw error;
      raw = await newSession(acp, fallback);
    }
    const models = modelsFromSessionNew(raw);
    return isDegradedAlysisPlanCatalog(raw, models) ? [] : models;
  });
}

function newSession(acp: AcpClient, cwd: string): Promise<unknown> {
  return acp.request(
    "session/new",
    { cwd, mcpServers: [] },
    SESSION_TIMEOUT_MS,
  );
}

async function withAlysisAcp<T>(
  path: string,
  args: string[],
  cwd: string,
  use: (acp: AcpClient) => Promise<T>,
): Promise<T> {
  const probeId = `${PROBE_ID}-${crypto.randomUUID()}`;
  const acp = new AcpClient(probeId, {
    onRequest: (id, method) => {
      const response =
        method === "session/request_permission"
          ? acp.respond(id, { outcome: { outcome: "cancelled" } })
          : acp.respondError(id, {
              code: -32601,
              message: `Method not found: ${method}`,
            });
      void response.catch(() => undefined);
    },
  });
  let lastStderr = "";
  watchChild(
    probeId,
    (line) => acp.pushLine(line),
    () =>
      acp.close(
        new Error(
          lastStderr
            ? `Alysis probe exited: ${lastStderr}`
            : "Alysis probe exited",
        ),
      ),
    (line) => {
      const trimmed = line.trim();
      if (trimmed) {
        lastStderr = trimmed;
        console.debug("[vibegrid] alysis probe stderr", trimmed);
      }
    },
  );
  try {
    await spawnChild(
      probeId,
      path,
      args,
      alysisSpawnCwd(path, cwd),
      undefined,
      "alysis",
    );
    await acp.request(
      "initialize",
      {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
          // EXTERNAL(ACP): Compliant ACP servers may omit configOptions from session/new unless
          // the client advertises session.configOptions.boolean support.
          session: { configOptions: { boolean: {} } },
          _meta: ALYSIS_CLIENT_CAPABILITIES_META,
        },
        clientInfo: { name: "vibegrid", version: "0.1.0" },
      },
      INIT_TIMEOUT_MS,
    );
    return await use(acp);
  } finally {
    acp.close();
    unwatchChild(probeId);
    await killChild(probeId).catch(() => undefined);
  }
}
