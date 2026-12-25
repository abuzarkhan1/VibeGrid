import { pathKey } from "../../../shared/lib/paths";
import type { Session } from "../../sessions/model/session";
import type { AgentAppHost } from "../../agent-app/model/agentApp";
import { rememberProject, notifyProjectPathsChanged } from "../../projects/model/recents";
import { crewSessionOwner } from "./crewAgentBridge";
import { getTeammatesState, type TeammatesStoreState } from "./teammatesStore";
import {
  createTeammateDelegation,
  inspectTeammateWorkspaceGit,
  scanTeammateProject,
  upsertTeammateCard,
  upsertTeammateTask,
  type ScannedTeammateProject,
  type TeammateWorkspaceGitInfo,
} from "./teammatesActions";
import { getTurnAuthority, type TeammateTurnAuthority } from "./turnAuthority";
import type {
  TeammateCard,
  TeammateDelegation,
  TeammateTask,
} from "./types";

export const TEAMMATE_CONTROL_ACTIONS = [
  "teammates.list",
  "teammates.workspace",
  "teammates.delegate",
  "teammates.delegations",
  "teammates.request_pr",
  "teammates.propose",
  "teammates.suggest",
  "teammates.add_project",
] as const;

export type TeammateControlAction = (typeof TEAMMATE_CONTROL_ACTIONS)[number];

export function isTeammateControlAction(action: string): action is TeammateControlAction {
  return (TEAMMATE_CONTROL_ACTIONS as readonly string[]).includes(action);
}

export type TeammateControlDeps = {
  state?: () => TeammatesStoreState;
  authority?: (sessionId: string) => TeammateTurnAuthority;
  createDelegation?: typeof createTeammateDelegation;
  upsertCard?: typeof upsertTeammateCard;
  upsertTask?: typeof upsertTeammateTask;
  scanProject?: typeof scanTeammateProject;
  workspaceGit?: (cwd: string) => Promise<TeammateWorkspaceGitInfo>;
  rememberProjectPath?: (path: string) => void;
  now?: () => number;
};

function optionalText(value: unknown, name: string, max: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string" || value.length > max) {
    throw new Error(`${name} must be a string under ${max} characters`);
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function requiredText(value: unknown, name: string, max: number): string {
  const text = optionalText(value, name, max);
  if (!text) throw new Error(`${name} must be a non-empty string under ${max} characters`);
  return text;
}

function optionalStringList(
  value: unknown,
  name: string,
  maxItems: number,
  maxItemLen: number,
): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) {
    throw new Error(`${name} must be an array of strings`);
  }
  if (value.length > maxItems) {
    throw new Error(`${name} may have at most ${maxItems} entries`);
  }
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || item.length > maxItemLen) {
      throw new Error(`Each entry in ${name} must be a string under ${maxItemLen} characters`);
    }
    const trimmed = item.trim();
    if (trimmed) out.push(trimmed);
  }
  return out;
}

function shortHash(value: string): string {
  let h = 5381;
  for (let i = 0; i < value.length; i += 1) {
    h = ((h << 5) + h) ^ value.charCodeAt(i);
  }
  return (h >>> 0).toString(36);
}

function cardTimestamps(card: TeammateCard | undefined, now: number) {
  return { createdAt: card?.createdAt ?? now, updatedAt: now };
}

