import { trackFeatureAction } from "../../telemetry/telemetry";
import { invoke } from "@tauri-apps/api/core";
import type { HarnessId, Session } from "../../sessions/model/session";
import { upsertSession } from "../../sessions/data/sessionStore";
import { defaultModelId } from "../../sessions/model/models";
import { renderGreeting } from "./teammatePrompts";
import {
  CODING_TEAM_CREW,
  TEAMMATE_TEMPLATES,
} from "./templates";
import { resolveTeammateOwner } from "./teammateRouting";
import { getTeammateTurnBridge } from "./teammateTurnBridge";
import {
  applyTeammateEvent,
  getTeammatesState,
  refreshTeammates,
  subscribeTeammates,
  syncLegacyRosterProjection,
  updateTeammatesState,
} from "./teammatesStore";
import type {
  CreateTeammateInput,
  PinnedSkill,
  TeammateAutonomy,
  TeammateCard,
  TeammateDelegation,
  TeammateMascot,
  TeammateProfile,
  TeammateScope,
  TeammateSettings,
  TeammateStatus,
  TeammateTask,
  TeammateWatch,
  UpdateTeammateInput,
  UpdateTeammateSettingsInput,
} from "./types";

export type TeammateSessionHost = {
  load(id: string): Promise<Session | null | undefined>;
  create(cwd: string): Session;
  add(session: Session): void;
  update?(session: Session): void;
  home(): Promise<string>;
};

export class TeammateRevisionConflict extends Error {
  readonly currentRevision: number;
  readonly serverProfile?: TeammateProfile;

  constructor(currentRevision: number, serverProfile?: TeammateProfile) {
    super("This teammate was edited elsewhere. Review the latest version and save again.");
    this.name = "TeammateRevisionConflict";
    this.currentRevision = currentRevision;
    this.serverProfile = serverProfile;
  }
}

