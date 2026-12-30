import {prepareMemory,readProjectMemory,projectKey} from "./crewMemory";
import { invoke } from "@tauri-apps/api/core";
import { loadRecents } from "../../projects/model/recents";
import type { Session } from "../../sessions/model/session";
import { readSharedCrewMemory } from "./memoryEntries";
import {
  describeTeammateGuardrails,
  loadTeammateCapabilities,
} from "./capabilityGuard";
import { SELF_STEPS_PER_REQUEST } from "./templates";
import {
  buildProjectNoteSummaries,
  describeObservedTask,
  describeTeammateScope,
  renderTeammateContextSection,
  renderWorkerContextSection,
  type FinishedWorkGroup,
  type ObservedTask,
  type ProjectNoteSummary,
  type TeammateRosterEntry,
} from "./teammatePrompts";
import type {
  TeammateDelegation,
  TeammateProfile,
  TeammateScope,
  TeammateTask,
} from "./types";
import type { getTeammatesState } from "./teammatesStore";

type TeammateState = ReturnType<typeof getTeammatesState>;

function namesForScope(scope: TeammateScope): string[] {
  if (scope.projects === "all") return [];
  return scope.projects.map(
    (path) => path.replace(/\/+$/u, "").split("/").filter(Boolean).pop() ?? path,
  );
}

function scopeOwns(scope: TeammateScope): string[] | undefined {
  if (Array.isArray(scope.projects) && scope.projects.length > 0) {
    return scope.projects
      .map((path) => path.replace(/\/+$/u, "").split("/").filter(Boolean).pop() ?? path)
      .slice(0, 8);
  }
  if (scope.paths.length > 0) return scope.paths.slice(0, 8);
  return undefined;
}

function observedForTask(task: TeammateTask): string | null {
  const pr = task.progress?.pr;
  const observed: ObservedTask = {
    pr: pr
      ? {
          number: pr.number,
          url: pr.url,
          state: pr.state,
          ...(pr.isDraft !== undefined ? { isDraft: pr.isDraft } : {}),
        }
      : null,
    branch: task.branch ?? task.progress?.branch ?? null,
    lastTurnState: task.state,
    lastError: task.state === "failed" ? task.resultSummary ?? "failed" : null,
  };
  if (!pr && !task.branch && !task.progress?.branch) {
    return task.resultSummary ? `recorded summary: ${task.resultSummary.slice(0, 200)}` : null;
  }
  return describeObservedTask(observed);
}

export function buildFinishedWorkGroups(
  tasks: readonly TeammateTask[],
  nowMs = Date.now(),
  options?: {
    readonly session?: Session | null;
    readonly delegations?: readonly TeammateDelegation[];
  },
): FinishedWorkGroup[] {
  const groups = new Map<string, TeammateTask[]>();
  for (const task of tasks) {
    const key = task.sourceMessageId || "earlier";
    const list = groups.get(key) ?? [];
    list.push(task);
    groups.set(key, list);
  }
  const recentCutoff = nowMs - 3_600_000;
  const out: Array<{ group: FinishedWorkGroup; at: number }> = [];
  for (const [key, list] of groups) {
    const sorted = [...list].sort((a, b) => b.updatedAt - a.updatedAt);
    const sourceMessageId = key === "earlier" ? null : key;
    const endedTasks = sorted.filter((t) =>
      ["completed", "failed", "cancelled"].includes(t.state),
    );
    const ended = endedTasks
      .filter((t) => !t.progress?.recapDeliveredAt || t.updatedAt >= recentCutoff)
      .slice(0, 6)
      .map((t) => ({
        title: t.title,
        state: t.state,
        resultSummary: t.resultSummary ?? null,
        threadId: t.workerSessionId ?? null,
        observed: observedForTask(t),
      }));
    const stillRunning = sorted
      .filter((t) => ["queued", "starting", "working", "waiting"].includes(t.state))
      .slice(0, 8)
      .map((t) => t.title);
    if (ended.length === 0 && stillRunning.length === 0) continue;
    const unrecapped = endedTasks.some(
      (t) => !t.progress?.recapDeliveredAt && !t.stoppedByUser && t.state !== "cancelled",
    );
    const stepsUsed = sorted.filter((t) => t.progress?.selfStep === true).length;
    const stepsLeft = Math.max(0, SELF_STEPS_PER_REQUEST - stepsUsed);
    const requestBlock = sourceMessageId
      ? options?.session?.blocks.find(
          (b) => b.id === sourceMessageId && b.role === "user" && b.text.trim(),
        )
      : undefined;
    const linkedDelegation = sourceMessageId?.startsWith("delegation:")
      ? options?.delegations?.find(
          (d) => `delegation:${d.delegationId}` === sourceMessageId,
        )
      : undefined;
    const requestText = requestBlock
      ? requestBlock.text.trim().slice(0, 300)
      : linkedDelegation
        ? linkedDelegation.brief.slice(0, 300)
        : null;
    out.push({
      group: {
        sourceMessageId,
        requestText,
        ended,
        stillRunning,
        mustSpeak: unrecapped,
        stepsLeft,
      },
      at: sorted[0]?.updatedAt ?? 0,
    });
  }
  return out
    .sort((a, b) => b.at - a.at)
    .slice(0, 4)
    .map((entry) => entry.group);
}

