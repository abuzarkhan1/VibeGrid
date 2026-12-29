import type { Session } from "../../sessions/model/session";
import type { QuickLaunch } from "../../quick-composer/model/quickComposer";
import {
  computeTurnAuthority,
  getTurnAuthority,
  type TeammateTurnAuthority,
} from "./turnAuthority";
import {
  createTeammateDelegation,
  createTeammateTask,
  type CreateTeammateDelegationInput,
  type CreateTeammateTaskInput,
} from "./teammatesActions";
import { getTeammatesState } from "./teammatesStore";
import { TEAMMATE_SWEEP_NOW_EVENT } from "./teammateUiBus";
import { SELF_STEPS_PER_REQUEST } from "./templates";
import { inferQueueReasonCode } from "./crewChannels";
import type { QueueReasonCode, TeammateProfile, TeammateTask } from "./types";

export function crewSessionOwner(
  state: Pick<ReturnType<typeof getTeammatesState>, "profiles" | "tasks">,
  sessionId: string,
): { profile: TeammateProfile; viaWorkerTask?: TeammateTask } | undefined {
  const direct = state.profiles.find((p) => p.sessionId === sessionId);
  if (direct) return { profile: direct };
  const task = state.tasks.find((t) => t.workerSessionId === sessionId);
  if (!task) return undefined;
  const owner = state.profiles.find((p) => p.id === task.teammateId);
  return owner ? { profile: owner, viaWorkerTask: task } : undefined;
}

export interface CrewTurnHostBridge {
  readonly isCrewSession: (sessionId: string) => boolean;
  readonly authority: (sessionId: string) => TeammateTurnAuthority;
  readonly delegateToSession?: (input: {
    readonly source: Session;
    readonly targetSessionId: string;
    readonly prompt: string;
    readonly requestId: string;
    readonly authority: TeammateTurnAuthority;
  }) => Promise<{ delegationId: string; state: string } | null>;
  readonly startWorkerTask?: (input: {
    readonly source: Session;
    readonly launch: QuickLaunch;
    readonly id?: string;
    readonly requestId: string;
    readonly authority: TeammateTurnAuthority;
  }) => Promise<{
    taskId: string;
    workerSessionId: string;
    queued: boolean;
    queueReason?: string | null;
    queueReasonCode?: QueueReasonCode | null;
    holderTeammateId?: string | null;
    delegationId?: string;
  } | null>;
}

export interface CrewAgentBridgeDeps {
  readonly getState?: () => ReturnType<typeof getTeammatesState>;
  readonly getSession?: (sessionId: string) => Session | undefined;
  readonly createDelegationFn?: (
    input: CreateTeammateDelegationInput,
  ) => Promise<{ delegationId: string; state: string }>;
  readonly createTaskFn?: (
    input: CreateTeammateTaskInput,
  ) => Promise<TeammateTask>;
  readonly notifySweep?: () => void;
}

export function createCrewAgentBridge(deps: CrewAgentBridgeDeps = {}): CrewTurnHostBridge {
  const getState = deps.getState ?? (() => getTeammatesState());
  const createDelegationFn = deps.createDelegationFn ?? createTeammateDelegation;
  const createTaskFn = deps.createTaskFn ?? createTeammateTask;
  const notifySweep =
    deps.notifySweep ??
    (() => {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(TEAMMATE_SWEEP_NOW_EVENT));
      }
    });

  return {
    isCrewSession(sessionId: string): boolean {
      const state = getState();
      return !!crewSessionOwner(state, sessionId);
    },
    authority(sessionId: string) {
      const state = getState();
      const session = deps.getSession?.(sessionId);
      return getTurnAuthority(sessionId, session, state.delegations);
    },
    async delegateToSession({ source, targetSessionId, prompt, requestId, authority }) {
      const state = getState();
      const targetMate = state.profiles.find((p) => p.sessionId === targetSessionId);
      if (!targetMate) return null;
      const fromOwner = crewSessionOwner(state, source.id);
      if (!fromOwner) return null;
      const brief = prompt.trim().slice(0, 7_800);
      if (!brief) return null;
      const saved = await createDelegationFn({
        requestId: `deleg-${source.id.slice(0, 20)}-${requestId}`.slice(0, 180),
        fromTeammateId: fromOwner.profile.id,
        fromSessionId: source.id,
        fromTurnId: authority.turnId,
        toTeammateId: targetMate.id,
        brief,
        sourceMessages: authority.userMessageId ? [authority.userMessageId] : [],
        humanRooted: authority.humanRooted,
      });
      notifySweep();
      return { delegationId: saved.delegationId, state: saved.state };
    },
    async startWorkerTask({ source, launch, requestId, authority }) {
      const state = getState();
      const fromOwner = crewSessionOwner(state, source.id);
      if (!fromOwner) return null;
      const mate = fromOwner.profile;
      const firstLine =
        launch.prompt
          .split("\n")
          .map((line) => line.replace(/^#+\s*/u, "").trim())
          .find((line) => line.length > 0) ?? "";
      const title = (firstLine || `Task ${requestId.slice(0, 8)}`).slice(0, 120);
      const activeIncoming = state.delegations
        .filter(
          (d) =>
            d.toSessionId === source.id &&
            d.toTeammateId === mate.id &&
            !["completed", "failed", "cancelled"].includes(d.state),
        )
        .sort((a, b) => b.updatedAt - a.updatedAt)[0];
      const workerSessionId = crypto.randomUUID();
      const sourceMessageId = authority.sourceMessageId ?? authority.userMessageId;
      if (authority.isReportTurn) {
        const requestKey = sourceMessageId || "earlier";
        const selfStepsUsed = state.tasks.filter(
          (t) =>
            t.teammateId === mate.id &&
            (t.sourceMessageId || "earlier") === requestKey &&
            t.progress?.selfStep === true,
        ).length;
        if (selfStepsUsed >= SELF_STEPS_PER_REQUEST) {
          throw new Error(
            `Self-step limit reached: at most ${SELF_STEPS_PER_REQUEST} autonomous steps may be started per user request. Report to the user and ask before starting more.`,
          );
        }
      }
      const task = await createTaskFn({
        requestId: `task-${source.id.slice(0, 20)}-${requestId}`.slice(0, 180),
        teammateId: mate.id,
        title,
        brief: launch.prompt,
        targetProjectCwd: launch.cwd,
        ...(sourceMessageId ? { sourceMessageId } : {}),
        ...(launch.worktreeBase ? { baseRef: launch.worktreeBase } : {}),
        ...(launch.worktreeCwd ? { worktreeCwd: launch.worktreeCwd } : {}),
        ...(activeIncoming ? { delegationId: activeIncoming.delegationId } : {}),
        delegationTurnId: authority.delegationId ?? authority.turnId,
        workerSessionId,
        selfStep: authority.isReportTurn,
      });
      notifySweep();
      const resolvedQueueReasonCode =
        task.queueReasonCode ??
        (task.state === "queued" || task.state === "waiting"
          ? inferQueueReasonCode(task.queueReason, task.progress?.attention, task.state)
          : undefined);
      return {
        taskId: task.taskId,
        workerSessionId: task.workerSessionId ?? workerSessionId,
        queued: task.state === "queued",
        queueReason: task.queueReason ?? null,
        queueReasonCode: resolvedQueueReasonCode ?? null,
        holderTeammateId: task.holderTeammateId ?? null,
        ...(activeIncoming ? { delegationId: activeIncoming.delegationId } : {}),
      };
    },
  };
}

export { computeTurnAuthority };
