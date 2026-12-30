import { nativeModelId } from "../../../../features/sessions/model/models";
import { sameProviderAccountId } from "../../../../features/providers/model/providerAccounts";
import type { RuntimeMode } from "../../../../features/sessions/model/session";
import { AcpSubagents } from "../../core/acpSubagents";
import { acpBrowserServers } from "../../core/acp";
import { DevinSubagents } from "./devinSubagents";
import {
  killChild,
  resolveDevinBinary,
  spawnChild,
  unwatchChild,
  watchChild,
} from "../../core/child";
import { JsonRpcClient, type JsonRpcId } from "../../core/jsonRpc";
import { throwIfTurnAborted } from "../turnCancellation";
import type { NativeCommand } from "../../core/nativeCommands";
import type {
  ApprovalDecision,
  CompactContextInput,
  HarnessEvent,
  HarnessSessionInput,
  SendTurnInput,
  SteerTurnInput,
} from "../../core/types";
import {
  asRecord,
  permissionOptionId,
  permissionRequestFromAcp,
  readConfigOptions,
  resolveSettingConfigId,
  sessionIdFromResult,
  type SessionConfigOption,
} from "../../core/acpProtocol";
import { readDevinApiKey } from "./devinAuth";
import {
  DEVIN_AUTH_HELP,
  devinAsksBeforeEdits,
  devinAuthenticateParams,
  devinAuthMethodId,
  devinCommandsFromUpdate,
  devinEventsFromUpdate,
  devinModelChoices,
  devinModelFamilies,
  devinModelValue,
  devinModeId,
  devinNearestEffort,
  devinPermissionCommand,
  devinPromptBlocks,
  devinRestoreError,
  devinSessionMissing,
  devinSessionTitle,
  devinStartupError,
  devinToolInfo,
  devinTurnError,
  type DevinModeId,
  type DevinModelFamily,
  type DevinToolInfo,
} from "./devinProtocol";

type Live = {
  threadId: string;
  subagents: AcpSubagents;
  devinSubagents: DevinSubagents;
  rpc: JsonRpcClient;
  acpSessionId: string;
  cwd: string;
  providerAccountId?: string;
  asksBeforeEdits: boolean;
  staleModel?: string;
  configOptions: SessionConfigOption[];
  modelFamilies: DevinModelFamily[];
  modeId: DevinModeId | "";
  muteUpdates: boolean;
  cancelled: boolean;
  promptInFlight: boolean;
  runtimeMode: RuntimeMode;
  planning: boolean;
  onEvent: (event: HarnessEvent) => void;
  approvals: Map<number, (decision: ApprovalDecision) => void>;
  tools: Map<string, DevinToolInfo>;
  turns: Promise<void>;
};

type Resume = {
  acpSessionId: string;
  cwd: string;
  providerAccountId?: string;
};

type Startup = {
  rpc: JsonRpcClient | null;
  stopped: boolean;
  cancelled: boolean;
};

const INIT_TIMEOUT_MS = 20_000;
const AUTH_TIMEOUT_MS = 5 * 60_000;
const SESSION_TIMEOUT_MS = 45_000;
const CONTROL_TIMEOUT_MS = 20_000;
const PROMPT_TIMEOUT_MS = 30 * 60_000;
const TITLE_TIMEOUT_MS = 90_000;
const TITLE_LIMIT = 50;

export const DEVIN_CLIENT_CAPABILITIES = {
  fs: { readTextFile: false, writeTextFile: false },
  terminal: false,
  session: { configOptions: { boolean: {} } },
  // EXTERNAL(Devin CLI): Devin ACP requires _meta["cognition.ai/subagentSupport"]: true to
  // stream each subagent's own thoughts and replies tagged with its agent ID.
  _meta: { "cognition.ai/subagentSupport": true },
};

const liveByThread = new Map<string, Live>();
const resumeByThread = new Map<string, Resume>();
const startups = new Map<string, Startup>();
const commandsByThread = new Map<string, NativeCommand[]>();
const commandListeners = new Set<
  (threadId: string, commands: NativeCommand[]) => void
>();
const titleWaiters = new Map<string, Set<(title: string) => void>>();
let approvalSeq = 0;

