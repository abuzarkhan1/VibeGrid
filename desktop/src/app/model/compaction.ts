import type { HarnessEvent } from "../../integrations/harness/core/types";
import type { CompactContextInput } from "../../integrations/harness/core/types";
import type {
  Block,
  HarnessId,
  Session,
} from "../../features/sessions/model/session";
import {
  AUTO_COMPACT_RATIO,
  shouldAutoCompact,
} from "../../features/sessions/model/contextCompaction";
import { contextRatio } from "../../features/sessions/model/contextUsage";

/**
 * Compaction orchestration for the workspace.
 *
 * Every decision here is expressed as an explicit input/output type and every
 * side effect (session store, event queue, provider calls, text runner) is
 * injected, so the workspace component stays a wiring layer and the compaction
 * behaviour can be unit-tested without React or a running provider.
 */

export const COMPACTION_STATUS_KEY = "context-compaction";
export const COMPACTING_TEXT = "Compacting context…";
export const COMPACTED_TEXT = "Compacted context";

export type CompactionRoute =
  | { kind: "remote" }
  | { kind: "unavailable" }
  | { kind: "vibegrid" }
  | { kind: "native" };

export type CompactionRouteInput = {
  session: Session | undefined;
  /** The session belongs to a remote host; its own host runs compaction. */
  remote: boolean;
  /** The live adapter exposes a provider-native compactContext RPC. */
  canNativeCompact: boolean;
};

/** Decide which compaction path a session takes before any work starts. */
export function decideCompactionRoute(
  input: CompactionRouteInput,
): CompactionRoute {
  if (input.session && input.remote) return { kind: "remote" };
  if (
    !input.session ||
    input.session.busy ||
    input.session.worktreeRemoved
  ) {
    return { kind: "unavailable" };
  }
  return input.canNativeCompact ? { kind: "native" } : { kind: "vibegrid" };
}

export type CompactionAccountDeps = {
  supportsProviderAccounts(harness: HarnessId): boolean;
  selectedProviderAccountId(
    harness: HarnessId,
    cwd: string,
  ): string | undefined;
  isVibeSession(sessionId: string): boolean;
  operatorEnabledInThread(blocks: readonly Block[]): boolean;
  orchestrationStatus(sessionId: string): string | undefined;
};

export type NativeCompactionRequestInput = {
  session: Session;
  sessionId: string;
  workCwd: string;
  onEvent: (event: HarnessEvent) => void;
};

export type NativeCompactionRequest = CompactContextInput & {
  harness: HarnessId;
};

/** Build the provider-native compactContext request from the session. */
export function buildNativeCompactionRequest(
  input: NativeCompactionRequestInput,
  deps: CompactionAccountDeps,
): NativeCompactionRequest {
  const { session, sessionId, workCwd, onEvent } = input;
  const mono = deps.isVibeSession(sessionId);
  const providerAccountId = deps.supportsProviderAccounts(session.harness)
    ? (session.providerAccountId ??
      deps.selectedProviderAccountId(session.harness, session.cwd))
    : undefined;
  return {
    harness: session.harness,
    sessionId,
    cwd: workCwd,
    model: session.model,
    modelSettings: session.modelSettings,
    providerAccountId,
    runtimeMode: session.runtimeMode,
    ephemeral: session.ephemeral === true,
    codexStore: mono ? "mono" : undefined,
    controlsAgents:
      mono ||
      deps.operatorEnabledInThread(session.blocks) ||
      deps.orchestrationStatus(sessionId) === "active",
    onEvent,
  };
}

export type CompactionTurnGen = {
  get(sessionId: string): number | undefined;
  set(sessionId: string, generation: number): void;
};

export type VibeCompactionRunDeps = {
  runPrompt(input: {
    harness: HarnessId;
    cwd: string;
    prompt: string;
  }): Promise<string>;
  forgetSession(harness: HarnessId, sessionId: string): Promise<void>;
};

export type CompactionDeps = {
  readSessions(): Session[];
  /** Update the ref, dock badge and React state in one step. */
  commitSessions(sessions: Session[]): void;
  sessionWorkCwd(session: Session): string;
  turnGen: CompactionTurnGen;
  enqueueHarnessEvent(sessionId: string, event: HarnessEvent): void;
  flushHarnessEvents(): void;
  applyHarnessEvent(session: Session, event: HarnessEvent): Session;
  applyVibeGridCompaction(session: Session, summary: string): Session;
  compactNative(request: NativeCompactionRequest): Promise<void>;
  runVibeCompaction(
    session: Session,
    cwd: string,
    runner: HarnessId,
    deps: VibeCompactionRunDeps,
  ): Promise<Session>;
  pickTextHarness(harness: HarnessId): HarnessId;
  runTextPrompt(input: {
    harness: HarnessId;
    cwd: string;
    prompt: string;
  }): Promise<string>;
  forgetSession(harness: HarnessId, sessionId: string): Promise<void>;
  accountDeps: CompactionAccountDeps;
};

function compactionStarted(
  deps: CompactionDeps,
  sessionId: string,
): Session[] {
  return deps.readSessions().map((session) =>
    session.id === sessionId
      ? deps.applyHarnessEvent(
          { ...session, busy: true },
          {
            type: "status",
            key: COMPACTION_STATUS_KEY,
            text: COMPACTING_TEXT,
          },
        )
      : session,
  );
}