function delegationView(d: TeammateDelegation, ownerId: string) {
  return {
    id: d.delegationId,
    delegationId: d.delegationId,
    direction: d.fromTeammateId === ownerId ? "sent" : "received",
    fromTeammateId: d.fromTeammateId,
    toTeammateId: d.toTeammateId,
    brief: d.brief,
    state: d.state,
    depth: d.depth,
    ...(d.resultSummary ? { resultSummary: d.resultSummary } : {}),
    taskIds: d.taskIds,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
}

function taskBranch(task: TeammateTask): string | undefined {
  const progressBranch = task.progress?.branch;
  if (typeof task.branch === "string" && task.branch.trim()) return task.branch.trim();
  if (typeof progressBranch === "string" && progressBranch.trim()) return progressBranch.trim();
  return undefined;
}

export async function handleTeammateControlAction(
  source: Session,
  requestId: string,
  action: string,
  input: Record<string, unknown>,
  host?: AgentAppHost,
  deps?: TeammateControlDeps,
): Promise<unknown> {
  if (!isTeammateControlAction(action)) {
    throw new Error(`Unknown teammate control action: ${action}`);
  }
  const state = (deps?.state ?? getTeammatesState)();
  const owner = crewSessionOwner(state, source.id);
  if (!owner || owner.viaWorkerTask) {
    throw new Error(
      "Crew teammate actions require an active teammate chat turn in this session.",
    );
  }
  const now = deps?.now ?? Date.now;
  const scanProject = deps?.scanProject ?? scanTeammateProject;
  const workspaceGit = deps?.workspaceGit ?? inspectTeammateWorkspaceGit;
  const upsertCard = deps?.upsertCard ?? upsertTeammateCard;

  switch (action) {
    case "teammates.list":
      return {
        teammates: state.profiles.map((p) => ({
          id: p.id,
          name: p.name,
          role: p.role,
          kind: p.kind,
          scope: p.scope,
          status: p.status,
          autonomy: p.autonomy,
          sessionId: p.sessionId,
        })),
        callerTeammateId: owner.profile.id,
      };

    case "teammates.workspace": {
      const target = optionalText(input.projectId, "projectId", 1_024) ?? source.cwd;
      const git = await workspaceGit(target);
      const rootKey = pathKey(git.root);
      const targetKey = pathKey(git.path);
      const matching = state.tasks.filter((t) => {
        const cwdKey = pathKey(t.targetProjectCwd);
        return cwdKey === rootKey || cwdKey === targetKey;
      });
      const activeWorkers = matching.filter(
        (t) => t.state === "working" || t.state === "starting",
      ).length;
      const queuedTasks = matching.filter((t) => t.state === "queued").length;
      return {
        projectId: git.path,
        root: git.root,
        isGitRepo: git.isGitRepo,
        branch: git.branch,
        dirty: git.dirty,
        upstream: git.upstream,
        remote: git.remote,
        activeWorkers,
        queuedTasks,
      };
    }

    case "teammates.delegate": {
      const briefRaw = requiredText(input.brief, "brief", 8_000);
      const mateId = optionalText(input.mateId, "mateId", 128);
      const projectId = optionalText(input.projectId, "projectId", 1_024) ?? source.cwd;
      const paths = optionalStringList(input.paths, "paths", 32, 256);
      const baseRef = optionalText(input.baseRef, "baseRef", 250);
      const brief = baseRef
        ? `${briefRaw}\n\nBase ref: ${baseRef}`.slice(0, 8_000)
        : briefRaw;
      if (mateId && !state.profiles.some((p) => p.id === mateId)) {
        throw new Error(`No teammate with id ${mateId}. Run teammates.list for valid ids.`);
      }
      const authority = deps?.authority
        ? deps.authority(source.id)
        : (host?.crewTurn?.authority(source.id) ??
          getTurnAuthority(source.id, source, state.delegations));
      if (!authority.humanRooted) {
        throw new Error(
          "Refused: delegation from an automated, watch, or report turn requires a new human request in this chat.",
        );
      }
      if (requestId && !/^[A-Za-z0-9_-]{1,128}$/.test(requestId)) {
        throw new Error("requestId must use letters, digits, underscores or hyphens");
      }
      const createDelegation = deps?.createDelegation ?? createTeammateDelegation;
      const delegation = await createDelegation({
        requestId: requestId || `delegate-${now()}`,
        fromTeammateId: owner.profile.id,
        fromSessionId: source.id,
        fromTurnId: authority.turnId,
        ...(mateId ? { toTeammateId: mateId } : {}),
        projectId,
        ...(paths?.length ? { paths } : {}),
        brief,
        sourceMessages: authority.userMessageId ? [authority.userMessageId] : [],
        humanRooted: true,
      });
      const targetMate = state.profiles.find((p) => p.id === delegation.toTeammateId);
      return {
        delegationId: delegation.delegationId,
        toTeammateId: delegation.toTeammateId,
        ...(targetMate ? { toTeammateName: targetMate.name } : {}),
        state: delegation.state,
        submitted: delegation.state !== "awaiting-start",
        ...(delegation.state === "awaiting-start" ? { awaitingStart: true } : {}),
      };
    }

    case "teammates.delegations": {
      const list = state.delegations
        .filter(
          (d) =>
            d.fromTeammateId === owner.profile.id ||
            d.toTeammateId === owner.profile.id ||
            d.fromSessionId === source.id ||
            d.toSessionId === source.id,
        )
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 50)
        .map((d) => delegationView(d, owner.profile.id));
      return { delegations: list };
    }

    case "teammates.request_pr": {
      const taskId = optionalText(input.taskId, "taskId", 128);
      const workerSessionId = optionalText(input.workerSessionId, "workerSessionId", 128);
      if (!taskId && !workerSessionId) {
        throw new Error("taskId or workerSessionId is required for teammates.request_pr");
      }
      const task = state.tasks.find((t) =>
        taskId ? t.taskId === taskId : t.workerSessionId === workerSessionId,
      );
      if (!task) {
        throw new Error(`Task not found for ${taskId ? `taskId ${taskId}` : `workerSessionId ${workerSessionId}`}.`);
      }
      if (owner.profile.kind !== "main" && task.teammateId !== owner.profile.id) {
        throw new Error("You can only request a PR for tasks owned by your teammate profile.");
      }
      const linkedPr = task.progress?.pr;
      if (linkedPr && typeof linkedPr === "object" && linkedPr.number > 0) {
        return {
          linked: true,
          taskId: task.taskId,
          branch: taskBranch(task) ?? null,
          pr: linkedPr,
        };
      }
      let branch = taskBranch(task);
      if (!branch && task.worktreeCwd) {
        branch = (await workspaceGit(task.worktreeCwd).catch(() => null))?.branch ?? undefined;
      }
      if (!branch) {
        throw new Error(`Task ${task.taskId} has no branch to open a pull request from yet.`);
      }
      const mateProfile =
        state.profiles.find((p) => p.id === task.teammateId) ?? owner.profile;
      const existing = state.cards.find(
        (c) =>
          c.kind === "ship-pr" &&
          !c.resolvedAt &&
          c.payload.taskId === task.taskId,
      );
      const cardId = existing?.cardId ?? `ship-pr-${task.taskId}`;
      const stamp = cardTimestamps(existing, now());
      const card = await upsertCard({
        cardId,
        sessionId: mateProfile.sessionId,
        teammateId: mateProfile.id,
        kind: "ship-pr",
        payload: {
          taskId: task.taskId,
          branch,
          worktreeCwd: task.worktreeCwd ?? null,
          targetProjectCwd: task.targetProjectCwd,
        },
        ...stamp,
      });
      if (task.progress?.shipCardId !== cardId) {
        const upsertTask = deps?.upsertTask ?? upsertTeammateTask;
        await upsertTask({
          ...task,
          progress: { ...task.progress, shipCardId: cardId },
        }).catch(() => null);
      }
      return {
        linked: false,
        taskId: task.taskId,
        branch,
        cardId: card.cardId,
        status: "awaiting-user",
        note: "Posted a ship-pr consent card. Nothing is pushed until the user clicks Yes now.",
      };
    }

    case "teammates.propose": {
      const name = requiredText(input.name, "name", 60);
      const role = optionalText(input.role, "role", 200) ?? "";
      const instructions = optionalText(input.instructions, "instructions", 12_000) ?? "";
      const projectIds = optionalStringList(input.projectIds, "projectIds", 32, 1_024);
      const paths = optionalStringList(input.paths, "paths", 32, 256);
      const reason = optionalText(input.reason, "reason", 1_000);
      const existingMate = state.profiles.find(
        (p) => p.name.toLowerCase() === name.toLowerCase(),
      );
      if (existingMate) {
        return {
          created: false,
          alreadyExists: true,
          teammateId: existingMate.id,
          name: existingMate.name,
        };
      }
      const pendingCard = state.cards.find(
        (c) =>
          c.kind === "mate-proposal" &&
          !c.resolvedAt &&
          c.sessionId === source.id &&
          String(c.payload.name ?? "").toLowerCase() === name.toLowerCase(),
      );
      if (pendingCard) {
        return {
          cardId: pendingCard.cardId,
          status: "awaiting-user",
          alreadyPosted: true,
        };
      }
      const safeReq = (requestId || `${now()}`).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 100);
      const cardId = `mate-proposal-${safeReq}`;
      const scope =
        projectIds?.length || paths?.length
          ? {
              projects: projectIds?.length ? projectIds : ("all" as const),
              paths: paths ?? [],
            }
          : undefined;
      const card = await upsertCard({
        cardId,
        sessionId: source.id,
        kind: "mate-proposal",
        payload: {
          name,
          role,
          instructions,
          ...(scope ? { scope } : {}),
          reason: reason ?? (instructions ? instructions.slice(0, 280) : role),
        },
        createdAt: now(),
        updatedAt: now(),
      });
      return {
        cardId: card.cardId,
        status: "awaiting-user",
        note: "Posted a proposal card. The teammate is created only if the user clicks Create teammate.",
      };
    }

    case "teammates.suggest": {
      const target = optionalText(input.projectId, "projectId", 1_024) ?? source.cwd;
      const scanned: ScannedTeammateProject = await scanProject(target);
      const baseId = `mate-suggestions-${shortHash(scanned.projectId)}`;
      const existing = state.cards.find((c) => c.cardId === baseId);
      const cardId = existing?.resolvedAt ? `${baseId}-${now()}` : baseId;
      const card = await upsertCard({
        cardId,
        sessionId: source.id,
        kind: "mate-suggestions",
        payload: {
          drafts: scanned.scan.drafts.map((d) => ({ ...d })),
          found: scanned.scan.found,
          message: scanned.scan.message,
          projectId: scanned.projectId,
          projectName: scanned.projectName,
        },
        ...cardTimestamps(existing?.resolvedAt ? undefined : existing, now()),
      });
      return {
        cardId: card.cardId,
        projectId: scanned.projectId,
        drafts: scanned.scan.drafts.map((d) => d.name),
        found: scanned.scan.found,
        message: scanned.scan.message,
        status: "awaiting-user",
      };
    }

    case "teammates.add_project": {
      const folder = requiredText(input.path, "path", 1_024);
      const scanned = await scanProject(folder);
      if (!scanned.isGitRepo) {
        const baseId = `git-init-${shortHash(scanned.path)}`;
        const existing = state.cards.find((c) => c.cardId === baseId);
        const cardId = existing?.resolvedAt ? `${baseId}-${now()}` : baseId;
        const card = await upsertCard({
          cardId,
          sessionId: source.id,
          kind: "git-init",
          payload: { path: scanned.path },
          ...cardTimestamps(existing?.resolvedAt ? undefined : existing, now()),
        });
        return {
          added: false,
          isGitRepo: false,
          path: scanned.path,
          cardId: card.cardId,
          status: "awaiting-user",
          note: "Folder is not a git repository. Posted a git-init consent card for the user.",
        };
      }
      const projectPath = scanned.checkoutRoot;
      const remember = deps?.rememberProjectPath;
      if (remember) {
        remember(projectPath);
      } else {
        rememberProject(projectPath);
        notifyProjectPathsChanged();
      }
      return {
        added: true,
        isGitRepo: true,
        path: projectPath,
        name: scanned.projectName,
        suggestedRoles: scanned.scan.drafts.map((d) => d.name),
      };
    }
  }
}
