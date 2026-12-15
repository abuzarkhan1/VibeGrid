import { acpChoiceQuestion, acpChoiceResponse } from "./acpQuestion";
import type { UserQuestionReply } from "../../../features/sessions/model/userQuestion";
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
  /** Generation-scoped child id (`thread#n`): a recycled process can never
   *  deliver stdout to or take writes from a different generation. */
  childKey: string;
  subagents: AcpSubagents;
  acp: AcpClient;
  acpSessionId: string;
  cwd: string;
  providerAccountId?: string;
  additionalFolders: readonly string[];
  modelConfigId: string;
  configOptions: SessionConfigOption[];
  availableModes: string[];
  muteUpdates: boolean;
  cancelled: boolean;
  /** Server state is unknowable after a mid-prompt cancel; recycle before reuse. */
  stale: boolean;
  runtimeMode: RuntimeMode;
  planning: boolean;
  onEvent: (event: HarnessEvent) => void;
  approvals: Map<number, (decision: ApprovalDecision) => void>;
  questions: Map<number, (reply: UserQuestionReply) => void>;
  promptInFlight: boolean;
  /** True while the owning turn may have state-changing requests in flight —
   *  a cancel here makes the transport indeterminate even mid-config. */
  turnActive: boolean;
  stallNotified: boolean;
  watchdog?: ReturnType<typeof setTimeout>;
};

type Resume = {
  acpSessionId: string;
  cwd: string;
  providerAccountId?: string;
};

// Bound startup and control requests; a prompt may legitimately run much longer.
const INIT_TIMEOUT_MS = 12_000;
const SESSION_TIMEOUT_MS = 45_000;
const CONTROL_TIMEOUT_MS = 15_000;
const PROMPT_TIMEOUT_MS = 30 * 60_000;
// ACP servers may answer session/prompt only after post-turn work (trajectory
// idle + external hooks) finishes, so a wedged server never resolves it. Silence
// is ambiguous — a long quiet tool call is legitimate — so past this point we
// surface a status note instead of killing the turn.
const STALL_NOTIFY_MS = 120_000;

const CLIENT_CAPABILITIES = {
  fs: { readTextFile: false, writeTextFile: false },
  terminal: false,
  // Advertise config-option support — a compliant agent may omit
  // session.configOptions entirely for clients that never claim it, which
  // would silently drop model selection.
  session: { configOptions: { boolean: {} } },
};

/** Raised when the provider is still finishing background work; the transport
 *  stays alive so the next send can reuse it. */
export class AcpHarnessBusyError extends Error {}

