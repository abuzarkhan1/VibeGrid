import { acpChoiceQuestion, acpChoiceResponse } from "./acpQuestion";
import type {
  UserQuestion,
  UserQuestionReply,
} from "../../../features/sessions/model/userQuestion";
import { nativeModelId } from "../../../features/sessions/model/models";
import type {
  Attachment,
  HarnessId,
  RuntimeMode,
} from "../../../features/sessions/model/session";
import type { PromptContentBlock } from "../../../features/sessions/model/attachments";
import { AcpSubagents } from "./acpSubagents";
import { AcpClient, acpBrowserServers, type AcpHandlers } from "./acp";
import { killChild, spawnChild, unwatchChild, watchChild } from "./child";
import { sameProviderAccountId } from "../../../features/providers/model/providerAccounts";
import {
  acpModeId,
  acpPromptBlocks,
  acpSpawnCwd,
  asRecord,
  autoPermissionOption,
  availableModesFromSessionSetup,
  eventsFromAcpUpdate,
  extractModelConfigId,
  permissionOptionId,
  permissionRequestFromAcp,
  readConfigOptions,
  resolveSettingConfigId,
  sessionIdFromResult,
  type AcpPermissionRequest,
  type SessionConfigOption,
} from "./acpProtocol";
import type {
  ApprovalDecision,
  HarnessEvent,
  SendTurnInput,
  SteerTurnInput,
} from "./types";
import { TurnNotReadyError } from "./types";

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
  providerAccountId?: string;
  additionalFolders: readonly string[];
  launchKey: string;
  toolCalls: Map<string, Record<string, unknown>>;
  staleModel?: string;
  modelConfigId: string;
  configOptions: SessionConfigOption[];
  availableModes: string[];
  modesUnverified: boolean;
  muteUpdates: boolean;
  cancelled: boolean;
  stale: boolean;
  runtimeMode: RuntimeMode;
  planning: boolean;
  onEvent: (event: HarnessEvent) => void;
  approvals: Map<number, (decision: ApprovalDecision) => void>;
  questions: Map<number, (reply: UserQuestionReply) => void>;
  promptInFlight: boolean;
  turnActive: boolean;
  requestDenied: boolean;
  stallNotified: boolean;
  watchdog?: ReturnType<typeof setTimeout>;
};

type Resume = {
  acpSessionId: string;
  cwd: string;
  providerAccountId?: string;
  availableModes?: string[];
  configOptions?: SessionConfigOption[];
};

const INIT_TIMEOUT_MS = 12_000;
const SESSION_TIMEOUT_MS = 45_000;
const CONTROL_TIMEOUT_MS = 15_000;
const PROMPT_TIMEOUT_MS = 30 * 60_000;
// EXTERNAL(ACP): ACP servers may defer responding to session/prompt until post-turn work
// (trajectory idle and external hooks) finishes, making a wedged server indistinguishable on
// the wire from a long quiet tool call.
const STALL_NOTIFY_MS = 120_000;

const CLIENT_CAPABILITIES = {
  fs: { readTextFile: false, writeTextFile: false },
  terminal: false,
  // EXTERNAL(ACP): Compliant ACP agents may omit session.configOptions unless the client
  // advertises configOptions support in initialize capabilities, which would silently drop
  // model selection.
  session: { configOptions: { boolean: {} } },
};

export class AcpHarnessBusyError extends Error {}

export type AcpPermissionQuestion = {
  title: string;
  questions: UserQuestion[];
  callId?: string;
  answer: (
    reply: UserQuestionReply,
    acp: AcpClient,
  ) => Promise<{ outcome: Record<string, unknown> }>;
};

