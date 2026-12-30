import { nativeModelId } from "../../../../features/sessions/model/models";
import { AcpSubagents } from "../../core/acpSubagents";
import type { RuntimeMode } from "../../../../features/sessions/model/session";
import { AcpClient, acpBrowserServers, type AcpHandlers } from "../../core/acp";
import {
  killChild,
  resolveAntigravityBinary,
  spawnChild,
  unwatchChild,
  watchChild,
} from "../../core/child";
import { modelNotAppliedEvent } from "../../core/turnOutcome";
import {
  autoPermissionOption,
  asRecord,
  availableModesFromSessionSetup,
  eventsFromAcpUpdate,
  extractModelConfigId,
  antigravityModeId,
  antigravityPromptBlocks,
  antigravitySpawnCwd,
  permissionOptionId,
  permissionRequestFromAcp,
  readConfigOptions,
  resolveSettingConfigId,
  sessionIdFromResult,
  type SessionConfigOption,
} from "./antigravityProtocol";
import type {
  ApprovalDecision,
  HarnessEvent,
  SendTurnInput,
  SteerTurnInput,
} from "../../core/types";

type SessionSetupResult = {
  sessionId?: string;
  session_id?: string;
  configOptions?: unknown;
  modes?: unknown;
};

type Live = {
  threadId: string;
  childKey: string;
  subagents: AcpSubagents;
  acp: AcpClient;
  acpSessionId: string;
  cwd: string;
  additionalFolders: readonly string[];
  modelConfigId: string;
  rejectedModel?: string;
  configOptions: SessionConfigOption[];
  availableModes: string[];
  muteUpdates: boolean;
  cancelled: boolean;
  stale: boolean;
  runtimeMode: RuntimeMode;
  planning: boolean;
  onEvent: (event: HarnessEvent) => void;
  approvals: Map<number, (decision: ApprovalDecision) => void>;
  promptInFlight: boolean;
  turnActive: boolean;
  stallNotified: boolean;
  watchdog?: ReturnType<typeof setTimeout>;
};

type Resume = {
  acpSessionId: string;
  cwd: string;
};

const INIT_TIMEOUT_MS = 12_000;
const SESSION_TIMEOUT_MS = 45_000;
const CONTROL_TIMEOUT_MS = 15_000;
const PROMPT_TIMEOUT_MS = 30 * 60_000;
// EXTERNAL(Antigravity ACP): Antigravity answers session/prompt only after post-turn work
// (trajectory idle and external hooks) finishes, so a wedged server and a long quiet tool call
// are indistinguishable on the wire.
const STALL_NOTIFY_MS = 120_000;

const AUTH_HELP = "Run `agy` once in Terminal to sign in.";

function antigravityError(error: unknown): Error {
  const detail = error instanceof Error ? error.message : String(error);
  if (detail.includes(AUTH_HELP)) return new Error(detail);
  return new Error(
    /auth|login|sign.in|credential|api.key/i.test(detail)
      ? `${detail.trim()}\n\n${AUTH_HELP}`
      : detail,
  );
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && error.message.endsWith("timed out");
}

const CLIENT_CAPABILITIES = {
  fs: { readTextFile: false, writeTextFile: false },
  terminal: false,
  // EXTERNAL(ACP): Compliant ACP agents may omit session.configOptions unless the client
  // advertises configOptions support, which would silently drop model selection.
  session: { configOptions: { boolean: {} } },
};

const liveByThread = new Map<string, Live>();
const resumeByThread = new Map<string, Resume>();
const cancelEpoch = new Map<string, number>();
const sessionEpoch = new Map<string, number>();
const lifecycleByThread = new Map<string, Promise<void>>();
const pendingSetupByThread = new Map<
  string,
  { acp: AcpClient; childKey: string }
>();
const turnsByThread = new Map<string, Promise<void>>();
let childSeq = 0;