export type AcpHarnessProfile = {
  id: HarnessId;
  /** Name used in user-facing status and error copy. */
  label: string;
  /** Terminal hint appended to auth/login failures. */
  authHelp: string;
  resolveBinary: (
    binaryPath?: string | null,
  ) => Promise<{ path: string; args?: string[] }>;
  spawnCwd?: (binary: string, fallback: string) => string;
  modeId?: (
    runtimeMode: RuntimeMode,
    planning: boolean,
    availableModes: readonly string[],
  ) => string;
  promptBlocks?: (
    text: string,
    attachments?: Attachment[],
  ) => PromptContentBlock[];
  eventsFromAcpUpdate?: (params: unknown) => HarnessEvent[];
  permissionRequestFromAcp?: (params: unknown) => AcpPermissionRequest;
  /** Classify a provider-specific "still busy" failure; returns the user copy. */
  busyFailure?: (error: unknown) => string | null;
  /** Reject a send while background requests are still pending. */
  pendingRequestError?: (pending: {
    approvals: number;
    questions: number;
  }) => string | null;
  /** Approve/deny requests that arrive after the prompt settles (Kimi does). */
  autoApproveOutsidePrompt?: boolean;
  /**
   * Provider extension that injects a follow-up into the admitted, in-flight
   * prompt turn. Only called while `session/prompt` is pending; providers
   * without such an extension omit it and steering stays unsupported.
   */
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

/**
 * Build a live ACP adapter around a provider identity. The shared ACP parser
 * lives in `acpProtocol`; this module owns the child/session lifecycle so each
 * ACP provider only supplies its binary, name, and any provider-specific hooks.
 */
export function createAcpHarness(profile: AcpHarnessProfile): AcpHarness {
  const spawnCwd = profile.spawnCwd ?? acpSpawnCwd;
  const modeId = profile.modeId ?? acpModeId;
  const promptBlocks = profile.promptBlocks ?? acpPromptBlocks;
  const parseEvents = profile.eventsFromAcpUpdate ?? eventsFromAcpUpdate;
  const parsePermission = profile.permissionRequestFromAcp ?? permissionRequestFromAcp;

  const liveByThread = new Map<string, Live>();
  const resumeByThread = new Map<string, Resume>();
  // Every user-intent cancel/stop/forget bumps the epoch: sends already pending
  // at that moment are suppressed, while a send that arrives later captures the
  // new epoch and proceeds normally.
  const cancelEpoch = new Map<string, number>();
  // Bumped by user-intent invalidation (cancel/stop/forget) — never by internal
  // recycles. Lifecycle work validates the epoch captured at submission so
  // queued steps cannot resurrect a session the user already abandoned.
  const sessionEpoch = new Map<string, number>();
  // Startup, teardown, and replacement serialize through this chain per thread:
  // concurrent first sends share one startup, and a failed start lets the next
  // waiter retry exactly once ownership is rechecked.
  const lifecycleByThread = new Map<string, Promise<void>>();
  // A startup that has spawned but not yet published its Live owns no entry in
  // liveByThread, so cancel/stop would otherwise find nothing to unwind and the
  // next send would queue behind the 45s session-request timeout. Registering
  // the in-flight setup lets user intent reject its wire calls and kill its
  // child immediately.
  const pendingSetupByThread = new Map<
    string,
    { acp: AcpClient; childKey: string }
  >();
  // Turns serialize per thread, not per Live: a recycled transport must not let
  // a queued send run concurrently on the replacement.
  const turnsByThread = new Map<string, Promise<void>>();
  let childSeq = 0;

  function harnessError(error: unknown): Error {
    const detail = error instanceof Error ? error.message : String(error);
    if (detail.includes(profile.authHelp)) return new Error(detail);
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
    const epoch = cancelEpoch.get(input.sessionId) ?? 0;
    const cancelled = () =>
      input.signal?.aborted === true ||
      (cancelEpoch.get(input.sessionId) ?? 0) !== epoch;
    try {
      // Eager prewarm only starts a child when none exists — it never tears down
      // a parked transport, so a queued send can never interrupt a running turn.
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
          // This send owns the turn: it may recycle a stale or wrong-cwd
          // transport. A superseded step (cancel/stop/forget while queued) is a
          // quiet no-op, not an error.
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
        // Bind the listener and policy only when this turn actually starts, so a
        // queued send cannot redirect or repolicy the turn still running.
        live.onEvent = input.onEvent;
        live.runtimeMode = input.runtimeMode;
        live.planning = input.intent === "plan";
        live.cancelled = false;
        live.muteUpdates = false;
        // From here until the prompt settles, a cancel can interrupt an
        // in-flight state-changing request whose server-side effect is
        // unknowable — mark the transport stale so the next send recycles.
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
          if (error instanceof AcpHarnessBusyError) throw error;
          // A timed-out or failed turn leaves the process state unknowable. Keep
          // its provider session id, but recycle this generation's child so the
          // next turn resumes on a fresh transport. Skip if a newer live already
          // replaced it — the teardown below is generation-checked.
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
    // Also retire queued/in-flight lifecycle work: a cancel before the child
    // exists must not leave a process spawning in the background.
    sessionEpoch.set(sessionId, (sessionEpoch.get(sessionId) ?? 0) + 1);
    abortPendingSetup(sessionId);
    const live = liveByThread.get(sessionId);
    if (!live) return;
    live.cancelled = true;
    live.muteUpdates = true;
    // A prompt cancelled on the wire may still be running server-side, and any
    // control request in flight may already have taken effect — either way this
    // transport's state is indeterminate, so the next send must not reuse it.
    if (live.turnActive) live.stale = true;
    for (const resolve of live.approvals.values()) resolve("deny");
    live.approvals.clear();
    for (const resolve of live.questions.values()) resolve({ kind: "skipped" });
    live.questions.clear();
    // Unwind the local turn first: a blocked stdin must not keep the UI's send
    // promise (or this cancel) wedged. The wire notify is best-effort.
    live.acp.rejectPending(new Error("cancelled"));
    void live.acp
      .notify("session/cancel", { sessionId: live.acpSessionId })
      .catch(() => undefined);
  }

  /**
   * Tear down exactly this generation: settle its approvals, close its client,
   * and kill only its child. Internal recycles go through here — they must NOT
   * bump the user-intent epochs or they would suppress unrelated queued sends.
   */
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
    // Stopping the session invalidates work already queued for it, not just the
    // registered live — a send waiting its turn must not resurrect it.
    cancelEpoch.set(sessionId, (cancelEpoch.get(sessionId) ?? 0) + 1);
    sessionEpoch.set(sessionId, (sessionEpoch.get(sessionId) ?? 0) + 1);
    abortPendingSetup(sessionId);
    const live = liveByThread.get(sessionId);
    if (live) await teardownLive(live);
  }

  /**
   * A setup still inside initialize/session requests owns no Live yet — reject
   * its pending wire calls and kill its child so a cancel or stop lands
   * immediately instead of surfacing after the session-request timeout.
   */
  function abortPendingSetup(sessionId: string): void {
    const pending = pendingSetupByThread.get(sessionId);
    if (!pending) return;
    // close() both rejects in-flight requests and makes any further request on
    // this client fail immediately — a cancelled setup cannot fall through the
    // resume/load/new ladder into another 45s wait.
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
    resumeByThread.set(threadId, { acpSessionId: sessionId, cwd, providerAccountId });
  }

  /** Terminal settle for a retired transport: stop the clock and release waits. */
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

  /**
   * Server silence is ambiguous — a quiet tool call and a wedged post-turn hook
   * look identical on the wire. Past STALL_NOTIFY_MS we only surface a status so
   * the user knows a stop-and-resend is the recovery path; nothing is killed.
   * Re-armed by any inbound traffic and after an approval resolves.
   */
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
        text: `${profile.label} has been quiet for two minutes — the provider may be waiting. Stop and resend to recover.`,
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
        )
      ) {
        return existing;
      }
    }
    return queueLifecycle(input, recycle);
  }

  /**
   * One lifecycle operation at a time per thread: teardown of a stale or
   * wrong-cwd live and the next startup run inside the same chain, so a queued
   * send can never overlap a recycle or a failed attempt's cleanup. The session
   * epoch captured at submission bounds the whole step — a cancel, stop, or
   * forget landing mid-step retires it instead of letting it publish a session
   * the user already abandoned.
   */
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
          )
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
    const spawnArgs = [
      ...(args ?? ["acp"]),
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
        // A reply that could not be written is a transport failure: the provider
        // is still waiting for an answer that will never arrive. Fail the
        // generation so the owning turn unwinds instead of hanging on the prompt
        // deadline. Already-retired or cancelled generations stay quiet.
        if (liveByThread.get(live.threadId) !== live || live.cancelled) return;
        live.stale = true;
        acp.close(error instanceof Error ? error : new Error(String(error)));
      });
    };

    // startLive runs once per session, so these handlers outlive the turn that
    // created them. Routing through the live record keeps them on the *current*
    // turn's listener — capturing `input.onEvent` meant every exit and stderr
    // error after turn 1 was addressed to a finished turn and silently dropped,
    // leaving the session spinning on "Working…" forever.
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
        // Settle before closing so in-flight requests unwind as cancelled rather
        // than surfacing a transport error for a dead process.
        if (live) settleLive(live);
        acp.close(new Error(`${profile.label} exited`));
        // A generation retired by user intent settles quietly — no session.ended
        // for a setup the user already cancelled or stopped.
        if (live || !retired()) emit({ type: "session.ended", code });
      },
      (line) => {
        console.debug(`[vibegrid] ${profile.id} stderr`, line);
      },
    );

    try {
      // Binary resolution awaited above may have raced a stop/forget — re-check
      // before the child is ever spawned, not just after.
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
            clientCapabilities: CLIENT_CAPABILITIES,
            clientInfo: { name: "vibegrid", version: "0.1.0" },
          },
          INIT_TIMEOUT_MS,
        );
      } catch (error) {
        throw harnessError(error);
      }
      if (retired()) throw new Error(stoppedMessage);

      let setup: SessionSetupResult | undefined;
      let acpSessionId: string | undefined;
      let didLoad = false;

      // The browser rides in with the session: ACP takes MCP servers per setup
      // call, so no project file and no token leaves the app. Without a bridge
      // the list is empty and the notes block still points at the sidecar.
      const mcpServers = await acpBrowserServers(input.sessionId);
      if (retired()) throw new Error(stoppedMessage);

      if (canLoad && resume) {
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
          // User intent wins over the fallback ladder — a retired setup must not
          // continue into session/load and wait out another timeout.
          if (retired()) throw new Error(stoppedMessage);
          // A resume that timed out may still be executing server-side; never
          // stack session/load or a fresh session on top of it — fail the send
          // and let the next turn retry on a recycled transport.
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
            if (retired()) throw new Error(stoppedMessage);
          } catch (loadError) {
            if (retired()) throw new Error(stoppedMessage);
            if (isTimeout(loadError)) throw loadError;
            setup = undefined;
            acpSessionId = undefined;
            didLoad = false;
          }
        }
      }

      if (!acpSessionId) {
        if (retired()) throw new Error(stoppedMessage);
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

      const configOptions = readConfigOptions(setup?.configOptions);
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
        availableModes: availableModesFromSessionSetup(setup),
        muteUpdates: didLoad,
        cancelled: false,
        stale: false,
        runtimeMode: input.runtimeMode,
        planning: input.intent === "plan",
        onEvent: input.onEvent,
        approvals: new Map(),
        questions: new Map(),
        promptInFlight: false,
        turnActive: false,
        stallNotified: false,
      };
      liveRef.current = live;
      liveByThread.set(input.sessionId, live);
      resumeByThread.set(input.sessionId, {
        acpSessionId,
        cwd: input.cwd,
        providerAccountId: input.providerAccountId,
      });
      // Registration ends before the first listener callback: a cancel reentered
      // from onEvent must take the live path, never abortPendingSetup — closing
      // this client now would orphan the just-published transport.
      clearPending();
      live.onEvent({
        type: "session.providerBound",
        providerSessionId: acpSessionId,
      });
      live.onEvent({ type: "session.started" });
      return live;
    } catch (error) {
      // Clean up only this generation's child — a successor may already own the
      // thread slot, so nothing here may touch the thread-keyed maps. A listener
      // that threw post-publish is the exception: drop the dead transport this
      // generation registered so the next send cannot reuse it.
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
      if (live.configOptions.some((option) => option.id === modelConfigId)) {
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
    // Do not fall back to an unverified server mode for read-only planning.
    const mode = modeId(runtimeMode, planning, live.availableModes);
    if (!live.availableModes.includes(mode) || (planning && mode !== "plan")) {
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
  }

  async function setConfigOption(
    live: Live,
    configId: string,
    value: string | boolean,
  ): Promise<void> {
    const current = live.configOptions.find(
      (option) => option.id === configId,
    );
    // session/set_config_option is only valid for options the session itself
    // advertised via configOptions — sending an unadvertised id is a protocol
    // violation the provider may reject or ignore unpredictably.
    if (!current) return;
    // Boolean options take the typed {type:"boolean", value:boolean} variant;
    // everything else is a value-id string (the wire default when type absent).
    const isBool = current.type === "boolean";
    if (
      isBool &&
      typeof value !== "boolean" &&
      value !== "true" &&
      value !== "false"
    ) {
      // A boolean option can only carry a boolean — a stray string (e.g. a model
      // id that resolved here by accident) must not be coerced into `false`.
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
      );
      // ACP acknowledges a prompt only when its turn ends, so acceptance is
      // the request leaving the client. Keep the promise handled if the UI
      // callback throws before the await below.
      void pending.catch(() => undefined);
      input.onAccepted?.();
      const result = await pending;
      const stopReason = asRecord(result)?.stopReason;
      if (live.cancelled || stopReason === "cancelled") return;
      // A fulfilled request is not necessarily a normal end: refusals,
      // truncations, and provider-specific reasons all surface as errors.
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
    const update = asRecord(rec?.update) ?? rec;
    // Config state stays fresh even while the transcript is muted — a stale
    // currentValue would resend set_config_option for a value already applied.
    if (
      update?.sessionUpdate === "config_option_update" &&
      Array.isArray(update.configOptions)
    ) {
      live.configOptions = readConfigOptions(update.configOptions);
      live.modelConfigId = extractModelConfigId(live.configOptions);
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
    // Propagate: the caller turns a failed response write into a transport
    // failure for the active generation, so the provider cannot wedge waiting
    // for a reply that never left the pipe.
    await live.acp.respondError(id, {
      code: -32601,
      message: `Method not found: ${method}`,
    });
  }

  async function handlePermission(live: Live, id: number, params: unknown) {
    const choice = acpChoiceQuestion(params);
    if (choice && !live.cancelled && !live.muteUpdates) {
      const pending = new Promise<UserQuestionReply>((resolve) =>
        live.questions.set(id, resolve),
      );
      live.onEvent({
        type: "question.asked",
        requestId: id,
        title: choice.question.prompt,
        questions: [choice.question],
        ...(choice.callId ? { callId: choice.callId } : {}),
      });
      const reply = await pending;
      live.questions.delete(id);
      live.onEvent({
        type: "question.resolved",
        requestId: id,
        decision: reply.kind,
      });
      await live.acp.respond(id, acpChoiceResponse(choice.question, reply, choice.skipId));
      return;
    }
    const request = parsePermission(params);
    // Protocol replies always flow; UI events are gated on the turn still being
    // live so a cancelled run cannot leave approval cards behind.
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
        // The approval wait itself was the silence; restart the stall clock.
        noteActivity(live);
        // Always close the card — even a cancelled/exited turn must not leave a
        // pending approval rendered as actionable.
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