export async function sendDevinTurn(input: SendTurnInput): Promise<void> {
  await runTurn(input, async (live) => {
    await applyModelSelection(live, input);
    if (live.cancelled || input.signal?.aborted) return;
    await applyRuntimeMode(live, input.runtimeMode, live.planning);
    if (live.cancelled || input.signal?.aborted) return;
    await prompt(
      live,
      devinPromptBlocks(input.text, input.attachments),
      input.signal,
    );
  });
}

export async function compactDevinContext(
  input: CompactContextInput,
): Promise<void> {
  await runTurn(input, (live) => prompt(live, devinPromptBlocks("/compact")));
}

async function runTurn(
  input: HarnessSessionInput & { signal?: AbortSignal },
  body: (live: Live) => Promise<void>,
): Promise<void> {
  if (input.signal?.aborted) return;
  const live = await ensureLive(input);
  if (!live || input.signal?.aborted) return;

  live.onEvent = input.onEvent;
  live.runtimeMode = input.runtimeMode;
  live.planning = input.intent === "plan";
  live.turns = live.turns
    .catch(() => undefined)
    .then(async () => {
      if (input.signal?.aborted) return;
      live.cancelled = false;
      live.muteUpdates = false;
      try {
        await body(live);
      } catch (error) {
        if (live.cancelled) return;
        throw error;
      }
    });

  try {
    await live.turns;
  } catch (error) {
    if (liveByThread.get(input.sessionId) === live) {
      await stopDevinSession(input.sessionId);
    }
    throw error;
  }
}

export async function steerDevinTurn(_input: SteerTurnInput): Promise<void> {
  throw new Error("Devin does not support steering an in-flight turn");
}

export function respondDevinApproval(
  sessionId: string,
  requestId: number,
  decision: ApprovalDecision,
): void {
  liveByThread.get(sessionId)?.approvals.get(requestId)?.(decision);
}

export async function cancelDevinTurn(sessionId: string): Promise<void> {
  const live = liveByThread.get(sessionId);
  if (!live) {
    const startup = startups.get(sessionId);
    if (startup) startup.cancelled = true;
    return;
  }
  live.cancelled = true;
  live.muteUpdates = true;
  resolveApprovals(live);
  live.rpc.rejectPending(new Error("cancelled"));
  await live.rpc
    .notify("session/cancel", { sessionId: live.acpSessionId })
    .catch(() => undefined);
}

export async function stopDevinSession(sessionId: string): Promise<void> {
  const startup = startups.get(sessionId);
  if (startup) {
    startups.delete(sessionId);
    startup.stopped = true;
    startup.rpc?.close(new Error("Devin session stopped"));
  }
  const live = liveByThread.get(sessionId);
  liveByThread.delete(sessionId);
  if (live) {
    live.muteUpdates = true;
    live.cancelled = true;
    resolveApprovals(live);
    live.rpc.close();
  }
  unwatchChild(sessionId);
  await killChild(sessionId).catch(() => undefined);
}

export async function forgetDevinSession(sessionId: string): Promise<void> {
  resumeByThread.delete(sessionId);
  commandsByThread.delete(sessionId);
  await stopDevinSession(sessionId);
}

export function bindDevinSession(
  threadId: string,
  acpSessionId: string,
  cwd: string,
  providerAccountId?: string,
): void {
  const sessionId = acpSessionId.trim();
  if (!threadId || !sessionId || !cwd.trim()) return;
  resumeByThread.set(threadId, {
    acpSessionId: sessionId,
    cwd,
    providerAccountId,
  });
}

export function devinSessionCommands(
  threadId: string,
): NativeCommand[] | undefined {
  return commandsByThread.get(threadId);
}

export function subscribeDevinCommands(
  listener: (threadId: string, commands: NativeCommand[]) => void,
): () => void {
  commandListeners.add(listener);
  return () => {
    commandListeners.delete(listener);
  };
}

export function waitForDevinSessionTitle(
  threadId: string,
  timeoutMs = TITLE_TIMEOUT_MS,
): Promise<string | null> {
  return new Promise((resolve) => {
    let waiters = titleWaiters.get(threadId);
    if (!waiters) titleWaiters.set(threadId, (waiters = new Set()));
    const done = (title: string | null) => {
      clearTimeout(timer);
      waiters.delete(onTitle);
      if (waiters.size === 0 && titleWaiters.get(threadId) === waiters)
        titleWaiters.delete(threadId);
      resolve(title);
    };
    const onTitle = (title: string) => done(title.slice(0, TITLE_LIMIT).trim());
    const timer = setTimeout(() => done(null), timeoutMs);
    waiters.add(onTitle);
  });
}

