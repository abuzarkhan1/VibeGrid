import type {
  Dispatch,
  MutableRefObject,
  RefObject,
  SetStateAction,
} from "react";
import { isHarnessAvailable } from "../../integrations/harness/core/availability";
import { canSteerHarness } from "../../integrations/harness/core/registry";
import type { Submit } from "../../app/model/workspaceTypes";
import { listSkills } from "../../platform/tauri/fs";
import { isLocalProject } from "../projects/model/recents";
import type { SessionSummary } from "../sessions/data/sessionStore";
import { attachmentsFromPaths } from "../sessions/model/attachments";
import {
  ensureSessionCheckpoint,
  notifyReviewChanged,
  sessionCheckpointStatus,
  undoSessionChanges,
} from "../sessions/model/checkpoint";
import {
  canEditLastTurn,
  lastUserTurnBlock,
} from "../sessions/model/editLastTurn";
import { canForkFromTurn } from "../sessions/model/fork";
import {
  mergeModelSettings,
  modelEffortSetting,
  modelsFor,
} from "../sessions/model/models";
import {
  HARNESSES,
  HARNESS_TITLE,
  newDefaultSession,
  sessionWorkCwd,
  type Attachment,
  type RuntimeMode,
  type Session,
} from "../sessions/model/session";
import {
  clearSessionGoal,
  saveSessionGoal,
  setSessionGoalPaused,
} from "../sessions/model/sessionGoalStore";
import type { UserQuestionReply } from "../sessions/model/userQuestion";
import {
  createWorktree,
  listWorktrees,
  namedWorktreeBranch,
} from "../source-control/model/worktrees";
import { createTeammateTask } from "../teammates/model/teammatesActions";
import { getTeammatesState } from "../teammates/model/teammatesStore";
import { isVibeSession } from "../vibes/model/vibe";
import type { OwnerPort } from "./dispatch";
import { MobileFailure, shortHash, wireId } from "./snapshot";

export type MobileHost = {
  sessionsRef: RefObject<Session[]>;
  setSessions: Dispatch<SetStateAction<Session[]>>;
  ensureOpenSession(id: string): Promise<Session | null>;
  onSubmit: Submit;
  onStop(id: string): unknown;
  onApproval(
    id: string,
    requestId: number,
    decision: "allow" | "deny",
  ): boolean;
  onQuestionReply(
    id: string,
    requestId: number,
    reply: UserQuestionReply,
  ): boolean;
  onEditQueuedMessage(id: string, messageId: string, text: string): void;
  onMoveQueuedMessage(id: string, messageId: string, step: -1 | 1): void;
  onDeleteQueuedMessage(id: string, messageId: string): void;
  onResumeQueue(id: string): void;
  onForkFromTurn(id: string, blockId: string): Promise<string | undefined>;
  onCompactContext(id: string): boolean;
  onRenameHistorySession(id: string, title: string): Promise<unknown>;
  onPinHistorySession(id: string, pinned: boolean): Promise<unknown>;
  onArchiveHistorySession(id: string, archived: boolean): Promise<boolean>;
  onRemoveHistorySession(
    id: string,
    mode: "archive" | "delete",
    confirmed: boolean,
    source: "cli",
  ): Promise<boolean>;
  sessionDefaults?: { runtimeMode?: RuntimeMode };
};

export const skillId = (path: string) => wireId(`skill:${path}`);

export const teammateId = (id: string) => wireId(id);

export function checkpointId(session: Session, files: readonly string[]) {
  const text = [session.id, ...files].join("\n");
  return `cp.${session.id}.${shortHash(text)}`.slice(0, 400);
}

export function hiddenFromPhone(session: Session | SessionSummary): boolean {
  return (
    isVibeSession(session.id) ||
    ("inboxAsk" in session && !!session.inboxAsk) ||
    !!session.orchestrationLeadId
  );
}

export function desktopOnly(session: Session): boolean {
  return (
    !!session.worktreeRemoved ||
    !!session.inboxAsk ||
    !!session.sidebarHidden ||
    !isLocalProject(session.cwd) ||
    isVibeSession(session.id)
  );
}

