import { setHarnessModels } from "../../../../features/sessions/model/models";
import { AcpClient } from "../../core/acp";
import {
  killChild,
  probeHarnessDir,
  resolveCodebuddyBinary,
  spawnChild,
  unwatchChild,
  watchChild,
} from "../../core/child";
import { modelsFromSessionNew } from "./codebuddyProtocol";

const PROBE_ID = "vibegrid-codebuddy-probe";
const REQUEST_TIMEOUT_MS = 30_000;
let inflight: Promise<void> | null = null;

export function refreshCodebuddyCatalog(): Promise<void> {
  if (inflight) return inflight;
  inflight = discoverCodebuddyModels()
    .then((models) => {
      if (models.length > 0) setHarnessModels("codebuddy", models);
    })
    .catch((error: unknown) => {
      console.debug("[vibegrid] codebuddy catalog", error);
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export async function discoverCodebuddyModels(_workingDirectory?: string) {
  const { path, args } = await resolveCodebuddyBinary();
  const cwd = await probeHarnessDir("codebuddy");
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
    () => acp.close(new Error("WorkBuddy Code probe exited")),
  );
  try {
    // EXTERNAL(WorkBuddy Code): Without this flag every probe adds a session to the user's history.
    const probeArgs = [...args, "--no-session-persistence"];
    await spawnChild(probeId, path, probeArgs, cwd, undefined, "codebuddy");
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
    return modelsFromSessionNew(
      await acp.request(
        "session/new",
        { cwd, mcpServers: [] },
        REQUEST_TIMEOUT_MS,
      ),
    );
  } finally {
    acp.close();
    unwatchChild(probeId);
    await killChild(probeId).catch(() => undefined);
  }
}