export function isHumanRootedTeammateTurn(promptText: string): boolean {
  const trimmed = promptText.trimStart();
  return (
    !trimmed.startsWith("teammates:checkin:") &&
    !trimmed.startsWith("teammates:report:") &&
    !trimmed.startsWith("Automation:") &&
    !trimmed.startsWith("[Heartbeat]") &&
    !trimmed.startsWith("<habit_run")
  );
}

export function activeDelegationFor(
  state: TeammateState,
  profileId: string,
  sessionId?: string,
) {
  const open = state.delegations
    .filter(
      (d) =>
        (d.toTeammateId === profileId || d.fromTeammateId === profileId) &&
        !["completed", "failed", "cancelled"].includes(d.state),
    )
    .sort((a, b) => {
      if (sessionId) {
        const aIn = a.toSessionId === sessionId ? 1 : 0;
        const bIn = b.toSessionId === sessionId ? 1 : 0;
        if (aIn !== bIn) return bIn - aIn;
      }
      return b.updatedAt - a.updatedAt;
    });
  if (!sessionId) return open[0];
  return (
    open.find(
      (d) => d.toSessionId === sessionId || d.fromSessionId === sessionId,
    ) ?? undefined
  );
}

export function projectIdsForProfile(
  profile: TeammateProfile,
  state: TeammateState,
  currentCwd: string,
): string[] {
  const ids = new Set<string>();
  if (Array.isArray(profile.scope.projects)) {
    for (const p of profile.scope.projects) if (p) ids.add(p);
  } else {
    for (const task of state.tasks) {
      if (task.teammateId === profile.id && task.targetProjectCwd) {
        ids.add(task.targetProjectCwd);
      }
    }
  }
  if (currentCwd && (profile.scope.projects === "all" || profile.kind === "main")) {
    ids.add(currentCwd);
  }
  return [...ids].slice(0, 16);
}

async function teammateBasics(profile: TeammateProfile, workCwd: string) {
  const sharedCrewMemory = prepareMemory(
    "shared",
    await readSharedCrewMemory().catch(() => ""),
  ).slice(0, 4000);
  const ownMemory = prepareMemory(profile.id, profile.memory ?? "").slice(0, 2000);
  const projectMemory = prepareMemory(
    projectKey(workCwd),
    readProjectMemory(workCwd),
  ).slice(0, 2000);
  const capabilities = await loadTeammateCapabilities(profile.id);
  return {
    sharedCrewMemory,
    guardrails: describeTeammateGuardrails(capabilities, profile.scope.paths),
    instructions: [
      profile.instructions,
      ownMemory && `Current teammate notes:\n${ownMemory}`,
      projectMemory && `Current project notes:\n${projectMemory}`,
    ]
      .filter(Boolean)
      .join("\n\n"),
  };
}

export async function buildWorkerContextSectionForTurn(input: {
  readonly task: TeammateTask;
  readonly profile: TeammateProfile;
  readonly state: TeammateState;
  readonly workCwd: string;
}): Promise<string> {
  const { task, profile, state } = input;
  const main = state.profiles.find((p) => p.kind === "main");
  const { sharedCrewMemory, guardrails, instructions } = await teammateBasics(
    profile,
    task.targetProjectCwd || input.workCwd,
  );
  return renderWorkerContextSection({
    mate: {
      id: profile.id,
      kind: profile.kind,
      name: profile.name,
      role: profile.role,
      instructions,
      scope: profile.scope,
      scopeProjectNames: namesForScope(profile.scope),
      pinnedSkills: profile.pinnedSkills,
    },
    guardrails,
    sharedMemory: [
      main && main.id !== profile.id && main.memory
        ? prepareMemory(main.id, main.memory)
        : "",
      sharedCrewMemory,
    ]
      .filter(Boolean)
      .join("\n"),
  });
}