export async function startDevinAcp(
  childId: string,
  cwd: string,
  rpc: JsonRpcClient,
  options: {
    allowBrowser?: boolean;
    askBeforeEdits?: boolean;
    signal?: AbortSignal;
    providerAccountId?: string;
  } = {},
): Promise<void> {
  const { path } = await resolveDevinBinary();
  throwIfTurnAborted(options.signal);
  const apiKey = await readDevinApiKey(path, options.providerAccountId);
  throwIfTurnAborted(options.signal);
  if (!apiKey && options.allowBrowser === false) {
    throw new Error(`Devin is not logged in. ${DEVIN_AUTH_HELP}`);
  }
  if (rpc.isClosed) throw new Error("Devin session stopped");
  throwIfTurnAborted(options.signal);
  await spawnChild(
    childId,
    path,
    ["acp"],
    cwd,
    { provider: "devin", id: options.providerAccountId ?? "default" },
    "devin",
    undefined,
    options.askBeforeEdits,
  );
  throwIfTurnAborted(options.signal);
  let init: unknown;
  try {
    init = await rpc.request(
      "initialize",
      {
        protocolVersion: 1,
        clientCapabilities: DEVIN_CLIENT_CAPABILITIES,
        clientInfo: { name: "vibegrid", version: "0.1.0" },
      },
      INIT_TIMEOUT_MS,
    );
  } catch (error) {
    throw devinStartupError(error);
  }
  throwIfTurnAborted(options.signal);
  try {
    await rpc.request(
      "authenticate",
      devinAuthenticateParams(devinAuthMethodId(init), apiKey),
      apiKey ? INIT_TIMEOUT_MS : AUTH_TIMEOUT_MS,
    );
  } catch (error) {
    throw devinStartupError(error);
  }
  throwIfTurnAborted(options.signal);
}

async function ensureLive(
  input: HarnessSessionInput & { signal?: AbortSignal },
): Promise<Live | null> {
  const existing = liveByThread.get(input.sessionId);
  const sameCwd = existing?.cwd === input.cwd;
  if (
    existing &&
    sameCwd &&
    sameProviderAccountId(existing.providerAccountId, input.providerAccountId) &&
    existing.asksBeforeEdits === devinAsksBeforeEdits(input.runtimeMode)
  ) {
    existing.onEvent = input.onEvent;
    existing.runtimeMode = input.runtimeMode;
    existing.planning = input.intent === "plan";
    return existing;
  }
  if (existing) {
    if (
      !sameCwd ||
      !sameProviderAccountId(existing.providerAccountId, input.providerAccountId)
    )
      resumeByThread.delete(input.sessionId);
    await stopDevinSession(input.sessionId);
    throwIfTurnAborted(input.signal);
  }

  const startup: Startup = { rpc: null, stopped: false, cancelled: false };
  startups.set(input.sessionId, startup);
  try {
    const live = await startLive(input, startup);
    return startup.cancelled ? null : live;
  } catch (error) {
    if (startup.stopped || input.signal?.aborted) return null;
    throw error;
  } finally {
    if (startups.get(input.sessionId) === startup)
      startups.delete(input.sessionId);
  }
}