export async function sendAntigravityTurn(input: SendTurnInput): Promise<void> {
  const epoch = cancelEpoch.get(input.sessionId) ?? 0;
  const cancelled = () =>
    input.signal?.aborted === true ||
    (cancelEpoch.get(input.sessionId) ?? 0) !== epoch;
  try {
    await ensureLive(input, false);
  } catch (error) {
    if (cancelled()) return;
    throw error;
  }
  if (cancelled()) return;

  const run = (turnsByThread.get(input.sessionId) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      if (cancelled()) return;
      let live: Live;
      try {
        live = await ensureLive(input, true);
      } catch (error) {
        if (cancelled()) return;
        throw error;
      }
      if (cancelled()) return;
      live.onEvent = input.onEvent;
      live.runtimeMode = input.runtimeMode;
      live.planning = input.intent === "plan";
      live.cancelled = false;
      live.muteUpdates = false;
      live.turnActive = true;
      try {
        await applyModelSelection(live, input);
        if (live.cancelled || cancelled()) return;
        await applyRuntimeMode(
          live,
          input.runtimeMode,
          input.intent === "plan",
        );
        if (live.cancelled || cancelled()) return;
        await prompt(live, input);
      } catch (error) {
        if (live.cancelled) return;
        if (liveByThread.get(input.sessionId) === live) {
          await teardownLive(live);
        }
        throw error;
      } finally {
        live.turnActive = false;
      }
    });
  turnsByThread.set(input.sessionId, run);
  try {
    await run;
  } finally {
    if (turnsByThread.get(input.sessionId) === run) {
      turnsByThread.delete(input.sessionId);
    }
  }
}

export async function steerAntigravityTurn(
  _input: SteerTurnInput,
): Promise<void> {
  throw new Error("Antigravity does not support steering an in-flight turn");
}

export function respondAntigravityApproval(
  sessionId: string,
  requestId: number,
  decision: ApprovalDecision,
) {
  liveByThread.get(sessionId)?.approvals.get(requestId)?.(decision);
}

export async function cancelAntigravityTurn(sessionId: string): Promise<void> {
  cancelEpoch.set(sessionId, (cancelEpoch.get(sessionId) ?? 0) + 1);
  sessionEpoch.set(sessionId, (sessionEpoch.get(sessionId) ?? 0) + 1);
  abortPendingSetup(sessionId);
  const live = liveByThread.get(sessionId);
  if (!live) return;
  live.cancelled = true;
  live.muteUpdates = true;
  if (live.turnActive) live.stale = true;
  for (const resolve of live.approvals.values()) resolve("deny");
  live.approvals.clear();
  live.acp.rejectPending(new Error("cancelled"));
  void live.acp
    .notify("session/cancel", { sessionId: live.acpSessionId })
    .catch(() => undefined);
}

async function teardownLive(live: Live): Promise<void> {
  if (liveByThread.get(live.threadId) === live) {
    liveByThread.delete(live.threadId);
  }
  settleLive(live);
  live.acp.close();
  unwatchChild(live.childKey);
  await killChild(live.childKey).catch(() => undefined);
}

export async function stopAntigravitySession(sessionId: string): Promise<void> {
  cancelEpoch.set(sessionId, (cancelEpoch.get(sessionId) ?? 0) + 1);
  sessionEpoch.set(sessionId, (sessionEpoch.get(sessionId) ?? 0) + 1);
  abortPendingSetup(sessionId);
  const live = liveByThread.get(sessionId);
  if (live) await teardownLive(live);
}

function abortPendingSetup(sessionId: string): void {
  const pending = pendingSetupByThread.get(sessionId);
  if (!pending) return;
  pending.acp.close(new Error("cancelled"));
  void killChild(pending.childKey).catch(() => undefined);
}

export async function forgetAntigravitySession(
  sessionId: string,
): Promise<void> {
  resumeByThread.delete(sessionId);
  await stopAntigravitySession(sessionId);
}

export function bindAntigravitySession(
  threadId: string,
  acpSessionId: string,
  cwd: string,
): void {
  const sessionId = acpSessionId.trim();
  if (!threadId || !sessionId || !cwd.trim()) return;
  resumeByThread.set(threadId, { acpSessionId: sessionId, cwd });
}