export async function buildTeammateContextSectionForTurn(input: {
  readonly sessionId: string;
  readonly profile: TeammateProfile;
  readonly promptText: string;
  readonly workCwd: string;
  readonly cli: string;
  readonly state: TeammateState;
  readonly sessions?: readonly Session[];
}): Promise<string> {
  const { profile, state, workCwd, sessionId } = input;
  const recents = loadRecents();
  const main = state.profiles.find((p) => p.kind === "main");
  const busySessionIds = new Set(
    (input.sessions ?? []).filter((s) => s.busy).map((s) => s.id),
  );
  const roster: TeammateRosterEntry[] = state.profiles.map((p) => ({
    id: p.id,
    kind: p.kind,
    name: p.name,
    role: p.role,
    scopeLabel: describeTeammateScope(p.scope, namesForScope(p.scope)),
    busy: p.status === "working" || busySessionIds.has(p.sessionId),
    memoryIndex: prepareMemory(p.id,p.memory??""),
    ...(scopeOwns(p.scope) ? { owns: scopeOwns(p.scope)! } : {}),
    sessionId: p.sessionId,
  }));
  const promptDelegationId = /^Crew delegation\s+(\S+)\s+from\s/u.exec(
    input.promptText.trimStart(),
  )?.[1];
  const active = promptDelegationId
    ? state.delegations.find(
        (d) =>
          d.delegationId === promptDelegationId &&
          d.toTeammateId === profile.id &&
          !["completed", "failed", "cancelled"].includes(d.state),
      )
    : undefined;
  const namesById = new Map(state.profiles.map((p) => [p.id, p.name]));
  const delegation = active
    ? {
        chainNames: active.chain.map((id) => namesById.get(id) ?? id),
        depth: active.depth,
        humanRooted: active.humanRooted,
      }
    : {
        chainNames: [],
        depth: 0,
        humanRooted: isHumanRootedTeammateTurn(input.promptText),
      };
  const scopeNames = namesForScope(profile.scope);

  const projectIds = projectIdsForProfile(profile, state, workCwd);
  const projectNames: Record<string, string> = {};
  for (const id of projectIds) {
    projectNames[id] =
      recents.find((r) => r.path === id)?.path.replace(/\/+$/u, "").split("/").pop() ||
      id.replace(/\/+$/u, "").split("/").pop() ||
      id;
  }
  let projectNotes: ProjectNoteSummary[] = [];
  try {
    const remoteNotes = await invoke<Array<{ projectId: string; projectName: string; lines: string[] }>>(
      "teammates_project_notes",
      { projectIds, projectNames },
    );
    projectNotes = remoteNotes
      .filter((n) => Array.isArray(n.lines) && n.lines.length > 0)
      .slice(0, 4)
      .map((n) => ({ projectId: n.projectId, projectName: n.projectName, lines: n.lines }));
  } catch {
    projectNotes = buildProjectNoteSummaries(
      state.tasks,
      new Map(Object.entries(projectNames)),
      new Set(projectIds),
      Date.now(),
    );
  }

  const { sharedCrewMemory, guardrails, instructions } = await teammateBasics(profile, workCwd);

  const dashboardContract = [
    "Agent Dashboards (Mission Control -> Dashboards):",
    "- Emit a fenced ```crew-dashboard block to publish or update a pinned sandboxed dashboard.",
    "- Place `<!-- title: Dashboard Name -->` on the first line inside the block so repeated runs replace the same dashboard in place (keyed by owner + normalized title).",
    "- Sandbox contract: self-contained inline HTML/CSS/JS only, no external assets (strict CSP blocks remote scripts, stylesheets, images, and network fetches).",
    "- Theme CSS variables provided: `--foreground`, `--card`, `--accent`, `--border`, `--chart-1`, `--chart-2`, `--chart-3`, `--chart-4`.",
    "- Call `window.crewReply(text)` from interactive buttons to send a follow-up prompt back to the chat.",
  ].join("\n");

  const combinedGlobalMemory = [
    profile.kind !== "main" && main?.memory ? prepareMemory(main.id,main.memory) : "",
    sharedCrewMemory ? `Shared Crew Brain:\n${sharedCrewMemory}` : "",
    dashboardContract,
  ]
    .filter(Boolean)
    .join("\n\n");

  return renderTeammateContextSection({
    mate: {
      id: profile.id,
      kind: profile.kind,
      name: profile.name,
      role: profile.role,
      instructions: [
        instructions,
        profile.kind === "main" && sharedCrewMemory
          ? `Shared Crew Brain:\n${sharedCrewMemory}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      scope: profile.scope,
      scopeProjectNames: scopeNames,
      workspace: {
        projectId: projectIds[0] ?? workCwd,
        workspaceRoot: workCwd,
      },
      pinnedSkills: profile.pinnedSkills,
    },
    roster,
    delegation,
    controlWithoutAsking: state.settings.controlWithoutAsking,
    finishedWork: buildFinishedWorkGroups(
      state.tasks.filter((t) => t.teammateId === profile.id),
      Date.now(),
      {
        session: input.sessions?.find((s) => s.id === sessionId) ?? null,
        delegations: state.delegations,
      },
    ),
    projectNotes,
    ...(combinedGlobalMemory ? { globalMemoryIndex: combinedGlobalMemory } : {}),
    guardrails,
    cli: input.cli,
    cliToolsAvailable: true,
  });
}
