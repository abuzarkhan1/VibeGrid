import { nativeModelId } from "../../../../features/sessions/model/models";
import { defaultTextModelId } from "../../../../features/sessions/model/textModelRequest";
import { AcpClient } from "../../core/acp";
import { abortTextPromptRace } from "../../core/abortTextPrompt";
import {
  asRecord,
  extractModelConfigId,
  readConfigOptions,
  resolveSettingConfigId,
  sessionIdFromResult,
  type SessionConfigOption,
} from "../../core/acpProtocol";
import {
  killChild,
  resolveMinimaxBinary,
  spawnChild,
  unwatchChild,
  watchChild,
} from "../../core/child";
import { mergeStream } from "../../core/streamText";
import type { HarnessEvent } from "../../core/types";
import { minimaxSpawnCwd } from "./minimaxProtocol";

const TEXT_CHILD_ID = "vibegrid-minimax-text";
const INIT_TIMEOUT_MS = 60_000;
const REQUEST_TIMEOUT_MS = 20_000;

const CLIENT_CAPABILITIES = {
  fs: { readTextFile: false, writeTextFile: false },
  terminal: false,
  // Without this claim MiniMax may omit configOptions from session/new, which
  // would leave model selection unavailable for text generation.
  session: { configOptions: { boolean: {} } },
};

export type MinimaxTextPromptInput = {
  cwd: string;
  providerAccountId?: string;
  model?: string;
  modelSettings?: Record<string, string>;
  prompt: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onEvent?: (event: HarnessEvent) => void;
};

let turns: Promise<void> = Promise.resolve();