export type AcpHarnessProfile = {
  id: HarnessId;
  label: string;
  authHelp: string;
  errorHelp?: (detail: string) => string | null;
  resolveBinary: (
    binaryPath?: string | null,
  ) => Promise<{ path: string; args?: string[] }>;
  spawnCwd?: (binary: string, fallback: string) => string;
  modeId?: (
    runtimeMode: RuntimeMode,
    planning: boolean,
    availableModes: readonly string[],
  ) => string;
  planModeId?: string;
  supportsResume?: boolean;
  initializeTimeoutMs?: number;
  additionalFolderArgs?: "before" | "after";
  clientCapabilitiesMeta?: Record<string, unknown>;
  promptBlocks?: (
    text: string,
    attachments?: Attachment[],
  ) => PromptContentBlock[];
  eventsFromAcpUpdate?: (params: unknown) => HarnessEvent[];
  permissionRequestFromAcp?: (params: unknown) => AcpPermissionRequest;
  busyFailure?: (error: unknown) => string | null;
  pendingRequestError?: (pending: {
    approvals: number;
    questions: number;
  }) => string | null;
  autoApproveOutsidePrompt?: boolean;
  launchArgs?: (launch: {
    runtimeMode: RuntimeMode;
    planning: boolean;
  }) => string[];
  supportsLoad?: boolean;
  loadMustReplay?: boolean;
  promptRefusal?: (text: string) => string | null;
  permissionQuestion?: (params: unknown) => AcpPermissionQuestion | undefined;
  deniedTurnNotice?: string;
  supportsSessionModes?: boolean;
  supportsSessionMcpServers?: boolean;
  modelConfigValue?: (
    model: string,
    choices: readonly string[],
  ) => string | null;
  skipUnlistedChoices?: boolean;
  permissionRequestFromToolCall?: (
    request: AcpPermissionRequest,
    toolCall: Record<string, unknown> | undefined,
  ) => AcpPermissionRequest;
  stallNotifyMs?: number;
  steer?: (
    input: SteerTurnInput,
    session: { acp: AcpClient; acpSessionId: string },
  ) => Promise<void>;
};

export type AcpHarness = {
  sendTurn: (input: SendTurnInput) => Promise<void>;
  steerTurn: (input: SteerTurnInput) => Promise<void>;
  respondApproval: (
    sessionId: string,
    requestId: number,
    decision: ApprovalDecision,
  ) => void;
  respondQuestion: (
    sessionId: string,
    requestId: number,
    reply: UserQuestionReply,
  ) => void;
  cancelTurn: (sessionId: string) => Promise<void>;
  stopSession: (sessionId: string) => Promise<void>;
  forgetSession: (sessionId: string) => Promise<void>;
  bindSession: (
    threadId: string,
    acpSessionId: string,
    cwd: string,
    providerAccountId?: string,
  ) => void;
};

