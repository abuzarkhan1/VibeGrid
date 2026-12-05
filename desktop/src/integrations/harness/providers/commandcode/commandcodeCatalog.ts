import { homeDir } from "../../../../platform/tauri/fs";
import { setHarnessModels } from "../../../../features/sessions/model/models";
import { AcpClient } from "../../core/acp";
import {
  killChild,
  resolveCommandcodeBinary,
  spawnChild,
  unwatchChild,
  watchChild,
} from "../../core/child";
import {
  commandcodeSpawnCwd,
  modelsFromSessionNew,
  sessionIdFromResult,
} from "./commandcodeProtocol";

const PROBE_ID = "vibegrid-commandcode-probe";
const REQUEST_TIMEOUT_MS = 12_000;
let inflight: Promise<void> | null = null;

export function refreshCommandcodeCatalog(): Promise<void> {
  if (inflight) return inflight;
  inflight = discoverCommandcodeModels()
    .then((models) => {
      if (models.length > 0) setHarnessModels("commandcode", models);
    })
    .catch((error: unknown) => {
      // Preserve the last live catalog (or startup seeds) when offline/logged out.
      console.debug("[vibegrid] commandcode catalog", error);
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export async function discoverCommandcodeModels(workingDirectory?: string) {
  const { path, args } = await resolveCommandcodeBinary();
  const cwd = workingDirectory ?? (await homeDir());
  return withCommandcodeAcp(path, args, cwd, async (acp) =>
    modelsFromSessionNew(await newSession(acp, cwd)),
  );
}

/** Allocate native conversation IDs without sending any model prompts. */
export async function createCommandcodeTerminalConversations(
  path: string,
  cwd: string,
  count: number,
  isActive: () => boolean,
): Promise<Array<string | undefined>> {
  return withCommandcodeAcp(path, ["acp"], cwd, async (acp) => {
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

async function withCommandcodeAcp<T>(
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
    () => acp.close(new Error("Commandcode probe exited")),
  );
  try {
    await spawnChild(
      probeId,
      path,
      args,
      commandcodeSpawnCwd(path, cwd),
      undefined,
      "commandcode",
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