/** Serialized one-shot prompt on an isolated `mcode acp` child. */
export function runMinimaxTextPrompt(
  input: MinimaxTextPromptInput,
): Promise<string> {
  const run = turns.catch(() => undefined).then(() => promptOnce(input));
  turns = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function stopMinimaxTextPrompt(): Promise<void> {
  unwatchChild(TEXT_CHILD_ID);
  await killChild(TEXT_CHILD_ID).catch(() => undefined);
}

async function promptOnce(input: MinimaxTextPromptInput): Promise<string> {
  input.signal?.throwIfAborted();
  const { path, args } = await resolveMinimaxBinary();
  input.signal?.throwIfAborted();

  const state = {
    acpSessionId: "",
    collecting: false,
    output: "",
    onEvent: input.onEvent,
  };
  const acp = new AcpClient(TEXT_CHILD_ID, {
    onNotification: (method, params) => {
      if (method !== "session/update" || !state.collecting) return;
      const previous = state.output;
      state.output = mergeStream(previous, textFromUpdate(params));
      const delta = state.output.slice(previous.length);
      if (delta) state.onEvent?.({ type: "message.delta", text: delta });
    },
    onRequest: (id, method, params) => {
      void handleTextRequest(acp, id, method, params);
    },
  });

  watchChild(
    TEXT_CHILD_ID,
    (line) => acp.pushLine(line),
    () => acp.close(new Error("MiniMax Code text generator exited")),
  );

  let abort: ReturnType<typeof abortTextPromptRace> | undefined;
  try {
    await spawnChild(
      TEXT_CHILD_ID,
      path,
      args,
      minimaxSpawnCwd(path, input.cwd),
      { provider: "minimax", id: input.providerAccountId ?? "default" },
      "minimax",
    );
    await acp.request(
      "initialize",
      {
        protocolVersion: 1,
        clientCapabilities: CLIENT_CAPABILITIES,
        clientInfo: { name: "vibegrid-text", version: "0.1.0" },
      },
      INIT_TIMEOUT_MS,
    );
    const setup = await acp.request<{
      sessionId?: string;
      configOptions?: unknown;
    }>("session/new", { cwd: input.cwd, mcpServers: [] }, REQUEST_TIMEOUT_MS);
    const sessionId = sessionIdFromResult(setup);
    if (!sessionId) throw new Error("MiniMax Code did not return a session id");
    state.acpSessionId = sessionId;
    const configOptions = readConfigOptions(setup.configOptions);
    await applySelection(acp, sessionId, configOptions, input);
    input.signal?.throwIfAborted();

    state.output = "";
    state.collecting = true;
    abort = abortTextPromptRace(input.signal, () =>
      acp.notify("session/cancel", { sessionId }),
    );
    await Promise.race([
      acp.request(
        "session/prompt",
        {
          sessionId,
          prompt: [{ type: "text", text: input.prompt }],
        },
        input.timeoutMs ?? REQUEST_TIMEOUT_MS,
      ),
      ...(abort.promise ? [abort.promise] : []),
    ]);
    if (!state.output.trim()) {
      throw new Error("MiniMax Code returned empty output.");
    }
    return state.output;
  } catch (error) {
    if (state.acpSessionId) {
      await acp
        .notify("session/cancel", { sessionId: state.acpSessionId })
        .catch(() => undefined);
    }
    throw error;
  } finally {
    abort?.detach();
    state.collecting = false;
    state.onEvent = undefined;
    acp.close();
    unwatchChild(TEXT_CHILD_ID);
    await killChild(TEXT_CHILD_ID).catch(() => undefined);
  }
}

async function applySelection(
  acp: AcpClient,
  sessionId: string,
  configOptions: SessionConfigOption[],
  input: MinimaxTextPromptInput,
): Promise<void> {
  const model = nativeModelId(
    input.model ??
      defaultTextModelId("minimax", input.providerAccountId) ??
      "",
  ).trim();
  if (model && model !== "default") {
    const configId = extractModelConfigId(configOptions);
    const option = configOptions.find((entry) => entry.id === configId);
    if (option && option.type !== "boolean") {
      const applied = await setConfig(
        acp,
        sessionId,
        configOptions,
        configId,
        model,
      );
      if (!applied) {
        await acp
          .request(
            "session/set_model",
            { sessionId, modelId: model },
            REQUEST_TIMEOUT_MS,
          )
          .catch(() => undefined);
      }
    } else {
      await acp
        .request(
          "session/set_model",
          { sessionId, modelId: model },
          REQUEST_TIMEOUT_MS,
        )
        .catch(() => undefined);
    }
  }
  for (const [settingId, value] of Object.entries(input.modelSettings ?? {})) {
    const configId = resolveSettingConfigId(configOptions, settingId);
    if (!configId) continue;
    await setConfig(acp, sessionId, configOptions, configId, value);
  }
}

async function setConfig(
  acp: AcpClient,
  sessionId: string,
  configOptions: SessionConfigOption[],
  configId: string,
  value: string,
): Promise<boolean> {
  const option = configOptions.find((entry) => entry.id === configId);
  const isBool = option?.type === "boolean";
  if (isBool && value !== "true" && value !== "false") return false;
  const params: Record<string, unknown> = {
    sessionId,
    configId,
    value: isBool ? value === "true" : value,
  };
  if (isBool) params.type = "boolean";
  try {
    await acp.request(
      "session/set_config_option",
      params,
      REQUEST_TIMEOUT_MS,
    );
    return true;
  } catch {
    return false;
  }
}

async function handleTextRequest(
  acp: AcpClient,
  id: number,
  method: string,
  _params: unknown,
) {
  if (method === "session/request_permission") {
    await acp
      .respond(id, { outcome: { outcome: "cancelled" } })
      .catch(() => undefined);
    return;
  }
  await acp
    .respondError(id, {
      code: -32601,
      message: `Method not found: ${method}`,
    })
    .catch(() => undefined);
}

function textFromUpdate(params: unknown): string {
  const rec = asRecord(params);
  const update = asRecord(rec?.update) ?? rec;
  if (!update) return "";
  const kind = String(
    update.sessionUpdate ?? update.session_update ?? update.type ?? "",
  );
  if (kind !== "agent_message_chunk" && kind !== "agent_message") return "";
  return textFromContent(update.content ?? update.text);
}

function textFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  const rec = asRecord(content);
  if (rec && typeof rec.text === "string") return rec.text;
  if (rec && rec.content != null) return textFromContent(rec.content);
  if (Array.isArray(content)) {
    return content.map((item) => textFromContent(item)).join("");
  }
  return "";
}