/**
 * Run a compaction the caller already routed to "native" or "vibegrid".
 * Resolves to whether the session was actually compacted. Stale runs (a newer
 * turn generation claimed the session) leave state alone.
 */
export async function runCompaction(
  route: "native" | "vibegrid",
  sessionId: string,
  deps: CompactionDeps,
  onDone?: () => void,
): Promise<boolean> {
  const current = deps
    .readSessions()
    .find((session) => session.id === sessionId);
  if (!current || current.busy || current.worktreeRemoved) return false;
  const workCwd = deps.sessionWorkCwd(current);
  const gen = (deps.turnGen.get(sessionId) ?? 0) + 1;
  deps.turnGen.set(sessionId, gen);
  deps.commitSessions(compactionStarted(deps, sessionId));

  let compacted = false;
  try {
    if (route === "native") {
      await deps.compactNative(
        buildNativeCompactionRequest(
          {
            session: current,
            sessionId,
            workCwd,
            onEvent: (event) => {
              if (deps.turnGen.get(sessionId) !== gen) return;
              deps.enqueueHarnessEvent(sessionId, event);
            },
          },
          deps.accountDeps,
        ),
      );
      if (deps.turnGen.get(sessionId) !== gen) return false;
      deps.enqueueHarnessEvent(sessionId, {
        type: "status",
        key: COMPACTION_STATUS_KEY,
        text: COMPACTED_TEXT,
      });
      compacted = true;
    } else {
      const next = await deps.runVibeCompaction(
        current,
        workCwd,
        deps.pickTextHarness(current.harness),
        {
          runPrompt: (input) => deps.runTextPrompt(input),
          forgetSession: deps.forgetSession,
        },
      );
      if (deps.turnGen.get(sessionId) !== gen) return false;
      // Summarisation is async; apply to the latest session so events that
      // arrived meanwhile are not dropped with a stale snapshot.
      const summary = next.compactionBrief ?? "";
      const updated = deps.readSessions().map((session) =>
        session.id === sessionId
          ? deps.applyVibeGridCompaction(session, summary)
          : session,
      );
      deps.commitSessions(updated);
      deps.enqueueHarnessEvent(sessionId, {
        type: "status",
        key: COMPACTION_STATUS_KEY,
        text: COMPACTED_TEXT,
      });
      compacted = true;
    }
  } catch (error: unknown) {
    if (deps.turnGen.get(sessionId) !== gen) return false;
    deps.enqueueHarnessEvent(sessionId, {
      type: "status",
      key: COMPACTION_STATUS_KEY,
      text: "",
    });
    deps.enqueueHarnessEvent(sessionId, {
      type: "session.error",
      message:
        error instanceof Error
          ? error.message
          : `${current.harness} could not compact this context`,
    });
  } finally {
    if (deps.turnGen.get(sessionId) === gen) {
      deps.flushHarnessEvents();
      const finished = deps.readSessions().map((session) =>
        session.id === sessionId ? { ...session, busy: false } : session,
      );
      deps.commitSessions(finished);
      if (compacted) onDone?.();
    }
  }
  return compacted;
}

export type AutoCompactionInput = {
  enabled: boolean;
  sessions: readonly Session[];
  attempted: Set<string>;
  remote: (cwd: string) => boolean;
};

/**
 * Compute the stable key of sessions due for automatic compaction, applying
 * the hysteresis reset to `attempted` in place (matching the workspace
 * effect's single-shot behaviour).
 */
export function autoCompactionKey(input: AutoCompactionInput): string {
  if (!input.enabled) return "";
  return input.sessions
    .filter((session) => {
      const ratio = contextRatio(session.context);
      // Hysteresis: reset after compaction clears context or once usage
      // drops well below the threshold, while staying single-shot otherwise.
      if (ratio === null || ratio < AUTO_COMPACT_RATIO - 0.1) {
        input.attempted.delete(session.id);
      }
      return shouldAutoCompact({
        usage: session.context,
        busy: session.busy,
        pendingQuestion: !!session.pendingQuestion,
        queued: session.queuedMessages?.length,
        worktreeRemoved: session.worktreeRemoved,
        remote: input.remote(session.cwd),
        alreadyAttempted: input.attempted.has(session.id),
      });
    })
    .map((session) => session.id)
    .join("\n");
}

export type ClaimAutoCompactionInput = {
  ids: readonly string[];
  readSessions(): readonly Session[];
  attempted: Set<string>;
  remote: (cwd: string) => boolean;
};

/**
 * Re-check each candidate against the latest sessions and claim the ones that
 * still qualify. Claiming before starting prevents a StrictMode replay or a
 * second render from compacting the same session twice.
 */
export function claimAutoCompaction(
  input: ClaimAutoCompactionInput,
): string[] {
  const claimed: string[] = [];
  for (const id of input.ids) {
    const session = input.readSessions().find((entry) => entry.id === id);
    if (
      !session ||
      !shouldAutoCompact({
        usage: session.context,
        busy: session.busy,
        pendingQuestion: !!session.pendingQuestion,
        queued: session.queuedMessages?.length,
        worktreeRemoved: session.worktreeRemoved,
        remote: input.remote(session.cwd),
        alreadyAttempted: input.attempted.has(id),
      })
    ) {
      continue;
    }
    input.attempted.add(id);
    claimed.push(id);
  }
  return claimed;
}
