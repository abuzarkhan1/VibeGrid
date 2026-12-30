import { setHarnessModels } from "../../../../features/sessions/model/models";
import { AcpClient } from "../../core/acp";
import {
  killChild,
  probeHarnessDir,
  resolveStepcodeBinary,
  spawnChild,
  unwatchChild,
  watchChild,
} from "../../core/child";
import { asRecord, stringField } from "../../core/acpProtocol";
import { modelsFromSessionNew } from "./stepcodeProtocol";

const PROBE_ID = "vibegrid-stepcode-probe";
const REQUEST_TIMEOUT_MS = 30_000;
let inflight: Promise<void> | null = null;

export function refreshStepcodeCatalog(): Promise<void> {
  if (inflight) return inflight;
  inflight = discoverStepcodeModels()
    .then((models) => {
      if (models.length > 0) setHarnessModels("stepcode", models);
    })
    .catch((error: unknown) => {
      console.debug("[vibegrid] stepcode catalog", error);
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export async function discoverStepcodeModels(_workingDirectory?: string) {
  const { path, args } = await resolveStepcodeBinary();
  const cwd = await probeHarnessDir("stepcode");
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
    () => acp.close(new Error("Step Code probe exited")),
  );
  try {
    await spawnChild(probeId, path, args, cwd, undefined, "stepcode");
    await acp.request(
      "initialize",
      {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
        },
        clientInfo: { name: "vibegrid", version: "0.1.0" },
      },
      REQUEST_TIMEOUT_MS,
    );
    return modelsFromSessionNew(await openProbeSession(acp, cwd));
  } finally {
    acp.close();
    unwatchChild(probeId);
    await killChild(probeId).catch(() => undefined);
  }
}

// EXTERNAL(Step Code): `session/new` always writes a session to the user's Step history and
// ACP has no delete method, so the probe resumes its earlier session instead of adding one.
async function openProbeSession(acp: AcpClient, cwd: string): Promise<unknown> {
  try {
    const listed = asRecord(
      await acp.request("session/list", { cwd }, REQUEST_TIMEOUT_MS),
    );
    const sessions = Array.isArray(listed?.sessions) ? listed.sessions : [];
    const sessionId = stringField(asRecord(sessions[0]) ?? {}, "sessionId");
    if (sessionId) {
      return await acp.request(
        "session/resume",
        { sessionId, cwd, mcpServers: [] },
        REQUEST_TIMEOUT_MS,
      );
    }
  } catch {
  }
  return acp.request(
    "session/new",
    { cwd, mcpServers: [] },
    REQUEST_TIMEOUT_MS,
  );
}