async function startLive(
  input: HarnessSessionInput & { signal?: AbortSignal },
  startup: Startup,
): Promise<Live> {
  const resume = resumeByThread.get(input.sessionId);
  const canLoad =
    resume != null &&
    resume.cwd === input.cwd &&
    sameProviderAccountId(resume.providerAccountId, input.providerAccountId);
  if (resume && !canLoad) resumeByThread.delete(input.sessionId);

  const liveRef: { current: Live | null } = { current: null };
  const muteGate = { current: false };
  const rpc = new JsonRpcClient(
    input.sessionId,
    {
      onNotification: (method, params) => {
        if (method !== "session/update") return;
        handleUpdate(
          input.sessionId,
          liveRef.current,
          params,
          muteGate.current,
        );
      },
      onRequest: (id, method, params) => {
        const live = liveRef.current;
        if (live && method === "session/request_permission") {
          void handlePermission(live, id, params).catch(() => undefined);
          return;
        }
        void rpc
          .respondError(id, {
            code: -32601,
            message: `Method not found: ${method}`,
          })
          .catch(() => undefined);
      },
    },
    { includeJsonrpc: true, label: "devin" },
  );
  startup.rpc = rpc;

  const emit = (event: HarnessEvent) => {
    (liveRef.current?.onEvent ?? input.onEvent)(event);
  };
  watchChild(
    input.sessionId,
    (line) => rpc.pushLine(line),
    (code) => {
      const live = liveRef.current;
      if (live) {
        live.cancelled = true;
        resolveApprovals(live);
      }
      rpc.close(new Error("Devin exited"));
      if (liveByThread.get(input.sessionId) === live)
        liveByThread.delete(input.sessionId);
      emit({ type: "session.ended", code });
    },
    (line) => {
      console.debug("[vibegrid] devin stderr", line);
    },
  );

  try {
    const asksBeforeEdits = devinAsksBeforeEdits(input.runtimeMode);
    await startDevinAcp(input.sessionId, input.cwd, rpc, {
      askBeforeEdits: asksBeforeEdits,
      signal: input.signal,
      providerAccountId: input.providerAccountId,
    });
    throwIfTurnAborted(input.signal);

    const mcpServers = await acpBrowserServers(input.sessionId);
    throwIfTurnAborted(input.signal);

    let setup: unknown;
    let acpSessionId: string | undefined;
    let didLoad = false;
    if (canLoad && resume) {
      // EXTERNAL(ACP): ACP session/load replays the entire conversation history as
      // session/update notifications.
      muteGate.current = true;
      try {
        setup = await rpc.request(
          "session/load",
          { sessionId: resume.acpSessionId, cwd: input.cwd, mcpServers },
          SESSION_TIMEOUT_MS,
        );
        throwIfTurnAborted(input.signal);
        acpSessionId = sessionIdFromResult(setup) ?? resume.acpSessionId;
        didLoad = true;
      } catch (error) {
        if (input.signal?.aborted) throw error;
        if (startup.stopped || !devinSessionMissing(error)) {
          throw devinRestoreError(error);
        }
        setup = undefined;
      } finally {
        muteGate.current = false;
      }
    }

    if (!acpSessionId) {
      try {
        setup = await rpc.request(
          "session/new",
          { cwd: input.cwd, mcpServers },
          SESSION_TIMEOUT_MS,
        );
      } catch (error) {
        throw devinStartupError(error);
      }
      throwIfTurnAborted(input.signal);
      acpSessionId = sessionIdFromResult(setup);
      if (acpSessionId && canLoad) {
        emit({
          type: "status",
          text: "Devin could not restore the previous conversation — starting a new session.",
        });
      }
    }
    if (!acpSessionId) throw new Error("Devin did not return a session id");
    if (startup.stopped) throw new Error("Devin session stopped");
    throwIfTurnAborted(input.signal);

    const live: Live = {
      threadId: input.sessionId,
      subagents: new AcpSubagents(),
      devinSubagents: new DevinSubagents(),
      rpc,
      acpSessionId,
      cwd: input.cwd,
      providerAccountId: input.providerAccountId,
      asksBeforeEdits,
      configOptions: readConfigOptions(asRecord(setup)?.configOptions),
      modelFamilies: devinModelFamilies(devinModelChoices(setup)),
      modeId: "",
      muteUpdates: didLoad,
      cancelled: false,
      promptInFlight: false,
      runtimeMode: input.runtimeMode,
      planning: input.intent === "plan",
      onEvent: input.onEvent,
      approvals: new Map(),
      tools: new Map(),
      turns: Promise.resolve(),
    };
    liveRef.current = live;
    liveByThread.set(input.sessionId, live);
    resumeByThread.set(input.sessionId, {
      acpSessionId,
      cwd: input.cwd,
      providerAccountId: input.providerAccountId,
    });
    live.onEvent({
      type: "session.providerBound",
      providerSessionId: acpSessionId,
    });
    live.onEvent({ type: "session.started" });
    return live;
  } catch (error) {
    rpc.close(error instanceof Error ? error : new Error(String(error)));
    const superseded =
      startup.stopped &&
      (startups.has(input.sessionId) || liveByThread.has(input.sessionId));
    if (!superseded) {
      unwatchChild(input.sessionId);
      await killChild(input.sessionId).catch(() => undefined);
    }
    throw error;
  }
}