function settleLive(live: Live): void {
  live.cancelled = true;
  live.muteUpdates = true;
  live.promptInFlight = false;
  if (live.watchdog) {
    clearTimeout(live.watchdog);
    live.watchdog = undefined;
  }
  for (const resolve of live.approvals.values()) resolve("deny");
  live.approvals.clear();
}

function noteActivity(live: Live): void {
  live.stallNotified = false;
  if (!live.promptInFlight) return;
  if (live.watchdog) clearTimeout(live.watchdog);
  live.watchdog = setTimeout(() => {
    live.watchdog = undefined;
    if (liveByThread.get(live.threadId) !== live) return;
    if (!live.promptInFlight || live.approvals.size > 0) return;
    if (live.stallNotified) return;
    live.stallNotified = true;
    live.onEvent({
      type: "status",
      text: "Antigravity has been quiet for two minutes — its post-turn work may be stuck. Stop and resend to recover.",
    });
  }, STALL_NOTIFY_MS);
}

function additionalFolders(input: SendTurnInput): string[] {
  return [
    ...new Set(
      (input.additionalFolders ?? [])
        .map((folder) => folder.trim())
        .filter(Boolean),
    ),
  ];
}

function sameAdditionalFolders(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return (
    left.length === right.length &&
    left.every((folder, index) => folder === right[index])
  );
}

async function ensureLive(input: SendTurnInput, recycle: boolean): Promise<Live> {
  const existing = liveByThread.get(input.sessionId);
  if (existing) {
    if (!recycle) return existing;
    if (
      !existing.stale &&
      existing.cwd === input.cwd &&
      sameAdditionalFolders(existing.additionalFolders, additionalFolders(input))
    ) {
      return existing;
    }
  }
  return queueLifecycle(input, recycle);
}