export function createOwnerPort(host: MutableRefObject<MobileHost>): OwnerPort {
  const find = (id: string) =>
    host.current.sessionsRef.current.find((session) => session.id === id);
  const load = async (files: string[]): Promise<Attachment[]> => {
    if (files.length === 0) return [];
    const attachments = await attachmentsFromPaths(files);
    if (attachments.length !== files.length)
      throw new MobileFailure("attachment_missing");
    return attachments;
  };
  return {
    find,
    open: async (id) => (await host.current.ensureOpenSession(id)) ?? undefined,
    desktopOnly,
    async start(input) {
      const { actionId } = input;
      const existing = host.current.sessionsRef.current.find((session) =>
        session.blocks.some((block) => block.appRequestId === actionId),
      );
      if (existing) return existing.id;
      const harness = HARNESSES.find((id) => id === input.provider);
      if (!harness || !isHarnessAvailable(harness))
        throw new MobileFailure("provider_unavailable");
      const model = modelsFor(harness).find((entry) => entry.id === input.model);
      if (!model) throw new MobileFailure("model_unavailable");
      const effort = modelEffortSetting(model);
      if (
        input.effort &&
        !effort?.options.some((option) => option.value === input.effort)
      )
        throw new MobileFailure("effort_unavailable");
      const files = await load(input.files);
      const base = newDefaultSession(
        input.cwd,
        host.current.sessionDefaults?.runtimeMode,
      );
      const session: Session = {
        ...base,
        harness,
        model: model.id,
        title: HARNESS_TITLE[harness],
        ...(base.harness === harness ? {} : { providerAccountId: undefined }),
        modelSettings: mergeModelSettings(model, {
          ...base.modelSettings,
          ...(input.effort && effort ? { [effort.id]: input.effort } : {}),
        }),
      };
      const next = [...host.current.sessionsRef.current, session];
      host.current.sessionsRef.current = next;
      host.current.setSessions(next);
      const accepted = await host.current.onSubmit(
        session.id,
        input.text,
        files,
        { appRequestId: actionId, coldCacheBypass: true },
      );
      if (accepted) return session.id;
      host.current.setSessions((current) =>
        current.filter((entry) => entry.id !== session.id),
      );
      return undefined;
    },
    async submit(id, text, files, actionId, mode) {
      return host.current.onSubmit(id, text, await load(files), {
        appRequestId: actionId,
        followsUp: true,
        followUpBehavior: mode,
        coldCacheBypass: true,
      });
    },
    canSteer: (session) => !!session.busy && canSteerHarness(session.harness),
    stop: (id) => host.current.onStop(id),
    approve: (id, requestId, decision) =>
      host.current.onApproval(id, requestId, decision),
    answer: (id, requestId, reply) =>
      host.current.onQuestionReply(id, requestId, reply),
    editQueued: (id, messageId, text) =>
      host.current.onEditQueuedMessage(id, messageId, text),
    moveQueued: (id, messageId, step) =>
      host.current.onMoveQueuedMessage(id, messageId, step),
    cancelQueued: (id, messageId) =>
      host.current.onDeleteQueuedMessage(id, messageId),
    resumeQueue: (id) => host.current.onResumeQueue(id),
    async fork(id, blockId) {
      const session = find(id);
      if (!session) return undefined;
      const index = session.blocks.findIndex((block) => block.id === blockId);
      return canForkFromTurn(session, index)
        ? host.current.onForkFromTurn(id, blockId)
        : undefined;
    },
    async regenerate(id, blockId) {
      const session = find(id);
      const turn = session ? lastUserTurnBlock(session.blocks) : undefined;
      if (!session || turn?.id !== blockId || !canEditLastTurn(session))
        return false;
      return host.current.onSubmit(id, turn.text, turn.attachments, {
        resendEdited: true,
        coldCacheBypass: true,
      });
    },
    compact: (id) => host.current.onCompactContext(id),
    rename: (id, title) => host.current.onRenameHistorySession(id, title),
    pin: (id, pinned) => host.current.onPinHistorySession(id, pinned),
    archive: (id, archived) =>
      archived
        ? host.current.onRemoveHistorySession(id, "archive", true, "cli")
        : host.current.onArchiveHistorySession(id, false),
    remove: (id) =>
      host.current.onRemoveHistorySession(id, "delete", true, "cli"),
    goal(id, action, text) {
      if (action === "set") return saveSessionGoal(id, text);
      if (action === "clear") return clearSessionGoal(id);
      return setSessionGoalPaused(id, action === "pause");
    },
    checkpoint: (session) =>
      ensureSessionCheckpoint(session.id, sessionWorkCwd(session)),
    async restore(session, wanted) {
      const cwd = sessionWorkCwd(session);
      const { files } = await sessionCheckpointStatus(session.id, cwd);
      const current = checkpointId(
        session,
        files.map((file) => file.relative),
      );
      if (files.length === 0 || current !== wanted)
        throw new MobileFailure("stale_revision");
      await undoSessionChanges(session.id, cwd);
      notifyReviewChanged(session.id);
    },
    async worktree(cwd, name) {
      const branch = namedWorktreeBranch(name);
      if (!branch) throw new MobileFailure("invalid_name");
      const { worktrees } = await listWorktrees(cwd);
      if (worktrees.some((tree) => tree.branch === branch))
        throw new MobileFailure("already_exists");
      return (await createWorktree(cwd, branch, "HEAD", false)).path;
    },
    async delegate(actionId, id, cwd, task) {
      const mate = getTeammatesState().profiles.find(
        (profile) => teammateId(profile.id) === id,
      );
      if (!mate) throw new MobileFailure("not_found");
      if (mate.status === "paused") throw new MobileFailure("teammate_paused");
      if (mate.scope.projects !== "all" && !mate.scope.projects.includes(cwd))
        throw new MobileFailure("out_of_scope");
      const created = await createTeammateTask({
        requestId: actionId,
        teammateId: mate.id,
        title: task.split("\n")[0].slice(0, 120),
        brief: task,
        targetProjectCwd: cwd,
      });
      return wireId(created.taskId);
    },
    async skills(cwd, ids) {
      const known = await listSkills(cwd);
      return ids.flatMap((id) => {
        const skill = known.find((entry) => skillId(entry.path) === id);
        return skill ? [{ name: skill.name, path: skill.path }] : [];
      });
    },
  };
}
