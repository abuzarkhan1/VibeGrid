import { homeDir } from "../../../../platform/tauri/fs";
import { setHarnessModels } from "../../../../features/sessions/model/models";
import { AcpClient } from "../../core/acp";
import {
  killChild,
  resolveKimiBinary,
  spawnChild,
  unwatchChild,
  watchChild,
} from "../../core/child";
import {
  kimiSpawnCwd,
  modelsFromSessionNew,
  sessionIdFromResult,
} from "./kimiProtocol";

const PROBE_ID = "vibegrid-kimi-probe";
const REQUEST_TIMEOUT_MS = 12_000;
let inflight: Promise<void> | null = null;

export function refreshKimiCatalog(): Promise<void> {
  if (inflight) return inflight;
  inflight = discoverKimiModels()
    .then((models) => {
      if (models.length > 0) setHarnessModels("kimi", models);
    })
    .catch((error: unknown) => {
      // Preserve the last live catalog (or startup seeds) when offline/logged out.
      console.debug("[vibegrid] kimi catalog", error);
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export async function discoverKimiModels(workingDirectory?: string) {
  const { path, args } = await resolveKimiBinary();
  const cwd = workingDirectory ?? (await homeDir());
  return withKimiAcp(path, args, cwd, async (acp) =>
    modelsFromSessionNew(await newSession(acp, cwd)),
  );
}

/** Allocate native conversation IDs without sending any model prompts. */
export async function createKimiTerminalConversations(
  path: string,
  cwd: string,
  count: number,
  isActive: () => boolean,
): Promise<Array<string | undefined>> {
  return withKimiAcp(path, ["acp"], cwd, async (acp) => {
    const ids: Array<string | undefined> = [];
    for (let index = 0; index < count && isActive(); index += 1) {
      try {
        ids.push(sessionIdFromResult(await newSession(acp, cwd)));
      } catch (error) {
        if (ids.length === 0) throw error;
        break;
      }
    }
    return ids;
  });
}

function newSession(acp: AcpClient, cwd: string): Promise<unknown> {
  return acp.request(
    "session/new",
    { cwd, mcpServers: [] },
    REQUEST_TIMEOUT_MS,
  );
}

async function withKimiAcp<T>(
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
  watchChild(
    probeId,
    (line) => acp.pushLine(line),
    () => acp.close(new Error("Kimi probe exited")),
  );
  try {
    await spawnChild(
      probeId,
      path,
      args,
      kimiSpawnCwd(path, cwd),
      undefined,
      "kimi",
    );
    await acp.request(
      "initialize",
      {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
          // Without this claim a compliant agent may omit configOptions from
          // session/new, leaving the catalog with nothing to enumerate.
          session: { configOptions: { boolean: {} } },
        },
        clientInfo: { name: "vibegrid", version: "0.1.0" },
      },
      REQUEST_TIMEOUT_MS,
    );
    return await use(acp);
  } finally {
    acp.close();
    unwatchChild(probeId);
    await killChild(probeId).catch(() => undefined);
  }
}