function queueLifecycle(input: SendTurnInput, recycle: boolean): Promise<Live> {
  const life = sessionEpoch.get(input.sessionId) ?? 0;
  const prev = lifecycleByThread.get(input.sessionId) ?? Promise.resolve();
  const next = prev.then(async () => {
    if ((sessionEpoch.get(input.sessionId) ?? 0) !== life) {
      throw new Error("Antigravity session superseded");
    }
    let live = liveByThread.get(input.sessionId);
    if (live) {
      if (!recycle) return live;
      if (
        !live.stale &&
        live.cwd === input.cwd &&
        sameAdditionalFolders(live.additionalFolders, additionalFolders(input))
      ) {
        return live;
      }
      if (live.cwd !== input.cwd) resumeByThread.delete(input.sessionId);
      await teardownLive(live);
      live = undefined;
    }
    return startLive(input, life);
  });
  lifecycleByThread.set(
    input.sessionId,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

async function startLive(input: SendTurnInput, life: number): Promise<Live> {
  const resume = resumeByThread.get(input.sessionId);
  const canLoad = resume != null && resume.cwd === input.cwd;
  if (resume && resume.cwd !== input.cwd) {
    resumeByThread.delete(input.sessionId);
  }

  const retired = () =>
    input.signal?.aborted === true ||
    (sessionEpoch.get(input.sessionId) ?? 0) !== life;
  if (retired()) throw new Error("Antigravity session stopped during startup");
  const childKey = `${input.sessionId}#${childSeq++}`;

  const { path, args } = await resolveAntigravityBinary();
  const extraFolders = additionalFolders(input);
  const spawnArgs = [
    ...args,
    ...extraFolders.flatMap((folder) => ["--add-dir", folder]),
  ];
  const handlers: AcpHandlers = {};
  const acp = new AcpClient(childKey, handlers);
  const pendingSetup = { acp, childKey };
  pendingSetupByThread.set(input.sessionId, pendingSetup);
  const clearPending = () => {
    if (pendingSetupByThread.get(input.sessionId) === pendingSetup) {
      pendingSetupByThread.delete(input.sessionId);
    }
  };
  const liveRef: { current: Live | null } = { current: null };

  handlers.onNotification = (method, params) => {
    const live = liveRef.current;
    if (!live) return;
    noteActivity(live);
    handleNotification(live, method, params);
  };
  handlers.onRequest = (id, method, params) => {
    const live = liveRef.current;
    if (live) noteActivity(live);
    if (!live) {
      void acp
        .respondError(id, {
          code: -32601,
          message: `Method not found: ${method}`,
        })
        .catch(() => undefined);
      return;
    }
    void handleRequest(live, id, method, params).catch((error) => {
      if (liveByThread.get(live.threadId) !== live || live.cancelled) return;
      live.stale = true;
      acp.close(error instanceof Error ? error : new Error(String(error)));
    });
  };

  const emit = (event: HarnessEvent) => {
    (liveRef.current?.onEvent ?? input.onEvent)(event);
  };

  watchChild(
    childKey,
    (line) => acp.pushLine(line),
    (code) => {
      unwatchChild(childKey);
      const live = liveRef.current;
      if (liveByThread.get(input.sessionId) === live) {
        liveByThread.delete(input.sessionId);
      }
      if (live) settleLive(live);
      acp.close(new Error("Antigravity exited"));
      if (live || !retired()) emit({ type: "session.ended", code });
    },
    (line) => {
      console.debug("[vibegrid] antigravity stderr", line);
    },
  );

  try {
    if (retired())
      throw new Error("Antigravity session stopped during startup");
    await spawnChild(
      childKey,
      path,
      spawnArgs,
      antigravitySpawnCwd(path, input.cwd),
      undefined,
      "antigravity",
    );
    if (retired())
      throw new Error("Antigravity session stopped during startup");
    try {
      await acp.request(
        "initialize",
        {
          protocolVersion: 1,
          clientCapabilities: CLIENT_CAPABILITIES,
          clientInfo: { name: "vibegrid", version: "0.1.0" },
        },
        INIT_TIMEOUT_MS,
      );
    } catch (error) {
      throw antigravityError(error);
    }
    if (retired())
      throw new Error("Antigravity session stopped during startup");

    let setup: SessionSetupResult | undefined;
    let acpSessionId: string | undefined;
    let didLoad = false;

    const mcpServers = await acpBrowserServers(input.sessionId);
    if (retired())
      throw new Error("Antigravity session stopped during startup");

    if (canLoad && resume) {
      try {
        setup = await acp.request<SessionSetupResult>(
          "session/resume",
          { sessionId: resume.acpSessionId, cwd: input.cwd, mcpServers },
          SESSION_TIMEOUT_MS,
        );
        acpSessionId = sessionIdFromResult(setup) ?? resume.acpSessionId;
        didLoad = true;
        if (retired())
          throw new Error("Antigravity session stopped during startup");
      } catch (error) {
        if (retired())
          throw new Error("Antigravity session stopped during startup");
        if (isTimeout(error)) throw error;
        try {
          setup = await acp.request<SessionSetupResult>(
            "session/load",
            {
              sessionId: resume.acpSessionId,
              cwd: input.cwd,
              mcpServers,
            },
            SESSION_TIMEOUT_MS,
          );
          acpSessionId = sessionIdFromResult(setup) ?? resume.acpSessionId;
          didLoad = true;
          if (retired())
            throw new Error("Antigravity session stopped during startup");
        } catch (loadError) {
          if (retired())
            throw new Error("Antigravity session stopped during startup");
          if (isTimeout(loadError)) throw loadError;
          setup = undefined;
          acpSessionId = undefined;
          didLoad = false;
        }
      }
    }

    if (!acpSessionId) {
      if (retired())
        throw new Error("Antigravity session stopped during startup");
      const droppedBinding = canLoad && resume != null;
      setup = await acp.request<SessionSetupResult>(
        "session/new",
        { cwd: input.cwd, mcpServers },
        SESSION_TIMEOUT_MS,
      );
      if (retired())
        throw new Error("Antigravity session stopped during startup");
      acpSessionId = sessionIdFromResult(setup);
      if (acpSessionId && droppedBinding) {
        emit({
          type: "status",
          text: "Antigravity could not restore the previous conversation — starting a new session.",
        });
      }
    }
    if (!acpSessionId)
      throw new Error("Antigravity did not return a session id");
    if (retired())
      throw new Error("Antigravity session stopped during startup");

    const configOptions = readConfigOptions(setup?.configOptions);
    const live: Live = {
      threadId: input.sessionId,
      childKey,
      subagents: new AcpSubagents(),
      acp,
      acpSessionId,
      cwd: input.cwd,
      additionalFolders: extraFolders,
      modelConfigId: extractModelConfigId(configOptions),
      configOptions,
      availableModes: availableModesFromSessionSetup(setup),
      muteUpdates: didLoad,
      cancelled: false,
      stale: false,
      runtimeMode: input.runtimeMode,
      planning: input.intent === "plan",
      onEvent: input.onEvent,
      approvals: new Map(),
      promptInFlight: false,
      turnActive: false,
      stallNotified: false,
    };
    const publishLive = () => {
      liveRef.current = live;
      liveByThread.set(input.sessionId, live);
      resumeByThread.set(input.sessionId, {
        acpSessionId,
        cwd: input.cwd,
      });
      clearPending();
    };
    publishLive();
    live.onEvent({
      type: "session.providerBound",
      providerSessionId: acpSessionId,
    });
    live.onEvent({ type: "session.started" });
    return live;
  } catch (error) {
    acp.close(error instanceof Error ? error : new Error(String(error)));
    unwatchChild(childKey);
    await killChild(childKey).catch(() => undefined);
    if (
      liveRef.current != null &&
      liveByThread.get(input.sessionId) === liveRef.current
    ) {
      liveByThread.delete(input.sessionId);
    }
    throw antigravityError(error);
  } finally {
    clearPending();
  }
}

async function applyModelSelection(
  live: Live,
  input: SendTurnInput,
): Promise<void> {
  const base = nativeModelId(input.model);
  const settings = input.modelSettings ?? {};
  const modelConfigId =
    live.modelConfigId === "provider" ? "model" : live.modelConfigId;

  const offered = live.configOptions.find(
    (option) => option.id === modelConfigId,
  )?.choices;
  if (base && offered && !offered.includes(base)) {
    if (live.rejectedModel !== base) {
      live.rejectedModel = base;
      live.onEvent(modelNotAppliedEvent("Antigravity", base));
    }
  } else if (base) {
    live.rejectedModel = undefined;
    await setConfigOption(live, modelConfigId, base);
  }

  for (const [settingId, value] of Object.entries(settings)) {
    const configId = resolveSettingConfigId(live.configOptions, settingId);
    if (!configId || configId === "provider") continue;
    await setConfigOption(live, configId, value);
  }
}

async function applyRuntimeMode(
  live: Live,
  runtimeMode: RuntimeMode,
  planning = false,
): Promise<void> {
  await live.acp.request(
    "session/set_mode",
    {
      sessionId: live.acpSessionId,
      modeId: antigravityModeId(runtimeMode, planning, live.availableModes),
    },
    CONTROL_TIMEOUT_MS,
  );
}

async function setConfigOption(
  live: Live,
  configId: string,
  value: string | boolean,
): Promise<void> {
  const current = live.configOptions.find((option) => option.id === configId);
  // EXTERNAL(ACP): In ACP, session/set_config_option is only valid for options the session
  // advertised in configOptions; sending an unadvertised ID is a protocol violation.
  if (!current) return;
  // EXTERNAL(ACP): ACP boolean config options require the typed {type: 'boolean', value:
  // boolean} payload, whereas other options take a value-id string (also the wire default when
  // type is absent).
  const isBool = current.type === "boolean";
  if (
    isBool &&
    typeof value !== "boolean" &&
    value !== "true" &&
    value !== "false"
  ) {
    return;
  }
  const boolValue = value === true || value === "true";
  const already = isBool
    ? current.currentValue === boolValue
    : String(current.currentValue ?? "") === String(value);
  if (already) return;

  const params: Record<string, unknown> = {
    sessionId: live.acpSessionId,
    configId,
    value: isBool ? boolValue : String(value),
  };
  if (isBool) params.type = "boolean";
  const result = await live.acp.request<SessionSetupResult>(
    "session/set_config_option",
    params,
    CONTROL_TIMEOUT_MS,
  );
  if (Array.isArray(result?.configOptions)) {
    live.configOptions = readConfigOptions(result.configOptions);
    live.modelConfigId = extractModelConfigId(live.configOptions);
  }
}

async function prompt(live: Live, input: SendTurnInput): Promise<void> {
  try {
    const blocks = antigravityPromptBlocks(input.text, input.attachments);
    if (blocks.length === 0) return;
    if (input.signal?.aborted) return;
    live.promptInFlight = true;
    noteActivity(live);
    const result = await live.acp.request(
      "session/prompt",
      {
        sessionId: live.acpSessionId,
        prompt: blocks,
      },
      PROMPT_TIMEOUT_MS,
      { idle: true },
    );
    const stopReason = asRecord(result)?.stopReason;
    if (live.cancelled || stopReason === "cancelled") return;
    if (stopReason != null && stopReason !== "end_turn") {
      live.onEvent({
        type: "session.error",
        message: `Antigravity ended the turn (${String(stopReason)}).`,
      });
      return;
    }
    live.onEvent({ type: "message.completed" });
    live.onEvent({ type: "reasoning.completed" });
  } catch (error) {
    if (live.cancelled) return;
    const failure = antigravityError(error);
    live.onEvent({
      type: "session.error",
      message: failure.message,
    });
    throw failure;
  } finally {
    live.promptInFlight = false;
    if (live.watchdog) {
      clearTimeout(live.watchdog);
      live.watchdog = undefined;
    }
  }
}

function handleNotification(live: Live, method: string, params: unknown) {
  if (method !== "session/update") return;
  const rec = asRecord(params);
  const update = asRecord(rec?.update) ?? rec;
  if (
    update?.sessionUpdate === "config_option_update" &&
    Array.isArray(update.configOptions)
  ) {
    live.configOptions = readConfigOptions(update.configOptions);
    live.modelConfigId = extractModelConfigId(live.configOptions);
  }
  if (live.muteUpdates) return;
  for (const event of live.subagents.route(
    params,
    eventsFromAcpUpdate(params),
  )) {
    live.onEvent(event);
  }
}

async function handleRequest(
  live: Live,
  id: number,
  method: string,
  params: unknown,
) {
  if (method === "session/request_permission") {
    await handlePermission(live, id, params);
    return;
  }
  await live.acp.respondError(id, {
    code: -32601,
    message: `Method not found: ${method}`,
  });
}

async function handlePermission(live: Live, id: number, params: unknown) {
  const request = permissionRequestFromAcp(params);
  if (
    request.callId &&
    live.promptInFlight &&
    !live.cancelled &&
    !live.muteUpdates
  ) {
    live.onEvent({
      type: "tool.updated",
      callId: request.callId,
      title: request.title,
      kind: request.kind,
      preview: request.preview,
    });
  }
  let optionId: string | null;
  if (
    !live.promptInFlight ||
    live.cancelled ||
    live.muteUpdates ||
    request.optionIds.length === 0
  ) {
    optionId = null;
  } else if (live.planning) {
    optionId = permissionOptionId(
      request.kind === "read" || request.kind === "search" ? "allow" : "deny",
      request.optionIds,
      request.optionKinds,
    );
  } else {
    optionId = autoPermissionOption(
      live.runtimeMode,
      request.kind,
      request.optionIds,
      request.optionKinds,
    );
    if (!optionId) {
      const pending = new Promise<ApprovalDecision>((resolve) => {
        live.approvals.set(id, resolve);
      });
      live.onEvent({
        type: "approval.requested",
        requestId: id,
        title: request.title,
        kind: request.kind,
        callId: request.callId,
        preview: request.preview,
      });
      const decision = await pending;
      live.approvals.delete(id);
      noteActivity(live);
      live.onEvent({ type: "approval.resolved", requestId: id, decision });
      optionId = live.cancelled
        ? null
        : permissionOptionId(decision, request.optionIds, request.optionKinds);
    }
  }
  await live.acp.respond(id, {
    outcome: optionId
      ? { outcome: "selected", optionId }
      : { outcome: "cancelled" },
  });
}