async function applyModelSelection(
  live: Live,
  input: HarnessSessionInput,
): Promise<void> {
  const nativeId = nativeModelId(input.model).trim();
  const modelId = devinModelValue(
    live.modelFamilies,
    nativeId,
    input.modelSettings,
  );
  const family = live.modelFamilies.find(
    (item) =>
      item.key === nativeId ||
      item.variants.some((variant) => variant.value === modelId),
  );
  const offered = live.modelFamilies.some((item) =>
    item.variants.some((variant) => variant.value === modelId),
  );
  if (modelId && modelId !== "default") {
    // EXTERNAL(Devin CLI): Devin rejects model IDs it no longer lists (such as after CLI model
    // renames), which would fail every turn of a previously saved session.
    if (offered || live.modelFamilies.length === 0) {
      await setConfigOption(live, "model", modelId);
    } else if (live.staleModel !== modelId) {
      live.staleModel = modelId;
      live.onEvent({
        type: "status",
        text: `Devin no longer offers the model "${modelId}"; using its current model. Pick another model to change it.`,
      });
    }
  }
  for (const [settingId, value] of Object.entries(input.modelSettings ?? {})) {
    if (settingId === "fast") continue;
    if (settingId === "effort") {
      const spent =
        !!family &&
        (family.variants.some((variant) => variant.fusion) ||
          (family.variants.length > 1 &&
            family.variants.some((variant) => variant.effort)));
      if (spent) continue;
    }
    const configId = resolveSettingConfigId(live.configOptions, settingId);
    if (!configId || configId === "model" || configId === "mode") continue;
    // EXTERNAL(Devin CLI): Devin thought_level options vary per model, and passing an
    // unsupported value fails turns with Invalid params.
    const option = live.configOptions.find((entry) => entry.id === configId);
    const next =
      option?.choices && !option.choices.includes(value)
        ? settingId === "effort"
          ? devinNearestEffort(value, option.choices)
          : null
        : value;
    if (next) await setConfigOption(live, configId, next);
  }
}

async function setConfigOption(
  live: Live,
  configId: string,
  value: string,
): Promise<void> {
  const current = live.configOptions.find((option) => option.id === configId);
  if (!current || String(current.currentValue ?? "") === value) return;
  const result = await live.rpc.request(
    "session/set_config_option",
    { sessionId: live.acpSessionId, configId, value },
    CONTROL_TIMEOUT_MS,
  );
  const options = asRecord(result)?.configOptions;
  if (Array.isArray(options)) live.configOptions = readConfigOptions(options);
}

async function applyRuntimeMode(
  live: Live,
  runtimeMode: RuntimeMode,
  planning: boolean,
): Promise<void> {
  const modeId = devinModeId(runtimeMode, planning);
  if (modeId === live.modeId) return;
  await live.rpc.request(
    "session/set_mode",
    { sessionId: live.acpSessionId, modeId },
    CONTROL_TIMEOUT_MS,
  );
  live.modeId = modeId;
}

async function prompt(
  live: Live,
  blocks: ReturnType<typeof devinPromptBlocks>,
  signal?: AbortSignal,
): Promise<void> {
  if (blocks.length === 0) return;
  if (signal?.aborted) return;
  live.promptInFlight = true;
  try {
    const result = await live.rpc.request(
      "session/prompt",
      { sessionId: live.acpSessionId, prompt: blocks },
      PROMPT_TIMEOUT_MS,
      { idle: true },
    );
    const stopReason = asRecord(result)?.stopReason;
    if (live.cancelled || stopReason === "cancelled") return;
    if (stopReason != null && stopReason !== "end_turn") {
      live.onEvent({
        type: "session.error",
        message: `Devin ended the turn (${String(stopReason)}).`,
      });
      return;
    }
    live.onEvent({ type: "message.completed" });
    live.onEvent({ type: "reasoning.completed" });
  } catch (error) {
    if (live.cancelled) return;
    const failure = devinTurnError(error);
    live.onEvent({ type: "session.error", message: failure.message });
    throw failure;
  } finally {
    live.promptInFlight = false;
  }
}