function parseConflict(error: unknown): TeammateRevisionConflict | undefined {
  const raw = typeof error === "string" ? error : error instanceof Error ? error.message : "";
  if (!raw || raw[0] !== "{") return undefined;
  try {
    const parsed = JSON.parse(raw) as {
      code?: string;
      currentRevision?: number;
      profile?: TeammateProfile | null;
    };
    if (parsed.code === "conflict" && typeof parsed.currentRevision === "number") {
      return new TeammateRevisionConflict(
        parsed.currentRevision,
        parsed.profile ?? undefined,
      );
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export async function createTeammate(
  input: CreateTeammateInput,
): Promise<TeammateProfile> {
  const profile = await invoke<TeammateProfile>("teammates_create", {
    input: {
      ...input,
      role: input.role ?? "",
      instructions: input.instructions ?? "",
    },
  });
  trackFeatureAction("crew", "teammate_created");
  await refreshTeammates();
  return profile;
}

export async function createCodingTeam(options?: {
  autonomy?: "auto" | "ask";
  projectPaths?: string[];
  chatHarness?: string;
  chatModel?: string;
  pinned?: boolean;
}): Promise<TeammateProfile[]> {
  const taken = new Set(getTeammatesState().profiles.map((p) => p.name.toLowerCase()));
  const inputs: CreateTeammateInput[] = CODING_TEAM_CREW.map((template, index) => {
    const baseName = template.name;
    const name = taken.has(baseName.toLowerCase()) ? `${baseName} ${index + 1}` : baseName;
    taken.add(name.toLowerCase());
    return {
      requestId: crypto.randomUUID(),
      name,
      role: template.role,
      mascot: { ...template.mascot },
      instructions: template.instructions,
      scope: {
        projects: options?.projectPaths?.length ? options.projectPaths : "all",
        paths: [],
      },
      chatHarness: options?.chatHarness,
      chatModel: options?.chatModel,
      autonomy: options?.autonomy ?? "auto",
      pinned: options?.pinned ?? true,
    };
  });
  const created = await invoke<TeammateProfile[]>("teammates_create_many", { inputs });
  for (const _ of created) trackFeatureAction("crew", "teammate_created");
  await refreshTeammates();
  return created;
}

export async function createFromPreset(
  templateName: string,
  options?: {
    projectPaths?: string[];
    scopePaths?: string[];
    chatHarness?: string;
    chatModel?: string;
    autonomy?: TeammateAutonomy;
  },
): Promise<TeammateProfile> {
  const template = TEAMMATE_TEMPLATES.find((t) => t.name === templateName);
  return createTeammate({
    requestId: crypto.randomUUID(),
    name: template?.name ?? templateName,
    role: template?.role ?? "",
    mascot: template?.mascot ? { ...template.mascot } : undefined,
    instructions: template?.instructions ?? "",
    scope: {
      projects: options?.projectPaths?.length ? options.projectPaths : "all",
      paths: options?.scopePaths ?? [],
    },
    chatHarness: options?.chatHarness,
    chatModel: options?.chatModel,
    autonomy: options?.autonomy ?? "auto",
    pinned: true,
  });
}

export async function updateTeammate(
  id: string,
  patch: UpdateTeammateInput,
  expectedRevision?: number,
): Promise<TeammateProfile> {
  const revision =
    expectedRevision ??
    getTeammatesState().profiles.find((p) => p.id === id)?.revision;
  if (revision === undefined) {
    throw new Error("Teammate not found");
  }
  try {
    const profile = await invoke<TeammateProfile>("teammates_update", {
      id,
      patch,
      expectedRevision: revision,
    });
    await refreshTeammates();
    return profile;
  } catch (error) {
    const conflict = parseConflict(error);
    if (conflict) throw conflict;
    throw error;
  }
}

export async function removeTeammate(id: string): Promise<void> {
  const before = getTeammatesState();
  const profile = before.profiles.find((p) => p.id === id);
  const bridge = getTeammateTurnBridge();
  if (profile?.sessionId) bridge?.stop(profile.sessionId);
  for (const task of before.tasks) {
    if (
      task.teammateId === id &&
      task.workerSessionId &&
      ["queued", "starting", "working", "waiting"].includes(task.state)
    ) {
      bridge?.stop(task.workerSessionId);
    }
  }
  await invoke("teammates_remove", { id });
  await refreshTeammates();
}

export async function updateTeammateSettings(
  patch: UpdateTeammateSettingsInput,
): Promise<TeammateSettings> {
  return invoke<TeammateSettings>("teammates_update_settings", { patch });
}

export async function setTeammateStatus(id: string, status: TeammateStatus): Promise<void> {
  return invoke("teammates_set_status", { id, status });
}

export async function toggleTeammateReaction(
  sessionId: string,
  messageId: string,
  emoji: string,
  actor: "user" | "teammate" = "user",
): Promise<void> {
  const before = getTeammatesState();
  const existing = before.reactions.find(
    (r) =>
      r.sessionId === sessionId &&
      r.messageId === messageId &&
      r.emoji === emoji &&
      r.actor === actor,
  );
  const optimistic = existing
    ? before.reactions.filter((r) => r !== existing)
    : [
        ...before.reactions,
        { sessionId, messageId, emoji, actor, createdAt: Date.now() },
      ];
  updateTeammatesState((current) =>
    applyTeammateEvent(current, {
      kind: "reactions-changed",
      sessionId,
      messageId,
      reactions: optimistic.filter(
        (r) => r.sessionId === sessionId && r.messageId === messageId,
      ),
    }),
  );
  try {
    await invoke("teammates_react", { sessionId, messageId, emoji, actor });
  } catch (error) {
    updateTeammatesState((current) =>
      applyTeammateEvent(current, {
        kind: "reactions-changed",
        sessionId,
        messageId,
        reactions: before.reactions.filter(
          (r) => r.sessionId === sessionId && r.messageId === messageId,
        ),
      }),
    );
    throw error;
  }
}

export async function markTeammateRead(
  teammateId: string,
  options?: { readAt?: number; markedUnread?: boolean },
): Promise<void> {
  await invoke("teammates_mark_read", {
    teammateId,
    readAt: options?.readAt ?? Date.now(),
    markedUnread: options?.markedUnread ?? false,
  });
}

export async function addApprovalRuleForRequest(
  teammateId: string,
  requestId: number,
  sessionId?: string,
): Promise<void> {
  await invoke("teammates_add_rule", {
    teammateId,
    requestId,
    sessionId: sessionId ?? null,
  });
}

export async function removeApprovalRule(
  teammateId: string,
  command: string,
): Promise<void> {
  await invoke("teammates_remove_rule", { teammateId, command });
}

export async function upsertTeammateCard(card: TeammateCard): Promise<TeammateCard> {
  const saved = await invoke<TeammateCard>("teammates_upsert_card", { card });
  if (saved) {
    updateTeammatesState((s) =>
      applyTeammateEvent(s, { kind: "card-upserted", card: saved, at: saved.updatedAt }),
    );
  }
  return saved ?? card;
}

export type TeammateProjectDraft = {
  name: string;
  role: string;
  mascot: TeammateMascot;
  scope: TeammateScope;
};

export type ScannedTeammateProject = {
  path: string;
  projectId: string;
  projectName: string;
  isGitRepo: boolean;
  checkoutRoot: string;
  scan: {
    drafts: TeammateProjectDraft[];
    found: string[];
    message: string;
  };
};

export type TeammateWorkspaceGitInfo = {
  path: string;
  root: string;
  isGitRepo: boolean;
  branch: string | null;
  dirty: boolean;
  upstream: string | null;
  remote: string | null;
};

export async function scanTeammateProject(path: string): Promise<ScannedTeammateProject> {
  return invoke<ScannedTeammateProject>("teammates_scan_project", { path });
}

export async function inspectTeammateWorkspaceGit(
  cwd: string,
): Promise<TeammateWorkspaceGitInfo> {
  return invoke<TeammateWorkspaceGitInfo>("teammates_workspace_git_info", { cwd });
}

export async function saveTeammateWatch(watch: TeammateWatch): Promise<TeammateWatch> {
  return invoke<TeammateWatch>("teammates_save_watch", { watch });
}

export async function deleteTeammateWatch(watchId: string): Promise<void> {
  return invoke("teammates_delete_watch", { watchId });
}

export async function stopAllTeammates(): Promise<{ delegations: number; tasks: number }> {
  return invoke<{ delegations: number; tasks: number }>("teammates_stop_all");
}

export async function writeTeammateMemory(
  teammateId: string,
  memory: string,
  expectedHash?: string | null,
  action: "memory_saved" | "memory_deleted" = "memory_saved",
): Promise<string> {
  const hash = await invoke<string>("teammates_write_memory", {
    teammateId,
    memory,
    expectedHash: expectedHash ?? null,
  });
  trackFeatureAction("memory", action);
  await refreshTeammates().catch(() => {});
  return hash;
}

export async function retryTeammateTask(
  task: TeammateTask,
  hint?: string,
): Promise<TeammateTask> {
  const baseBrief =
    typeof task.progress?.brief === "string" && task.progress.brief.trim()
      ? task.progress.brief.trim()
      : task.title;
  const note = hint?.trim();
  const nextBrief = note
    ? `${baseBrief}\n\nRetry guidance from user:\n${note}`
    : baseBrief;
  const created = await createTeammateTask({
    requestId: `retry-${task.taskId}-${Date.now()}`,
    teammateId: task.teammateId,
    title: task.title,
    brief: nextBrief,
    targetProjectCwd: task.targetProjectCwd,
    ...(task.sourceMessageId ? { sourceMessageId: task.sourceMessageId } : {}),
    ...(typeof task.progress?.baseRef === "string" ? { baseRef: task.progress.baseRef } : {}),
  });
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("vibegrid:teammates-sweep-now"));
  }
  return created;
}

function greetingBlockFor(profile: TeammateProfile, now: number): Session["blocks"][number] {
  return {
    id: `teammate-greeting-${profile.id}`,
    role: "assistant",
    text: renderGreeting({ kind: profile.kind, name: profile.name, role: profile.role }),
    startedAt: now,
    sentAt: now,
  };
}

async function persistGreetingOnce(
  session: Session,
  profile: TeammateProfile,
  host: TeammateSessionHost,
): Promise<void> {
  const hasGreeting = session.blocks.some(
    (b) => b.id === `teammate-greeting-${profile.id}`,
  );
  const hasVisible = session.blocks.some(
    (b) => !b.tool && !b.draft && b.text.trim().length > 0,
  );
  if (hasGreeting || hasVisible) return;
  const others = getTeammatesState().profiles;
  const allProfiles = others.some((p) => p.id === profile.id)
    ? others
    : [...others, profile];
  syncLegacyRosterProjection(allProfiles);
  const greeting = greetingBlockFor(profile, profile.createdAt || Date.now());
  session.blocks = [...session.blocks, greeting];
  host.update?.(session);
  await upsertSession(session).catch(() => undefined);
}

export async function ensureTeammateSession(
  profile: TeammateProfile,
  host: TeammateSessionHost,
): Promise<Session> {
  const existing = await host.load(profile.sessionId);
  if (existing) {
    await persistGreetingOnce(existing, profile, host);
    return existing;
  }
  const projects = Array.isArray(profile.scope.projects) ? profile.scope.projects : [];
  const cwd = projects[0] ?? (await host.home());
  const base = host.create(cwd);
  const harness = (profile.chatModelSelection.harness || base.harness) as HarnessId;
  const model =
    profile.chatModelSelection.model ||
    (harness === base.harness ? base.model : defaultModelId(harness));
  const session: Session = {
    ...base,
    id: profile.sessionId,
    harness,
    model,
    ...(profile.chatModelSelection.modelSettings
      ? { modelSettings: profile.chatModelSelection.modelSettings }
      : harness !== base.harness
        ? { modelSettings: {} }
        : {}),
    runtimeMode: "auto",
    title: profile.name,
  };
  const others = getTeammatesState().profiles;
  const allProfiles = others.some((p) => p.id === profile.id)
    ? others
    : [...others, profile];
  syncLegacyRosterProjection(allProfiles);
  session.blocks = [...session.blocks, greetingBlockFor(profile, profile.createdAt || Date.now())];
  host.add(session);
  await upsertSession(session).catch(() => undefined);
  return session;
}

export function hasActiveTeammateWork(state = getTeammatesState()): boolean {
  const activeDelegations = state.delegations.some(
    (d) => !["completed", "failed", "cancelled"].includes(d.state),
  );
  const activeTasks = state.tasks.some((t) =>
    ["queued", "starting", "working", "waiting"].includes(t.state),
  );
  const workingProfiles = state.profiles.some(
    (p) => p.status === "working" || p.status === "waiting",
  );
  return activeDelegations || activeTasks || workingProfiles;
}

export function subscribeTeammateChanges(listener: () => void): () => void {
  return subscribeTeammates(listener);
}

export { applyTeammateEvent, resolveTeammateOwner };
export type { PinnedSkill, TeammateMascot, TeammateScope };

export async function upsertTeammateTask(task: TeammateTask): Promise<TeammateTask> {
  const saved = await invoke<TeammateTask>("teammates_upsert_task", { task });
  if (saved) {
    updateTeammatesState((s) => applyTeammateEvent(s, { kind: "task-upserted", task: saved, at: saved.updatedAt }));
  }
  return saved ?? task;
}

export async function upsertTeammateDelegation(
  delegation: TeammateDelegation,
): Promise<TeammateDelegation> {
  const saved = await invoke<TeammateDelegation>("teammates_upsert_delegation", { delegation });
  if (saved) {
    updateTeammatesState((s) => applyTeammateEvent(s, { kind: "delegation-upserted", delegation: saved, at: saved.updatedAt }));
  }
  return saved ?? delegation;
}

export type CreateTeammateDelegationInput = {
  requestId: string;
  fromTeammateId: string;
  fromSessionId?: string;
  fromTurnId?: string;
  toTeammateId?: string;
  projectId?: string;
  paths?: string[];
  brief: string;
  sourceMessages?: string[];
  humanRooted: boolean;
  autonomy?: TeammateAutonomy;
};

export async function createTeammateDelegation(
  input: CreateTeammateDelegationInput,
): Promise<TeammateDelegation> {
  return invoke<TeammateDelegation>("teammates_create_delegation", { input });
}

export type CreateTeammateTaskInput = {
  requestId?: string;
  teammateId: string;
  title: string;
  brief?: string;
  targetProjectCwd: string;
  sourceMessageId?: string;
  delegationId?: string;
  delegationTurnId?: string;
  workerSessionId?: string;
  branch?: string;
  baseRef?: string;
  worktreeCwd?: string;
  selfStep?: boolean;
};

export async function createTeammateTask(
  input: CreateTeammateTaskInput,
): Promise<TeammateTask> {
  const task=await invoke<TeammateTask>("teammates_create_task", { input });
  if(!task?.taskId)throw new Error("The task was not acknowledged.");
  trackFeatureAction("crew", "crew_task_created");
  updateTeammatesState(state=>{
    const previous=state.tasks.find(t=>t.taskId===task.taskId);
    return previous&&previous.revision>=task.revision?state:applyTeammateEvent(state,{kind:"task-upserted",task,at:task.updatedAt});
  });
  return task;
}

export async function createTeammateTasks(
  inputs: CreateTeammateTaskInput[],
): Promise<TeammateTask[]> {
  const tasks = await invoke<TeammateTask[]>("teammates_create_tasks", { inputs });
  for (const _ of tasks ?? []) trackFeatureAction("crew", "crew_task_created");
  return tasks;
}