export function createAcpHarness(profile: AcpHarnessProfile): AcpHarness {
  const spawnCwd = profile.spawnCwd ?? acpSpawnCwd;
  const modeId = profile.modeId ?? acpModeId;
  const promptBlocks = profile.promptBlocks ?? acpPromptBlocks;
  const parseEvents = profile.eventsFromAcpUpdate ?? eventsFromAcpUpdate;
  const parsePermission = profile.permissionRequestFromAcp ?? permissionRequestFromAcp;

  const stallNotifyMs = profile.stallNotifyMs ?? STALL_NOTIFY_MS;
  const stallMinutes = Math.round(stallNotifyMs / 60_000);
  const stallLabel = stallMinutes === 2 ? "two minutes" : `${stallMinutes} minutes`;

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

  function harnessError(error: unknown): Error {
    const detail = error instanceof Error ? error.message : String(error);
    if (detail.includes(profile.authHelp)) return new Error(detail);
    const help = profile.errorHelp?.(detail);
    if (help) {
      return new Error(
        detail.includes(help) ? detail : `${detail.trim()}\n\n${help}`,
      );
    }
    return new Error(
      /auth|login|sign.in|credential|api.key/i.test(detail)
        ? `${detail.trim()}\n\n${profile.authHelp}`
        : detail,
    );
  }

  function isTimeout(error: unknown): boolean {
    return error instanceof Error && error.message.endsWith("timed out");
  }

  async function sendTurn(input: SendTurnInput): Promise<void> {
    const refusal = profile.promptRefusal?.(input.text);
    if (refusal) throw new Error(refusal);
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
        const pendingError = profile.pendingRequestError?.({
          approvals: live.approvals.size,
          questions: live.questions.size,
        });
        if (pendingError) throw new AcpHarnessBusyError(pendingError);
        live.onEvent = input.onEvent;
        live.runtimeMode = input.runtimeMode;
        live.planning = input.intent === "plan";
        live.cancelled = false;
        live.muteUpdates = false;
        live.turnActive = true;
        live.requestDenied = false;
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
          if (error instanceof AcpHarnessBusyError) throw error;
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

  async function steerTurn(input: SteerTurnInput): Promise<void> {
    if (!profile.steer) {
      throw new Error(`${profile.label} does not support steering an in-flight turn`);
    }
    const live = liveByThread.get(input.sessionId);
    if (!live) throw new TurnNotReadyError(`No active ${profile.label} session`);
    if (!live.promptInFlight || live.cancelled) {
      throw new TurnNotReadyError("No active turn to steer");
    }
    if (input.signal?.aborted) return;
    const refusal = profile.promptRefusal?.(input.text);
    if (refusal) throw new Error(refusal);
    try {
      await profile.steer(input, {
        acp: live.acp,
        acpSessionId: live.acpSessionId,
      });
    } catch (error) {
      if (!live.promptInFlight || live.cancelled) {
        throw new TurnNotReadyError(
          "The turn ended before the follow-up arrived",
        );
      }
      throw error;
    }
  }

  function respondApproval(
    sessionId: string,
    requestId: number,
    decision: ApprovalDecision,
  ) {
    liveByThread.get(sessionId)?.approvals.get(requestId)?.(decision);
  }

  function respondQuestion(
    sessionId: string,
    requestId: number,
    reply: UserQuestionReply,
  ): void {
    liveByThread.get(sessionId)?.questions.get(requestId)?.(reply);
  }

  async function cancelTurn(sessionId: string): Promise<void> {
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
    for (const resolve of live.questions.values()) resolve({ kind: "skipped" });
    live.questions.clear();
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

  async function stopSession(sessionId: string): Promise<void> {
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

  async function forgetSession(sessionId: string): Promise<void> {
    resumeByThread.delete(sessionId);
    await stopSession(sessionId);
  }

  function bindSession(
    threadId: string,
    acpSessionId: string,
    cwd: string,
    providerAccountId?: string,
  ): void {
    const sessionId = acpSessionId.trim();
    if (!threadId || !sessionId || !cwd.trim()) return;
    const existing = resumeByThread.get(threadId);
    const sameBinding =
      existing != null &&
      existing.acpSessionId === sessionId &&
      existing.cwd === cwd &&
      sameProviderAccountId(existing.providerAccountId, providerAccountId);
    resumeByThread.set(threadId, {
      acpSessionId: sessionId,
      cwd,
      providerAccountId,
      ...(sameBinding && existing.availableModes
        ? { availableModes: [...existing.availableModes] }
        : {}),
      ...(sameBinding && existing.configOptions
        ? { configOptions: [...existing.configOptions] }
        : {}),
    });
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
    for (const resolve of live.questions.values()) resolve({ kind: "skipped" });
    live.questions.clear();
  }

  function noteActivity(live: Live): void {
    live.stallNotified = false;
    if (!live.promptInFlight) return;
    if (live.watchdog) clearTimeout(live.watchdog);
    live.watchdog = setTimeout(() => {
      live.watchdog = undefined;
      if (liveByThread.get(live.threadId) !== live) return;
      if (
        !live.promptInFlight ||
        live.approvals.size > 0 ||
        live.questions.size > 0
      )
        return;
      if (live.stallNotified) return;
      live.stallNotified = true;
      live.onEvent({
        type: "status",
        text: `${profile.label} has been quiet for ${stallLabel} — the provider may be waiting. Stop and resend to recover.`,
      });
    }, stallNotifyMs);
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

  function launchArgs(input: SendTurnInput): string[] {
    return (
      profile.launchArgs?.({
        runtimeMode: input.runtimeMode,
        planning: input.intent === "plan",
      }) ?? []
    );
  }

  function launchKey(input: SendTurnInput): string {
    return JSON.stringify(launchArgs(input));
  }

  async function ensureLive(
    input: SendTurnInput,
    recycle: boolean,
  ): Promise<Live> {
    const existing = liveByThread.get(input.sessionId);
    if (existing) {
      if (!recycle) return existing;
      if (
        !existing.stale &&
        existing.cwd === input.cwd &&
        sameProviderAccountId(
          existing.providerAccountId,
          input.providerAccountId,
        ) &&
        sameAdditionalFolders(
          existing.additionalFolders,
          additionalFolders(input),
        ) &&
        existing.launchKey === launchKey(input)
      ) {
        return existing;
      }
    }
    return queueLifecycle(input, recycle);
  }

  function queueLifecycle(
    input: SendTurnInput,
    recycle: boolean,
  ): Promise<Live> {
    const life = sessionEpoch.get(input.sessionId) ?? 0;
    const prev = lifecycleByThread.get(input.sessionId) ?? Promise.resolve();
    const next = prev.then(async () => {
      if ((sessionEpoch.get(input.sessionId) ?? 0) !== life) {
        throw new Error(`${profile.label} session superseded`);
      }
      let live = liveByThread.get(input.sessionId);
      if (live) {
        if (!recycle) return live;
        if (
          !live.stale &&
          live.cwd === input.cwd &&
          sameProviderAccountId(live.providerAccountId, input.providerAccountId) &&
          sameAdditionalFolders(
            live.additionalFolders,
            additionalFolders(input),
          ) &&
          live.launchKey === launchKey(input)
        ) {
          return live;
        }
        if (
          live.cwd !== input.cwd ||
          !sameProviderAccountId(live.providerAccountId, input.providerAccountId)
        ) {
          resumeByThread.delete(input.sessionId);
        }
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
    const canLoad =
      resume != null &&
      resume.cwd === input.cwd &&
      sameProviderAccountId(resume.providerAccountId, input.providerAccountId);
    if (resume && !canLoad) {
      resumeByThread.delete(input.sessionId);
    }

    const stoppedMessage = `${profile.label} session stopped during startup`;
    const retired = () =>
      input.signal?.aborted === true ||
      (sessionEpoch.get(input.sessionId) ?? 0) !== life;
    if (retired()) throw new Error(stoppedMessage);
    const childKey = `${input.sessionId}#${childSeq++}`;

    const { path, args } = await profile.resolveBinary();
    const extraFolders = additionalFolders(input);
    const folderArgs = extraFolders.flatMap((folder) => ["--add-dir", folder]);
    const baseArgs = [...(args ?? ["acp"]), ...launchArgs(input)];
    const spawnArgs =
      profile.additionalFolderArgs === "before"
        ? [...folderArgs, ...baseArgs]
        : [...baseArgs, ...folderArgs];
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
    let notifiedConfigOptions: SessionConfigOption[] | undefined;
    let setupTargetSessionId: string | undefined;
    let replayedMessages = false;

    const captureSetupNotification = (method: string, params: unknown) => {
      if (method !== "session/update") return;
      const rec = asRecord(params);
      if (
        setupTargetSessionId &&
        typeof rec?.sessionId === "string" &&
        rec.sessionId &&
        rec.sessionId !== setupTargetSessionId
      ) {
        return;
      }
      const update = asRecord(rec?.update) ?? rec;
      if (
        update?.sessionUpdate === "user_message_chunk" ||
        update?.sessionUpdate === "agent_message_chunk"
      ) {
        replayedMessages = true;
      }
      if (
        (update?.sessionUpdate === "config_option_update" ||
          update?.sessionUpdate === "config_options_update") &&
        Array.isArray(update.configOptions)
      ) {
        const parsed = readConfigOptions(update.configOptions);
        if (parsed.length > 0) notifiedConfigOptions = parsed;
      }
    };

    handlers.onNotification = (method, params) => {
      const live = liveRef.current;
      if (!live) {
        captureSetupNotification(method, params);
        return;
      }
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
        acp.close(new Error(`${profile.label} exited`));
        if (live || !retired()) emit({ type: "session.ended", code });
      },
      (line) => {
        console.debug(`[vibegrid] ${profile.id} stderr`, line);
      },
    );

    try {
      if (retired()) throw new Error(stoppedMessage);
      await spawnChild(
        childKey,
        path,
        spawnArgs,
        spawnCwd(path, input.cwd),
        { provider: profile.id, id: input.providerAccountId ?? "default" },
        profile.id,
      );
      if (retired()) throw new Error(stoppedMessage);
      try {
        await acp.request(
          "initialize",
          {
            protocolVersion: 1,
            clientCapabilities: profile.clientCapabilitiesMeta
              ? { ...CLIENT_CAPABILITIES, _meta: profile.clientCapabilitiesMeta }
              : CLIENT_CAPABILITIES,
            clientInfo: { name: "vibegrid", version: "0.1.0" },
          },
          profile.initializeTimeoutMs ?? INIT_TIMEOUT_MS,
        );
      } catch (error) {
        throw harnessError(error);
      }
      if (retired()) throw new Error(stoppedMessage);

      const shouldTryResume = profile.supportsResume !== false;

      let setup: SessionSetupResult | undefined;
      let acpSessionId: string | undefined;
      let didLoad = false;

      const mcpServers =
        profile.supportsSessionMcpServers === false
          ? []
          : await acpBrowserServers(input.sessionId);
      if (retired()) throw new Error(stoppedMessage);

      if (canLoad && resume) {
        if (shouldTryResume) {
          try {
            setup = await acp.request<SessionSetupResult>(
              "session/resume",
              { sessionId: resume.acpSessionId, cwd: input.cwd, mcpServers },
              SESSION_TIMEOUT_MS,
            );
            acpSessionId = sessionIdFromResult(setup) ?? resume.acpSessionId;
            didLoad = true;
            if (retired()) throw new Error(stoppedMessage);
          } catch (error) {
            if (retired()) throw new Error(stoppedMessage);
            if (isTimeout(error)) throw error;
          }
        }
        if (!acpSessionId && profile.supportsLoad !== false) {
          setupTargetSessionId = resume.acpSessionId;
          notifiedConfigOptions = undefined;
          replayedMessages = false;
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
            if (profile.loadMustReplay && !replayedMessages) {
              throw new Error(`${profile.label} returned an empty conversation`);
            }
            acpSessionId = sessionIdFromResult(setup) ?? resume.acpSessionId;
            didLoad = true;
            if (retired()) throw new Error(stoppedMessage);
          } catch (loadError) {
            if (retired()) throw new Error(stoppedMessage);
            if (isTimeout(loadError)) throw loadError;
            setup = undefined;
            acpSessionId = undefined;
            didLoad = false;
            notifiedConfigOptions = undefined;
            setupTargetSessionId = undefined;
          }
        }
      }

      if (!acpSessionId) {
        if (retired()) throw new Error(stoppedMessage);
        notifiedConfigOptions = undefined;
        setupTargetSessionId = undefined;
        const droppedBinding = canLoad && resume != null;
        setup = await acp.request<SessionSetupResult>(
          "session/new",
          { cwd: input.cwd, mcpServers },
          SESSION_TIMEOUT_MS,
        );
        if (retired()) throw new Error(stoppedMessage);
        acpSessionId = sessionIdFromResult(setup);
        if (acpSessionId && droppedBinding) {
          emit({
            type: "status",
            text: `${profile.label} could not restore the previous conversation — starting a new session.`,
          });
        }
      }
      if (!acpSessionId) {
        throw new Error(`${profile.label} did not return a session id`);
      }
      if (retired()) throw new Error(stoppedMessage);

      const loadedConfigOptions = readConfigOptions(setup?.configOptions);
      const configOptions =
        notifiedConfigOptions && notifiedConfigOptions.length > 0
          ? notifiedConfigOptions
          : loadedConfigOptions.length > 0
            ? loadedConfigOptions
            : didLoad && resume?.configOptions
              ? [...resume.configOptions]
              : [];
      const parsedModes = availableModesFromSessionSetup(setup);
      const resumedModes = didLoad ? resume?.availableModes : undefined;
      const availableModes =
        parsedModes.length > 0
          ? parsedModes
          : resumedModes && resumedModes.length > 0
            ? [...resumedModes]
            : [];
      const modesUnverified =
        didLoad && parsedModes.length === 0 && !(resumedModes && resumedModes.length > 0);
      const live: Live = {
        threadId: input.sessionId,
        childKey,
        subagents: new AcpSubagents(),
        acp,
        acpSessionId,
        cwd: input.cwd,
        providerAccountId: input.providerAccountId,
        additionalFolders: extraFolders,
        modelConfigId: extractModelConfigId(configOptions),
        configOptions,
        availableModes,
        modesUnverified,
        muteUpdates: didLoad,
        cancelled: false,
        stale: false,
        runtimeMode: input.runtimeMode,
        planning: input.intent === "plan",
        onEvent: input.onEvent,
        launchKey: launchKey(input),
        toolCalls: new Map(),
        approvals: new Map(),
        questions: new Map(),
        promptInFlight: false,
        turnActive: false,
        requestDenied: false,
        stallNotified: false,
      };
      const publishLive = () => {
        liveRef.current = live;
        liveByThread.set(input.sessionId, live);
        resumeByThread.set(input.sessionId, {
          acpSessionId,
          cwd: input.cwd,
          providerAccountId: input.providerAccountId,
          ...(availableModes.length > 0 ? { availableModes } : {}),
          ...(configOptions.length > 0 ? { configOptions } : {}),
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
      throw harnessError(error);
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

    if (base) {
      const option = live.configOptions.find(
        (candidate) => candidate.id === modelConfigId,
      );
      if (option && profile.modelConfigValue) {
        const value = profile.modelConfigValue(base, option.choices ?? []);
        if (value != null) {
          live.staleModel = undefined;
          await setConfigOption(live, modelConfigId, value);
        } else if (live.staleModel !== base) {
          live.staleModel = base;
          live.onEvent({
            type: "status",
            text: `${profile.label} does not offer the model "${base}" — using its current model. Pick another model to change it.`,
          });
        }
      } else if (option) {
        await setConfigOption(live, modelConfigId, base);
      } else {
        await live.acp.request(
          "session/set_model",
          {
            sessionId: live.acpSessionId,
            modelId: base,
          },
          CONTROL_TIMEOUT_MS,
        );
      }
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
    if (profile.supportsSessionModes === false) return;
    const expectedPlanMode = profile.planModeId ?? "plan";
    const mode = modeId(runtimeMode, planning, live.availableModes);
    if (planning) {
      if (!live.availableModes.includes(expectedPlanMode) || mode !== expectedPlanMode) {
        throw new Error(
          "Provider did not advertise the required safe permission mode.",
        );
      }
    } else if (
      !live.availableModes.includes(mode) &&
      !live.modesUnverified
    ) {
      throw new Error(
        "Provider did not advertise the required safe permission mode.",
      );
    }
    await live.acp.request(
      "session/set_mode",
      {
        sessionId: live.acpSessionId,
        modeId: mode,
      },
      CONTROL_TIMEOUT_MS,
    );
    if (live.modesUnverified) {
      live.modesUnverified = false;
      if (!live.availableModes.includes(mode)) {
        live.availableModes = [...live.availableModes, mode];
      }
      const resume = resumeByThread.get(live.threadId);
      if (resume && resume.acpSessionId === live.acpSessionId) {
        resume.availableModes = [...live.availableModes];
      }
    }
  }

  async function setConfigOption(
    live: Live,
    configId: string,
    value: string | boolean,
  ): Promise<void> {
    const current = live.configOptions.find(
      (option) => option.id === configId,
    );
    // EXTERNAL(ACP): ACP session/set_config_option is only valid for options the session
    // advertised via configOptions; sending an unadvertised id is a protocol violation that
    // providers reject or ignore unpredictably.
    if (!current) return;
    if (
      profile.skipUnlistedChoices &&
      typeof value === "string" &&
      current.choices &&
      !current.choices.includes(value)
    ) {
      return;
    }
    // EXTERNAL(ACP): ACP session/set_config_option uses {type: "boolean", value: boolean} for
    // boolean options and a value-id string for all others, including when type is absent on
    // the wire.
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
      const resume = resumeByThread.get(live.threadId);
      if (resume && resume.acpSessionId === live.acpSessionId) {
        resume.configOptions = [...live.configOptions];
      }
    }
  }

  async function prompt(live: Live, input: SendTurnInput): Promise<void> {
    try {
      const blocks = promptBlocks(input.text, input.attachments);
      if (blocks.length === 0) return;
      if (input.signal?.aborted) return;
      live.promptInFlight = true;
      noteActivity(live);
      const pending = live.acp.request(
        "session/prompt",
        {
          sessionId: live.acpSessionId,
          prompt: blocks,
        },
        PROMPT_TIMEOUT_MS,
        { idle: true },
      );
      // EXTERNAL(ACP): ACP only sends the session/prompt response once the entire turn ends, so
      // there is no separate protocol acknowledgment when a prompt is accepted.
      void pending.catch(() => undefined);
      input.onAccepted?.();
      const result = await pending;
      const stopReason = asRecord(result)?.stopReason;
      if (live.cancelled) return;
      if (stopReason === "cancelled") {
        if (!profile.deniedTurnNotice || !live.requestDenied) return;
        live.onEvent({ type: "message.completed" });
        live.onEvent({ type: "reasoning.completed" });
        live.onEvent({ type: "status", text: profile.deniedTurnNotice });
        return;
      }
      if (stopReason != null && stopReason !== "end_turn") {
        live.onEvent({
          type: "session.error",
          message: `${profile.label} ended the turn (${String(stopReason)}).`,
        });
        return;
      }
      live.onEvent({ type: "message.completed" });
      live.onEvent({ type: "reasoning.completed" });
    } catch (error) {
      if (live.cancelled) return;
      const busy = profile.busyFailure?.(error) ?? null;
      const failure = busy ? new AcpHarnessBusyError(busy) : harnessError(error);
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
    if (
      typeof rec?.sessionId === "string" &&
      rec.sessionId &&
      rec.sessionId !== live.acpSessionId
    ) {
      return;
    }
    const update = asRecord(rec?.update) ?? rec;
    if (
      (update?.sessionUpdate === "config_option_update" ||
        update?.sessionUpdate === "config_options_update") &&
      Array.isArray(update.configOptions)
    ) {
      const nextOptions = readConfigOptions(update.configOptions);
      live.configOptions = nextOptions;
      live.modelConfigId = extractModelConfigId(nextOptions);
      const resume = resumeByThread.get(live.threadId);
      if (resume && resume.acpSessionId === live.acpSessionId && nextOptions.length > 0) {
        resume.configOptions = [...nextOptions];
      }
    }
    if (profile.permissionRequestFromToolCall && update) {
      const callId = update.toolCallId;
      if (typeof callId === "string") {
        if (update.sessionUpdate === "tool_call") {
          live.toolCalls.set(callId, update);
        } else if (
          update.status === "completed" ||
          update.status === "failed"
        ) {
          live.toolCalls.delete(callId);
        }
      }
    }
    if (live.muteUpdates) return;
    for (const event of live.subagents.route(params, parseEvents(params))) {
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

  function permissionQuestion(
    params: unknown,
  ): AcpPermissionQuestion | undefined {
    const choice = acpChoiceQuestion(params);
    if (!choice) return profile.permissionQuestion?.(params);
    return {
      title: choice.question.prompt,
      questions: [choice.question],
      ...(choice.callId ? { callId: choice.callId } : {}),
      answer: async (reply) =>
        acpChoiceResponse(choice.question, reply, choice.skipId),
    };
  }

  async function askQuestion(
    live: Live,
    id: number,
    asked: AcpPermissionQuestion,
  ): Promise<UserQuestionReply> {
    if (asked.questions.length === 0) return { kind: "skipped" };
    const pending = new Promise<UserQuestionReply>((resolve) =>
      live.questions.set(id, resolve),
    );
    live.onEvent({
      type: "question.asked",
      requestId: id,
      title: asked.title,
      questions: asked.questions,
      ...(asked.callId ? { callId: asked.callId } : {}),
    });
    const reply = await pending;
    live.questions.delete(id);
    noteActivity(live);
    live.onEvent({
      type: "question.resolved",
      requestId: id,
      decision: reply.kind,
    });
    return reply;
  }

  async function handlePermission(live: Live, id: number, params: unknown) {
    const asked = permissionQuestion(params);
    if (asked && !live.cancelled && !live.muteUpdates) {
      const reply = await askQuestion(live, id, asked);
      await live.acp.respond(id, await asked.answer(reply, live.acp));
      return;
    }
    const parsed = parsePermission(params);
    const request =
      profile.permissionRequestFromToolCall?.(
        parsed,
        parsed.callId ? live.toolCalls.get(parsed.callId) : undefined,
      ) ?? parsed;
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
      (!profile.autoApproveOutsidePrompt && !live.promptInFlight) ||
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
        const rawInput = request.input;
        const command =
          rawInput && typeof rawInput === "object" && typeof (rawInput as { command?: unknown }).command === "string"
            ? ((rawInput as { command: string }).command).trim()
            : request.kind === "shell" || request.kind === "execute"
              ? (request.preview?.title || request.title).trim()
              : undefined;
        live.onEvent({
          type: "approval.requested",
          requestId: id,
          title: request.title,
          kind: request.kind,
          callId: request.callId,
          preview: request.preview,
          ...(command ? { command } : {}),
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
    if (!optionId || request.optionKinds[optionId]?.startsWith("reject")) {
      live.requestDenied = true;
    }
    await live.acp.respond(id, {
      outcome: optionId
        ? { outcome: "selected", optionId }
        : { outcome: "cancelled" },
    });
  }

  return {
    sendTurn,
    steerTurn,
    respondApproval,
    respondQuestion,
    cancelTurn,
    stopSession,
    forgetSession,
    bindSession,
  };
}