function handleUpdate(
  threadId: string,
  live: Live | null,
  params: unknown,
  muted: boolean,
): void {
  const commands = devinCommandsFromUpdate(params);
  if (commands) {
    commandsByThread.set(threadId, commands);
    for (const listener of commandListeners) listener(threadId, commands);
    return;
  }
  const title = devinSessionTitle(params);
  if (title) {
    for (const waiter of [...(titleWaiters.get(threadId) ?? [])]) waiter(title);
    return;
  }
  if (!live) return;
  const update = asRecord(asRecord(params)?.update);
  if (
    update?.sessionUpdate === "config_option_update" &&
    Array.isArray(update.configOptions)
  ) {
    live.configOptions = readConfigOptions(update.configOptions);
    const choices = devinModelChoices(update.configOptions);
    if (choices.length > 0) live.modelFamilies = devinModelFamilies(choices);
    return;
  }
  if (update?.sessionUpdate === "current_mode_update") {
    const mode = update.currentModeId;
    if (typeof mode === "string") live.modeId = mode as DevinModeId;
    return;
  }
  const tool = devinToolInfo(params);
  if (tool) {
    const previous = live.tools.get(tool.callId) ?? {};
    live.tools.set(tool.callId, {
      title: tool.info.title ?? previous.title,
      kind: tool.info.kind ?? previous.kind,
      preview: tool.info.preview ?? previous.preview,
    });
  }
  if (muted || live.muteUpdates) return;
  const routed = live.devinSubagents.translate(
    params,
    devinEventsFromUpdate(params),
  );
  for (const event of live.subagents.route(routed.params, routed.events)) {
    live.onEvent(event);
  }
}

async function handlePermission(
  live: Live,
  id: JsonRpcId,
  params: unknown,
): Promise<void> {
  const request = permissionRequestFromAcp(params);
  // EXTERNAL(Devin CLI): Devin permission requests identify the tool only by callId without
  // repeating the tool row description.
  const known = request.callId ? live.tools.get(request.callId) : undefined;
  const command = devinPermissionCommand(params);
  const kind = request.kind ?? known?.kind;
  const title =
    request.title !== "Permission"
      ? request.title
      : (known?.title ?? (command ? `Run ${command}` : "Permission"));
  const preview = request.preview ?? known?.preview;

  let optionId: string | null;
  if (
    !live.promptInFlight ||
    live.cancelled ||
    live.muteUpdates ||
    request.optionIds.length === 0
  ) {
    optionId = null;
  } else if (live.planning) {
    optionId = oneTimeOptionId(
      kind === "read" || kind === "search" ? "allow" : "deny",
      request.optionIds,
      request.optionKinds,
    );
  } else if (live.runtimeMode === "full-access") {
    optionId = permissionOptionId(
      "allow",
      request.optionIds,
      request.optionKinds,
    );
  } else {
    const requestId = ++approvalSeq;
    const pending = new Promise<ApprovalDecision>((resolve) => {
      live.approvals.set(requestId, resolve);
    });
    live.onEvent({
      type: "approval.requested",
      requestId,
      title,
      kind,
      callId: request.callId,
      preview,
    });
    const decision = await pending;
    live.approvals.delete(requestId);
    live.onEvent({ type: "approval.resolved", requestId, decision });
    optionId = live.cancelled
      ? null
      : oneTimeOptionId(decision, request.optionIds, request.optionKinds);
  }
  await live.rpc.respond(id, {
    outcome: optionId
      ? { outcome: "selected", optionId }
      : { outcome: "cancelled" },
  });
}

// EXTERNAL(Devin CLI): Devin's allow_always permission option (switch_bypass) flips the entire
// session into bypass mode rather than allowing a single action type.
function oneTimeOptionId(
  decision: ApprovalDecision,
  optionIds: string[],
  optionKinds: Record<string, string>,
): string | null {
  if (decision !== "allow")
    return permissionOptionId(decision, optionIds, optionKinds);
  return (
    optionIds.find((id) => optionKinds[id] === "allow_once") ??
    optionIds.find(
      (id) => !optionKinds[id] && (id === "allow_once" || id === "allow-once"),
    ) ??
    null
  );
}

function resolveApprovals(live: Live): void {
  for (const resolve of live.approvals.values()) resolve("deny");
  live.approvals.clear();
}
