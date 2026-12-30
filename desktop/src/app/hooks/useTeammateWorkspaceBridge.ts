import { keybindingPressed } from "../../features/settings/model/settings";
import { IS_MAC } from "../../platform/tauri/platform";
import {crewRailEntries} from "../../features/teammates/model/crewRail";
import {maintainManagedProviders} from "../../features/teammates/model/managedRuntimeUpdates";
import {checkFollowUps,extractFollowUpsFromText,loadProactivitySettings,upsertFollowUp} from "../../features/teammates/model/crewFollowUps";
import {enqueueDockMessage} from "../../features/teammates/model/warRoomDelivery";
import {sideThreadOwner} from "../../features/teammates/model/teammateThreads";
import {controlChat} from "../../features/teammates/island/islandChat";
import {routeIslandAction,type IslandAction} from "../../features/teammates/island/islandActions";
import { useIslandActivity } from "../../features/teammates/island/useIslandActivity";
import {
  useEffect,
  useMemo,
  useState,
  useRef,
  type Dispatch,
  type SetStateAction,
} from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import type { ApprovalDecision } from "../../integrations/harness/core/types";
import { homeDir } from "../../platform/tauri/fs";
import {
  newDefaultSession,
  type HarnessId,
  type Session,
} from "../../features/sessions/model/session";
import { defaultModelId } from "../../features/sessions/model/models";
import type { UserQuestionReply } from "../../features/sessions/model/userQuestion";
import { createWorktree } from "../../features/source-control/model/worktrees";
import {
  ensureTeammateSession,
  upsertTeammateTask,
  type TeammateSessionHost,
} from "../../features/teammates/model/teammatesActions";
import {
  getTeammatesState,
  initTeammates,
  useTeammatesState,
} from "../../features/teammates/model/teammatesStore";
import {
  registerTeammateTurnBridge,
  type TeammateTurnBridge,
} from "../../features/teammates/model/teammateTurnBridge";
import {
  createTeammateOutboxRuntime,
  type TeammateOutboxRuntime,
} from "../../features/teammates/model/teammateOutboxRuntime";
import {
  deriveWorkerTaskPatch,
  workerBranchForTask,
} from "../../features/teammates/model/teammateWorkerRuntime";
import {
  cleanTaskWorktree,
  decideWorktreeCreationFailure,
  selectAutoCleanableTasks,
} from "../../features/teammates/model/worktreeLifecycle";
import { recordTeammateUsage } from "../../features/teammates/model/teammateSpend";
import { checkTeammateBudget, gateTeammateTurn } from "../../features/teammates/model/teammateTurnGate";
import { sweepPlaybookRuns } from "../../features/teammates/model/playbookRuntime";
import {
  backupModelKey,
  loadBackupModels,
  selectFallbackModel,
} from "../../features/teammates/model/backupModels";
import { loadTeammateBusyPrefs } from "../../features/teammates/model/busyMessageMode";
import {
  recordTraceSpan,
  resolveTurnTraceMetrics,
  type TraceSpan,
} from "../../features/teammates/model/crewTrace";
import { notifyCrewBridgeEvent } from "../../features/teammates/model/crewBridges";
import { blockTime } from "../../features/teammates/model/teammateThread.logic";
import {findNextAttentionTeammate,matchCrewShortcut} from "../../features/teammates/model/crewShortcuts";
import {PLAYBOOK_VIEW as crewPlaybooksView} from "../../features/teammates/model/crewTasks";
import {
  createCrewSweepRunner,
  CREW_WORKER_SWEEP_INTERVAL_MS,
} from "../../features/teammates/model/crewSweepRunner";
import { upsertSession } from "../../features/sessions/data/sessionStore";
import {
  TEAMMATE_CLOSE_EVENT,
  TEAMMATE_OPEN_EVENT,
  TEAMMATE_STOP_ALL_EVENT,
  TEAMMATE_SWEEP_NOW_EVENT,
  loadOpenTeammateId,
  openCrewDeepLink,
  openNewTeammateDialog,
  requestStopAllTeammatesConfirm,
  type TeammateOpenDetail,
} from "../../features/teammates/model/teammateUiBus";
import type {
  TeammateProfile,
  TeammateStatus,
  TeammateTask,
} from "../../features/teammates/model/types";
import { loadNotificationsEnabled } from "../../features/notifications/model/notifications";
import { isWindowFocused } from "../../features/notifications/model/notifications";
import { syncDockBadge } from "../../features/notifications/model/dockBadge";
import {
  announceTeammateNotification,
  planTeammateNotifications,
} from "../../features/teammates/model/teammateNotifications";
import {
  CREW_MENU_NEW_EVENT,
  CREW_MENU_OPEN_EVENT,
  CREW_MENU_STOP_ALL_EVENT,
  computeCrewMenuTarget,
  decideCrewMenuToggle,
  isCrewToggleShortcut,
} from "../../features/teammates/model/teammateMenu";
import {
  CREW_DASHBOARD_REFRESH_EVENT,
  CREW_DASHBOARDS_CHANGED_EVENT,
  type CrewDashboardItem,
} from "../../features/teammates/ui/CrewDashboardsView";
import type { Submit, SubmitOptions } from "../model/workspaceTypes";

export type TeammateWorkspaceBridgeInput = {
  readonly sessionsRef: { current: Session[] };
  readonly setSessions: Dispatch<SetStateAction<Session[]>>;
  readonly projectCwdRef: { current: string };
  readonly sessions?: readonly Session[];
  readonly ensureOpenSession: (sessionId: string) => Promise<Session | null>;
  readonly onSubmit: Submit;
  readonly onStop: (sessionId: string) => void;
  readonly onApproval: (
    sessionId: string,
    requestId: number,
    decision: ApprovalDecision,
  ) => void;
  readonly onQuestionReply: (
    sessionId: string,
    requestId: number,
    reply: UserQuestionReply,
  ) => void;
  readonly openTeammatesView: (
    teammateId?: string | null,
    taskId?: string | null,
  ) => void;
  readonly closeTeammatesView: () => void;
  readonly teammatesOpen?: boolean;
  readonly activeTeammateId?: string | null;
  readonly activeSessionId?: string | null;
  readonly activeTaskId?: string | null;
  readonly excludedSessions?: ReadonlySet<string>;
  readonly chatVisible?: boolean;
  readonly openChat?: (sessionId: string) => void;
};

function lastHumanActivityMs(session: Session): number {
  let latest = 0;
  for (const block of session.blocks) {
    if (block.role !== "user" || block.internal || block.draft || block.monoHabit) continue;
    if (block.text.trimStart().startsWith("teammates:checkin:")) continue;
    const at = blockTime(block, 0);
    if (at > latest) latest = at;
  }
  return latest;
}

export type ExtractedCrewDashboard = {
  readonly title: string;
  readonly html: string;
};

export function buildCrewDashboardKey(ownerTeammateId: string, title: string): string {
  const owner = ownerTeammateId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  const slug = title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  return `${owner || "crew"}:${slug || "dashboard"}`;
}

export function extractCrewDashboardsFromText(
  text: string,
  defaultTitle: string,
): ExtractedCrewDashboard[] {
  if (!text) return [];
  const results: ExtractedCrewDashboard[] = [];
  const pattern = /```crew-dashboard[^\r\n]*\r?\n([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const rawBody = (match[1] ?? "").trim();
    if (!rawBody) continue;
    let title = defaultTitle;
    let html = rawBody;
    const titleMatch = rawBody.match(
      /^<!--\s*title\s*:\s*(.+?)\s*-->\s*(?:\r?\n)?([\s\S]*)$/i,
    );
    if (titleMatch) {
      const parsedTitle = (titleMatch[1] ?? "").trim();
      const restHtml = (titleMatch[2] ?? "").trim();
      if (parsedTitle) title = parsedTitle;
      html = restHtml;
    }
    if (!html || !/<[a-z][^>]*>/i.test(html)) continue;
    results.push({ title, html });
  }
  return results;
}

export function buildDashboardRefreshPrompt(dashboard: CrewDashboardItem): string {
  const basePrompt = dashboard.sourcePrompt?.trim()
    ? dashboard.sourcePrompt.trim()
    : `Refresh the "${dashboard.title}" dashboard with the latest metrics and status.`;
  return [
    basePrompt,
    "",
    `Return an updated self-contained \`\`\`crew-dashboard block starting with \`<!-- title: ${dashboard.title} -->\` so it updates in place.`,
  ].join("\n");
}

export async function runDashboardRefreshSweep(deps: {
  readonly dashboards: readonly CrewDashboardItem[];
  readonly profiles: readonly TeammateProfile[];
  readonly sessions: readonly Session[];
  readonly nowMs: number;
  readonly inFlightKeys: Set<string>;
  readonly checkBudget: (teammateId: string) => Promise<{ blocked: boolean }>;
  readonly ensureSession: (profile: TeammateProfile) => Promise<Session>;
  readonly submit: (
    sessionId: string,
    prompt: string,
    options?: SubmitOptions,
  ) => unknown;
}): Promise<number> {
  const sessionById = new Map(deps.sessions.map((s) => [s.id, s]));
  const profileById = new Map(deps.profiles.map((p) => [p.id, p]));
  const budgetCache = new Map<string, boolean>();
  const busyOwnersThisSweep = new Set<string>();
  let refreshed = 0;

  for (const dash of deps.dashboards) {
    const intervalMin = dash.refreshIntervalMin ?? 0;
    if (!Number.isFinite(intervalMin) || intervalMin <= 0) continue;
    const intervalMs = intervalMin * 60_000;
    if (deps.nowMs - dash.updatedAt < intervalMs) continue;

    const owner = profileById.get(dash.ownerTeammateId);
    if (!owner || owner.status === "paused") continue;
    if (busyOwnersThisSweep.has(owner.id)) continue;

    const ownerSession = sessionById.get(owner.sessionId);
    const ownerBusy =
      owner.status === "working" ||
      owner.status === "waiting" ||
      Boolean(ownerSession?.busy) ||
      Boolean(ownerSession?.blocks.some((b) => b.tool?.status === "running"));
    if (ownerBusy) continue;

    let blocked = budgetCache.get(owner.id);
    if (blocked === undefined) {
      const check = await deps.checkBudget(owner.id).catch(() => ({ blocked: false }));
      blocked = Boolean(check.blocked);
      budgetCache.set(owner.id, blocked);
    }
    if (blocked) continue;

    const flightKey =
      dash.dashboardKey?.trim() || buildCrewDashboardKey(dash.ownerTeammateId, dash.title);
    if (deps.inFlightKeys.has(flightKey)) continue;

    deps.inFlightKeys.add(flightKey);
    busyOwnersThisSweep.add(owner.id);
    try {
      const targetSession = await deps.ensureSession(owner);
      const prompt = buildDashboardRefreshPrompt(dash);
      const accepted = await Promise.resolve(
        deps.submit(targetSession.id, prompt, {
          coldCacheBypass: true,
          hiddenPrompt: true,
          onSettled: () => {
            deps.inFlightKeys.delete(flightKey);
          },
        }),
      );
      if (accepted === false) {
        deps.inFlightKeys.delete(flightKey);
      } else {
        refreshed += 1;
      }
    } catch {
      deps.inFlightKeys.delete(flightKey);
    }
  }
  return refreshed;
}

export type SavedTeachRecipeRecord = {
  readonly recipeId: string;
  readonly teammateId: string;
  readonly title: string;
  readonly stepsJson: string;
};

export type TeachRecipeStepRecord = {
  readonly action: string;
  readonly target: string;
  readonly timestampMs?: number;
};

export type ParsedRecipeSlashCommand =
  | { readonly kind: "list" }
  | { readonly kind: "run"; readonly query: string; readonly extraNotes: string };

export function parseRecipeSlashCommand(text: string): ParsedRecipeSlashCommand | null {
  const trimmed = text.trim();
  if (/^\/recipes\s*$/i.test(trimmed)) {
    return { kind: "list" };
  }
  const match = trimmed.match(/^\/recipe(?:\s+([\s\S]+))?$/i);
  if (!match) return null;
  const rest = (match[1] ?? "").trim();
  if (!rest) return { kind: "list" };
  const [firstLine = "", ...moreLines] = rest.split(/\r?\n/);
  const query = firstLine
    .trim()
    .replace(/^["']|["']$/g, "")
    .trim();
  if (!query) return { kind: "list" };
  return {
    kind: "run",
    query,
    extraNotes: moreLines.join("\n").trim(),
  };
}

export function parseTeachRecipeSteps(stepsJson: string): TeachRecipeStepRecord[] {
  try {
    const parsed = JSON.parse(stepsJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is TeachRecipeStepRecord =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as { action?: unknown }).action === "string" &&
        typeof (item as { target?: unknown }).target === "string",
    );
  } catch {
    return [];
  }
}

export type ResolvedTeachRecipeCommand =
  | {
      readonly kind: "expanded";
      readonly prompt: string;
      readonly recipe: SavedTeachRecipeRecord;
    }
  | {
      readonly kind: "list";
      readonly text: string;
    }
  | {
      readonly kind: "not-found";
      readonly query: string;
      readonly text: string;
    };

export function resolveTeachRecipeCommand(
  text: string,
  recipes: readonly SavedTeachRecipeRecord[],
  teammateName: string,
): ResolvedTeachRecipeCommand | null {
  const cmd = parseRecipeSlashCommand(text);
  if (!cmd) return null;
  if (cmd.kind === "list") {
    if (recipes.length === 0) {
      return {
        kind: "list",
        text: `No saved browser recipes for ${teammateName} yet. Record one in the Browser Teach bar.`,
      };
    }
    const lines = recipes.map((rec) => {
      const count = parseTeachRecipeSteps(rec.stepsJson).length;
      return `- ${rec.title} (${count} step${count === 1 ? "" : "s"}) — run with \`/recipe ${rec.title}\``;
    });
    return {
      kind: "list",
      text: `Saved browser recipes for ${teammateName}:\n${lines.join("\n")}`,
    };
  }
  const needle = cmd.query.toLowerCase();
  const matched =
    recipes.find(
      (r) =>
        r.title.trim().toLowerCase() === needle ||
        r.recipeId.trim().toLowerCase() === needle,
    ) ??
    recipes.find((r) => r.title.trim().toLowerCase().startsWith(needle)) ??
    recipes.find((r) => r.title.trim().toLowerCase().includes(needle));
  if (!matched) {
    const available =
      recipes.length > 0
        ? ` Available recipes: ${recipes.map((r) => r.title).join(", ")}.`
        : " No saved browser recipes exist for this teammate yet.";
    return {
      kind: "not-found",
      query: cmd.query,
      text: `No saved browser recipe matched "${cmd.query}".${available}`,
    };
  }
  const steps = parseTeachRecipeSteps(matched.stepsJson);
  const formattedSteps =
    steps.length > 0
      ? steps.map((s, idx) => `${idx + 1}. ${s.action}: ${s.target}`).join("\n")
      : "(no steps)";
  const prompt = cmd.extraNotes
    ? `Run saved browser workflow "${matched.title}":\n${formattedSteps}\n\n${cmd.extraNotes}`
    : `Run saved browser workflow "${matched.title}":\n${formattedSteps}`;
  return { kind: "expanded", prompt, recipe: matched };
}

export type SweepLeaderElection = {
  readonly runIfLeader: (fn: () => void) => void;
  readonly release: () => void;
  readonly dispose: () => void;
};

export function createSweepLeaderElection(options?: {
  readonly lockName?: string;
  readonly storageKey?: string;
  readonly ttlMs?: number;
  readonly leaderId?: string;
}): SweepLeaderElection {
  const lockName = options?.lockName ?? "vibegrid-crew-sweep-leader";
  const storageKey = options?.storageKey ?? "vibegrid:crew-sweep-leader";
  const ttlMs = options?.ttlMs ?? 20_000;
  const leaderId = options?.leaderId ?? `win-${crypto.randomUUID()}`;
  let disposed = false;
  let hasWebLock = false;
  let webLockPending = false;
  let releaseWebLock: (() => void) | null = null;
  const pendingRuns: Array<() => void> = [];

  const claimFallback = (): boolean => {
    try {
      const nowMs = Date.now();
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { id?: string; expiresAt?: number };
        if (parsed.id && parsed.id !== leaderId && (parsed.expiresAt ?? 0) > nowMs) {
          return false;
        }
      }
      localStorage.setItem(
        storageKey,
        JSON.stringify({ id: leaderId, expiresAt: nowMs + ttlMs }),
      );
      return true;
    } catch {
      return true;
    }
  };

  const releaseFallback = () => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { id?: string };
      if (parsed.id === leaderId) localStorage.removeItem(storageKey);
    } catch {
    }
  };

  const release = () => {
    const finish = releaseWebLock;
    releaseWebLock = null;
    hasWebLock = false;
    finish?.();
    releaseFallback();
  };

  const dispose = () => {
    disposed = true;
    pendingRuns.length = 0;
    release();
  };

  const runIfLeader = (fn: () => void) => {
    if (disposed) return;
    const locks =
      typeof navigator !== "undefined" &&
      "locks" in navigator &&
      typeof navigator.locks?.request === "function"
        ? navigator.locks
        : null;
    if (!locks) {
      if (claimFallback()) fn();
      return;
    }
    if (hasWebLock) {
      fn();
      return;
    }
    pendingRuns.push(fn);
    if (webLockPending) return;
    webLockPending = true;
    void locks
      .request(lockName, { ifAvailable: true }, (lock) => {
        webLockPending = false;
        const queued = pendingRuns.splice(0);
        if (!lock || disposed) return;
        hasWebLock = true;
        for (const run of queued) {
          if (!disposed) run();
        }
        return new Promise<void>((resolve) => {
          releaseWebLock = () => {
            hasWebLock = false;
            releaseWebLock = null;
            resolve();
          };
          if (disposed) releaseWebLock();
        });
      })
      .catch(() => {
        webLockPending = false;
        const queued = pendingRuns.splice(0);
        if (!disposed && claimFallback()) {
          for (const run of queued) {
            if (!disposed) run();
          }
        }
      });
  };

  return { runIfLeader, release, dispose };
}

export function useTeammateWorkspaceBridge(
  input: TeammateWorkspaceBridgeInput,
): void {
  const latest = useRef(input);
  latest.current = input;
  const teammatesState = useTeammatesState();
  const [selectedIslandRow, selectIslandRow] = useState<string>();
  useIslandActivity({
    selected: selectedIslandRow,
    sessions: input.sessions ?? input.sessionsRef.current,
    tasks: teammatesState.tasks,
    profiles: teammatesState.profiles,
    excluded: input.excludedSessions,
    visibleSession: input.chatVisible && !input.teammatesOpen ? input.activeSessionId : null,
    visibleMate: input.teammatesOpen ? input.activeTeammateId : null,
    visibleTask: input.teammatesOpen ? input.activeTaskId : null,
  });
  const outboxRef = useRef<TeammateOutboxRuntime | null>(null);
  const lastContextUsedRef = useRef<Map<string, number>>(new Map());
  const recordedDmBlocksRef = useRef<Set<string>>(new Set());
  const openWaitingSpansRef = useRef<Map<string, TraceSpan>>(new Map());
  const recordedHandoffSigRef = useRef<Map<string, string>>(new Map());
  const notificationObs = useRef<{
    statuses: Map<string, TeammateStatus>;
    busy: Map<string, boolean>;
    replyKeys: Set<string>;
  }>({
    statuses: new Map(),
    busy: new Map(),
    replyKeys: new Set(),
  });

  const bridge = useMemo<TeammateTurnBridge>(() => {
    const addSession = (session: Session) => {
      const current = latest.current.sessionsRef.current;
      if (current.some((item) => item.id === session.id)) return;
      const next = [...current, session];
      latest.current.sessionsRef.current = next;
      latest.current.setSessions(next);
    };

    const host: TeammateSessionHost = {
      load: async (id) => {
        const open = latest.current.sessionsRef.current.find((s) => s.id === id);
        if (open) return open;
        return latest.current.ensureOpenSession(id).catch(() => null);
      },
      create: (cwd) => newDefaultSession(cwd),
      add: addSession,
      home: async () => {
        const cwd = latest.current.projectCwdRef.current;
        if (cwd) return cwd;
        return homeDir();
      },
    };

    const ensureSession = (profile: TeammateProfile) =>
      ensureTeammateSession(profile, host);

    const ensureWorkerSession = async (
      task: TeammateTask,
      profile: TeammateProfile,
    ): Promise<Session> => {
      const latestTask = () =>
        getTeammatesState().tasks.find((item) => item.taskId === task.taskId) ?? task;
      if (task.workerSessionId) {
        const existing = await host.load(task.workerSessionId);
        if (existing) return existing;
      }

      const projectCwd =
        task.targetProjectCwd || latest.current.projectCwdRef.current;
      const branch = workerBranchForTask(task);
      let worktreeCwd = task.worktreeCwd;

      const baseRef =
        typeof task.progress?.baseRef === "string" && task.progress.baseRef.trim()
          ? task.progress.baseRef.trim()
          : "HEAD";

      if (!worktreeCwd && projectCwd && isTauri()) {
        try {
          const tree = await createWorktree(projectCwd, branch, baseRef, false);
          worktreeCwd = tree.path;
        } catch (firstErr) {
          try {
            const tree = await createWorktree(projectCwd, branch, baseRef, true);
            worktreeCwd = tree.path;
          } catch (secondErr) {
            const errMsg = String(secondErr instanceof Error ? secondErr.message : secondErr ?? firstErr);
            const notGitRepo = /not a git repository/i.test(errMsg);
            const decision = decideWorktreeCreationFailure({
              projectCwd,
              error: errMsg,
              allowMainCheckoutFallback: notGitRepo,
            });
            if (decision.kind === "block") {
              const current = latestTask();
              if (current.stoppedByUser || current.state !== task.state) throw new Error(decision.reason);
              await upsertTeammateTask({
                ...current,
                state: "failed",
                resultSummary: decision.reason,
                progress: {
                  ...(current.progress ?? {}),
                  attention: decision.reason,
                  worktreeError: errMsg.slice(0, 300),
                  endedAt: Date.now(),
                },
                updatedAt: Date.now(),
              }).catch(() => undefined);
              throw new Error(decision.reason);
            }
            worktreeCwd = undefined;
          }
        }
      }

      const cwd =
        worktreeCwd ||
        projectCwd ||
        latest.current.projectCwdRef.current ||
        (await homeDir());
      const chat = await host.load(profile.sessionId);
      const base = newDefaultSession(cwd);
      const selection =
        profile.taskModelSelection?.model
          ? profile.taskModelSelection
          : profile.chatModelSelection;
      const harness = (selection.harness || base.harness) as HarnessId;
      const created: Session = {
        ...base,
        id: task.workerSessionId ?? crypto.randomUUID(),
        cwd,
        harness,
        model:
          selection.model ||
          (harness === base.harness ? base.model : defaultModelId(harness)),
        ...(selection.modelSettings
          ? { modelSettings: selection.modelSettings }
          : harness !== base.harness
            ? { modelSettings: {} }
            : {}),
        runtimeMode: chat?.runtimeMode ?? "auto",
        title: task.title || profile.name,
      };
      addSession(created);

      if (
        task.workerSessionId !== created.id ||
        worktreeCwd !== task.worktreeCwd ||
        (branch !== task.branch && !task.workerSessionId)
      ) {
        await upsertTeammateTask({
          ...latestTask(),
          workerSessionId: created.id,
          branch,
          ...(worktreeCwd ? { worktreeCwd } : {}),
          updatedAt: Date.now(),
        }).catch(() => undefined);
      }

      return created;
    };

    const submitTurn: TeammateTurnBridge["submit"] = async (
      sessionId,
      text,
      attachments,
      options,
    ) => {
      const startedAt = Date.now();
      const state = getTeammatesState();
      const ownerTask = state.tasks.find((t) => t.workerSessionId === sessionId);
      const ownerProfile =
        state.profiles.find((p) => p.sessionId === sessionId || p.id===sideThreadOwner(sessionId)) ??
        (ownerTask ? state.profiles.find((p) => p.id === ownerTask.teammateId) : undefined);

      if (!ownerProfile) {
        return latest.current.onSubmit(sessionId, text, attachments, options);
      }

      const attempts=options?.crewAttemptedModels??[];
      const alreadyRetriedSubmit=attempts.length>0;
      let submittedText = text;
      if (!alreadyRetriedSubmit && parseRecipeSlashCommand(text)) {
        const recipes = await invoke<SavedTeachRecipeRecord[]>(
          "teammates_browser_teach_list",
          { teammateId: ownerProfile.id },
        ).catch(() => [] as SavedTeachRecipeRecord[]);
        const resolved = resolveTeachRecipeCommand(
          text,
          Array.isArray(recipes) ? recipes : [],
          ownerProfile.name,
        );
        if (resolved?.kind === "expanded") {
          submittedText = resolved.prompt;
        } else if (resolved) {
          const targetSess = latest.current.sessionsRef.current.find((s) => s.id === sessionId);
          if (targetSess) {
            const at = Date.now();
            const updated: Session = {
              ...targetSess,
              blocks: [
                ...targetSess.blocks,
                {
                  id: `recipe-info-${at}`,
                  role: "assistant",
                  text: resolved.text,
                  startedAt: at,
                  sentAt: at,
                },
              ],
            };
            const nextSessions = latest.current.sessionsRef.current.map((s) =>
              s.id === sessionId ? updated : s,
            );
            latest.current.sessionsRef.current = nextSessions;
            latest.current.setSessions(nextSessions);
          }
          options?.onSettled?.({ status: "completed", text: resolved.text });
          return true;
        }
      }

      const preSess = latest.current.sessionsRef.current.find((s) => s.id === sessionId);
      const preContextUsed =
        preSess?.context?.used ?? lastContextUsedRef.current.get(sessionId) ?? 0;
      const preBlockCount = preSess?.blocks.length ?? 0;
      const preLastUser = preSess
        ? [...preSess.blocks].reverse().find((b) => b.role === "user" && !b.draft)
        : undefined;
      let quickAckBlockId: string | null = null;
      if (
        !alreadyRetriedSubmit && !options?.hiddenPrompt &&
        submittedText.trim().length >= 80 &&
        loadTeammateBusyPrefs(ownerProfile.id).quickAck
      ) {
        if (preSess && !preSess.busy) {
          const ackAt = Date.now();
          quickAckBlockId = `quick-ack-${ackAt}`;
          const acked: Session = {
            ...preSess,
            blocks: [
              ...preSess.blocks,
              {
                id: quickAckBlockId,
                role: "assistant",
                text: "On it — reviewing this now…",
                startedAt: ackAt,
                sentAt: ackAt,
              },
            ],
          };
          const nextSessions = latest.current.sessionsRef.current.map((s) =>
            s.id === sessionId ? acked : s,
          );
          latest.current.sessionsRef.current = nextSessions;
          latest.current.setSessions(nextSessions);
        }
      }

      const origSettled = options?.onSettled;
      const wrappedOptions = {
        ...options,
        onSettled: (outcome: Parameters<NonNullable<typeof origSettled>>[0]) => {
          const endedAt = Date.now();
          let liveSess = latest.current.sessionsRef.current.find((s) => s.id === sessionId);
          if (quickAckBlockId && liveSess?.blocks.some((b) => b.id === quickAckBlockId)) {
            const cleaned: Session = {
              ...liveSess,
              blocks: liveSess.blocks.filter((b) => b.id !== quickAckBlockId),
            };
            const cleanedSessions = latest.current.sessionsRef.current.map((s) =>
              s.id === sessionId ? cleaned : s,
            );
            latest.current.sessionsRef.current = cleanedSessions;
            latest.current.setSessions(cleanedSessions);
            liveSess = cleaned;
          }
          const turnUser = liveSess
            ? ([...liveSess.blocks.slice(preBlockCount)]
                .reverse()
                .find((b) => b.role === "user" && !b.draft) ??
              [...liveSess.blocks]
                .reverse()
                .find(
                  (b) =>
                    b.role === "user" &&
                    !b.draft &&
                    (b.startedAt ?? b.sentAt ?? 0) >= startedAt - 1_000,
                ) ??
              (() => {
                const lastUser = [...liveSess.blocks]
                  .reverse()
                  .find((b) => b.role === "user" && !b.draft);
                if (
                  lastUser?.turnMetrics &&
                  lastUser.turnMetrics !== preLastUser?.turnMetrics
                ) {
                  return lastUser;
                }
                return undefined;
              })())
            : undefined;
          const turnAssistant = liveSess
            ? [...liveSess.blocks]
                .reverse()
                .find(
                  (b) =>
                    b.role === "assistant" &&
                    !b.tool &&
                    !b.internal &&
                    !b.id.startsWith("quick-ack-") &&
                    (b.startedAt ?? b.sentAt ?? 0) >= startedAt,
                )
            : undefined;
          const contextCacheReadTokens =
            liveSess?.context?.cache?.cacheReadTokens ??
            (liveSess?.context as { cachedTokens?: number } | undefined)?.cachedTokens;
          const resolvedMetrics = resolveTurnTraceMetrics({
            turnMetrics: turnUser?.turnMetrics ?? turnAssistant?.turnMetrics,
            model: liveSess?.model,
            contextUsed: liveSess?.context?.used,
            preContextUsed,
            contextCacheReadTokens,
            promptText: submittedText,
            assistantText: turnAssistant?.text,
          });
          if (typeof liveSess?.context?.used === "number") {
            lastContextUsedRef.current.set(sessionId, liveSess.context.used);
          }
          const spanId = `sp-${sessionId}-${startedAt}`;
          const rootId = ownerTask?.taskId ?? sessionId;
          void recordTraceSpan({
            spanId,
            rootId,
            parentSpanId: ownerTask ? `root-${ownerTask.taskId}` : null,
            teammateId: ownerProfile.id,
            kind: "model",
            label: submittedText.trim().slice(0, 120),
            startedAt,
            endedAt,
            inputTokens: resolvedMetrics.inputTokens,
            outputTokens: resolvedMetrics.outputTokens,
            cachedTokens: resolvedMetrics.cachedTokens,
            costUsd: resolvedMetrics.costUsd,
            failed: Boolean(outcome.error),
            estimated: resolvedMetrics.estimated,
          });
          if (turnAssistant?.text && isTauri()) {
            const dashboards = extractCrewDashboardsFromText(
              turnAssistant.text,
              `${ownerProfile.name} Dashboard`,
            );
            const cleanSourcePrompt = submittedText.trim().slice(0, 2_000) || null;
            for (let idx = 0; idx < dashboards.length; idx += 1) {
              const parsed = dashboards[idx]!;
              const dashboardKey = buildCrewDashboardKey(ownerProfile.id, parsed.title);
              void invoke("teammates_dashboards_save", {
                dashboard: {
                  dashboardId: `dash-${ownerProfile.id}-${turnAssistant.id}-${idx}`,
                  dashboardKey,
                  title: parsed.title,
                  html: parsed.html,
                  ownerTeammateId: ownerProfile.id,
                  sourcePrompt: cleanSourcePrompt,
                  updatedAt: endedAt,
                },
              })
                .then(() => {
                  if (typeof window !== "undefined") {
                    window.dispatchEvent(new CustomEvent(CREW_DASHBOARDS_CHANGED_EVENT));
                  }
                })
                .catch(() => {});
            }
          }
          if (liveSess) {
            const turnTools = liveSess.blocks.filter(
              (b) => b.tool && (b.startedAt ?? b.sentAt ?? 0) >= startedAt,
            );
            for (const tb of turnTools) {
              const tStart = tb.startedAt ?? tb.sentAt;
              if (tStart == null) continue;
              const tEnd =
                typeof tb.durationMs === "number" && Number.isFinite(tb.durationMs)
                  ? tStart + Math.round(tb.durationMs)
                  : endedAt;
              void recordTraceSpan({
                spanId: `sp-tool-${tb.id}`,
                rootId,
                parentSpanId: spanId,
                teammateId: ownerProfile.id,
                kind: "tool",
                label: (tb.tool?.title || tb.tool?.kind || tb.text || "Tool call").slice(0, 120),
                startedAt: tStart,
                endedAt: tEnd,
                inputTokens: 0,
                outputTokens: 0,
                cachedTokens: 0,
                costUsd: 0,
                failed: tb.tool?.status === "error",
                estimated: false,
              });
            }
          }
          if (outcome.error) {
            const failed=new Set(attempts);
            if(liveSess)failed.add(backupModelKey({harness:liveSess.harness,model:options?.watchModel||liveSess.model}));
            const fallback = selectFallbackModel(
              loadBackupModels(ownerProfile.id),
              failed,
              outcome.error,
            );
            if (fallback && liveSess && attempts.length<4 && outcome.status!=="cancelled" && !liveSess.blocks.slice(preBlockCount).some(b=>b.tool)) {
              const noticeAt = Date.now();
              const reason = /429|rate.?limit/i.test(outcome.error)
                ? "rate-limited"
                : "unavailable";
              const updatedSession: Session = {
                ...liveSess,
                harness: fallback.harness as HarnessId,
                model: fallback.model,
                modelSettings:
                  fallback.harness !== liveSess.harness ? {} : liveSess.modelSettings,
                blocks: [
                  ...liveSess.blocks,
                  {
                    id: `failover-${noticeAt}`,
                    role: "assistant",
                    text: `Primary model ${reason} — switched to backup model ${fallback.harness}:${fallback.model}.`,
                    startedAt: noticeAt,
                    sentAt: noticeAt,
                  },
                ],
              };
              const nextSessions = latest.current.sessionsRef.current.map((s) =>
                s.id === sessionId ? updatedSession : s,
              );
              latest.current.sessionsRef.current = nextSessions;
              latest.current.setSessions(nextSessions);
              const {watchModel: _override,...retryOptions}=options??{};
              let settled=false;
              const finish:NonNullable<typeof origSettled>=result=>{if(!settled){settled=true;origSettled?.(result);}};
              void Promise.resolve(submitTurn(sessionId, submittedText, attachments, {
                ...retryOptions,
                onSettled:finish,
                crewAttemptedModels:[...failed],
              })).then(ok=>{if(ok===false)finish(outcome);},()=>finish(outcome));
              return;
            }
          }
          if (isTauri() && !ownerTask && liveSess) {
            const turnKey = `${sessionId}:${turnAssistant?.id ?? turnUser?.id ?? startedAt}`;
            if (!recordedDmBlocksRef.current.has(turnKey)) {
              recordedDmBlocksRef.current.add(turnKey);
              if (turnAssistant) {
                recordedDmBlocksRef.current.add(`${sessionId}:${turnAssistant.id}`);
              }
              if(turnAssistant && !outcome.error && !options?.hiddenPrompt && sessionId===ownerProfile.sessionId){
                const prefs=loadProactivitySettings();
                for(const item of extractFollowUpsFromText(turnAssistant.text,ownerProfile.id,"message:"+turnAssistant.id).filter(i=>prefs.enabledTopics.includes(i.topic)).slice(0,3)){
                  void upsertFollowUp(item).catch(()=>{});
                }
              }
              void recordTeammateUsage({
                entryId: `dm-${sessionId}-${turnAssistant?.id ?? turnUser?.id ?? startedAt}`,
                teammateId: ownerProfile.id,
                sessionId,
                harness: liveSess.harness,
                model: liveSess.model,
                inputTokens: resolvedMetrics.inputTokens,
                outputTokens: resolvedMetrics.outputTokens,
                cacheReadTokens: resolvedMetrics.cachedTokens,
                costUsd: resolvedMetrics.costUsd,
                durationMs: Math.max(0, endedAt - startedAt),
                outcome: outcome.error ? "failed" : "completed",
              });
            }
          }
          origSettled?.(outcome);
        },
      };
      const accepted = await latest.current.onSubmit(sessionId, submittedText, attachments, wrappedOptions);
      if (accepted === false && quickAckBlockId) {
        const next = latest.current.sessionsRef.current.map((s) =>
          s.id === sessionId
            ? { ...s, blocks: s.blocks.filter((b) => b.id !== quickAckBlockId) }
            : s,
        );
        latest.current.sessionsRef.current = next;
        latest.current.setSessions(next);
      }
      return accepted;
    };

    return {
      submit: submitTurn,
      stop: (sessionId) => latest.current.onStop(sessionId),
      approve: (sessionId, requestId, decision) => {
        const key = `approval:${sessionId}:${requestId}`;
        const open = openWaitingSpansRef.current.get(key);
        if (open) {
          openWaitingSpansRef.current.delete(key);
          void recordTraceSpan({
            ...open,
            endedAt: Date.now(),
            failed: decision === "deny",
          });
        }
        latest.current.onApproval(sessionId, requestId, decision);
      },
      answerQuestion: (sessionId, requestId, reply) => {
        const key = `question:${sessionId}:${requestId}`;
        const open = openWaitingSpansRef.current.get(key);
        if (open) {
          openWaitingSpansRef.current.delete(key);
          void recordTraceSpan({
            ...open,
            endedAt: Date.now(),
            failed: reply.kind === "skipped",
          });
        }
        latest.current.onQuestionReply(sessionId, requestId, reply);
      },
      ensureSession,
      ensureWorkerSession,
    };
  }, []);

  useEffect(() => registerTeammateTurnBridge(bridge), [bridge]);

  useEffect(() => {
    if (!isTauri()) return;
    const isDetachedCrew =
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("detached") === "crew";
    if (isDetachedCrew) {
      void initTeammates().catch(() => undefined);
      return;
    }
    let disposed = false;
    let unlistenSweep: (() => void) | undefined;
    const leader = createSweepLeaderElection({
      lockName: "vibegrid-crew-sweep-leader",
      storageKey: "vibegrid:crew-sweep-leader",
      ttlMs: 20_000,
    });
    const outbox = createTeammateOutboxRuntime({
      getBridge: () => bridge,
      getState: () => getTeammatesState(),
      runIfLeader: leader.runIfLeader,
      checkBudget: checkTeammateBudget,
    });
    outboxRef.current = outbox;

    const findSession = (sessionId: string): Session | undefined =>
      latest.current.sessionsRef.current.find((s) => s.id === sessionId) ??
      latest.current.sessions?.find((s) => s.id === sessionId);

    const runner = createCrewSweepRunner({
      getState: () => getTeammatesState(),
      getSession: findSession,
      ensureSession: (profile) => bridge.ensureSession(profile),
      ensureWorkerSession: (task, profile) =>
        bridge.ensureWorkerSession(task, profile),
      loadSession: async (sessionId) => {
        const loaded = await latest.current.ensureOpenSession(sessionId).catch(() => null);
        if (loaded) {
          const current = latest.current.sessionsRef.current;
          if (!current.some((s) => s.id === loaded.id)) {
            const next = [...current, loaded];
            latest.current.sessionsRef.current = next;
            latest.current.setSessions(next);
          }
        }
        return loaded;
      },
      submit: (sessionId, prompt, options) =>
        bridge.submit(sessionId, prompt, undefined, options),
      checkBudget: checkTeammateBudget,
      refuseSession: async (session) => {
        const gate = await gateTeammateTurn(session);
        return gate.overBudget ? undefined : gate.refused;
      },
      recordUsage: (entry) => recordTeammateUsage(entry),
      appendAssistantMessage: async (sessionId, text, blockId) => {
        let session = findSession(sessionId);
        if (!session) {
          session =
            (await latest.current.ensureOpenSession(sessionId).catch(() => null)) ??
            undefined;
        }
        if (!session || session.blocks.some((b) => b.id === blockId)) return;
        const at = Date.now();
        const updated: Session = {
          ...session,
          blocks: [
            ...session.blocks,
            { id: blockId, role: "assistant", text, startedAt: at, sentAt: at },
          ],
        };
        const existsInRef = latest.current.sessionsRef.current.some((s) => s.id === sessionId);
        const next = existsInRef
          ? latest.current.sessionsRef.current.map((s) => (s.id === sessionId ? updated : s))
          : [...latest.current.sessionsRef.current, updated];
        latest.current.sessionsRef.current = next;
        latest.current.setSessions(next);
        await upsertSession(updated).catch(() => undefined);
      },
    });

    let lastAutoCleanAt = 0;
    let lastDashboardSweepAt = 0;
    let didAutoPruneLibrary = false;
    const dashboardRefreshInFlight = new Set<string>();
    const onManualDashboardRefresh = (ev: Event) => {
      const dash = (ev as CustomEvent<CrewDashboardItem>).detail;
      if (!dash || disposed) return;
      const snapshot = getTeammatesState();
      const liveSessions = latest.current.sessions ?? latest.current.sessionsRef.current;
      void runDashboardRefreshSweep({
        dashboards: [{ ...dash, refreshIntervalMin: 1, updatedAt: 0 }],
        profiles: snapshot.profiles,
        sessions: liveSessions,
        nowMs: Date.now(),
        inFlightKeys: dashboardRefreshInFlight,
        checkBudget: checkTeammateBudget,
        ensureSession: (profile) => bridge.ensureSession(profile),
        submit: (sessionId, prompt, options) =>
          bridge.submit(sessionId, prompt, undefined, options),
      }).catch(() => undefined);
    };
    const runKickBody = () => {
      if (disposed) return;
      if (!didAutoPruneLibrary) {
        didAutoPruneLibrary = true;
        void maintainManagedProviders().catch(()=>{});
        let retentionDays = 30;
        try {
          const saved = Number(localStorage.getItem("vibegrid:crew-library-retention-days"));
          if (saved === 7 || saved === 30 || saved === 90) retentionDays = saved;
        } catch {
        }
        void invoke("teammates_library_prune_old", { retentionDays }).catch(() => {});
      }
      void runner.tick();
      const snapshot = getTeammatesState();
      void sweepPlaybookRuns({
        tasks: snapshot.tasks,
        profiles: snapshot.profiles,
      }).catch(() => undefined);
      const nowMs = Date.now();
      if (nowMs - lastDashboardSweepAt >= 30_000) {
        lastDashboardSweepAt = nowMs;
        void invoke<CrewDashboardItem[]>("teammates_dashboards_list")
          .then((rows) => {
            if (disposed || !Array.isArray(rows) || rows.length === 0) return;
            const liveSessions =
              latest.current.sessions ?? latest.current.sessionsRef.current;
            return runDashboardRefreshSweep({
              dashboards: rows,
              profiles: getTeammatesState().profiles,
              sessions: liveSessions,
              nowMs: Date.now(),
              inFlightKeys: dashboardRefreshInFlight,
              checkBudget: checkTeammateBudget,
              ensureSession: (profile) => bridge.ensureSession(profile),
              submit: (sessionId, prompt, options) =>
                bridge.submit(sessionId, prompt, undefined, options),
            });
          })
          .catch(() => undefined);
      }
      if(loadNotificationsEnabled())void checkFollowUps(nowMs,(item,primary)=>{
        const profile=snapshot.profiles.find(p=>p.id===primary)??snapshot.profiles.find(p=>p.kind==="main");
        if(!profile||profile.status==="paused")return;
        void announceTeammateNotification({profile,title:profile.name+" · Follow-up",body:item.title,category:"agentFinished",windowFocused:isWindowFocused(),target:{teammateId:profile.id},token:"teammate-open:"+profile.id});
      }).catch(()=>{});
      if (nowMs - lastAutoCleanAt >= 10 * 60_000) {
        lastAutoCleanAt = nowMs;
        const stale = selectAutoCleanableTasks(snapshot.tasks, nowMs).slice(0, 2);
        for (const task of stale) {
          void cleanTaskWorktree(task, false).catch(() => undefined);
        }
      }
    };
    const kick = () => {
      if (disposed) return;
      leader.runIfLeader(runKickBody);
    };

    const initialTimer = setTimeout(kick, 1_500);
    const interval = setInterval(kick, CREW_WORKER_SWEEP_INTERVAL_MS);
    if (typeof window !== "undefined") {
      window.addEventListener(TEAMMATE_SWEEP_NOW_EVENT, kick);
      window.addEventListener(CREW_DASHBOARD_REFRESH_EVENT, onManualDashboardRefresh);
      window.addEventListener("beforeunload", leader.release);
    }
    void listen("teammates:sweep", () => kick())
      .then((unlisten) => {
        if (disposed) unlisten();
        else unlistenSweep = unlisten;
      })
      .catch(() => undefined);

    void initTeammates()
      .catch(() => undefined)
      .then(() => {
        if (disposed) return;
        leader.runIfLeader(() => {
          void outbox.pump();
          runKickBody();
        });
      });

    return () => {
      disposed = true;
      leader.dispose();
      clearTimeout(initialTimer);
      clearInterval(interval);
      if (typeof window !== "undefined") {
        window.removeEventListener(TEAMMATE_SWEEP_NOW_EVENT, kick);
        window.removeEventListener(CREW_DASHBOARD_REFRESH_EVENT, onManualDashboardRefresh);
        window.removeEventListener("beforeunload", leader.release);
      }
      unlistenSweep?.();
      outbox.stop();
      if (outboxRef.current === outbox) outboxRef.current = null;
    };
  }, [bridge]);

  const dmTurnStartRef = useRef<
    Map<string, { readonly startedAt: number; readonly preContextUsed: number }>
  >(new Map());

  useEffect(() => {
    if (!isTauri()) return;
    const live = input.sessions ?? input.sessionsRef.current;
    const sessionById = new Map(live.map((s) => [s.id, s]));
    const now = Date.now();
    for (const profile of teammatesState.profiles) {
      const session = sessionById.get(profile.sessionId);
      if (!session) continue;
      const busy =
        !!session.busy ||
        session.blocks.some((b) => b.tool?.status === "running");
      const started = dmTurnStartRef.current.get(session.id);
      if (busy) {
        if (started === undefined) {
          const preUsed =
            session.context?.used ?? lastContextUsedRef.current.get(session.id) ?? 0;
          dmTurnStartRef.current.set(session.id, {
            startedAt: now,
            preContextUsed: preUsed,
          });
        }
        continue;
      }
      if (started === undefined) {
        if (typeof session.context?.used === "number") {
          lastContextUsedRef.current.set(session.id, session.context.used);
        }
        continue;
      }
      dmTurnStartRef.current.delete(session.id);
      const lastAssistant = [...session.blocks]
        .reverse()
        .find((b) => b.role === "assistant" && !b.tool && !b.internal && b.text.trim().length > 0);
      if (typeof session.context?.used === "number") {
        lastContextUsedRef.current.set(session.id, session.context.used);
      }
      if (!lastAssistant) continue;
      const dedupeKey = `${session.id}:${lastAssistant.id}`;
      if (recordedDmBlocksRef.current.has(dedupeKey)) continue;
      recordedDmBlocksRef.current.add(dedupeKey);
      const lastUser = [...session.blocks]
        .reverse()
        .find((b) => b.role === "user" && !b.internal && !b.draft);
      const resolved = resolveTurnTraceMetrics({
        turnMetrics: lastUser?.turnMetrics ?? lastAssistant.turnMetrics,
        model: session.model,
        contextUsed: session.context?.used,
        preContextUsed: started.preContextUsed,
        contextCacheReadTokens: session.context?.cache?.cacheReadTokens,
        promptText: lastUser?.text,
        assistantText: lastAssistant.text,
      });
      void recordTeammateUsage({
        entryId: `dm-${session.id}-${lastAssistant.id}`,
        teammateId: profile.id,
        sessionId: session.id,
        harness: session.harness,
        model: session.model,
        inputTokens: resolved.inputTokens,
        outputTokens: resolved.outputTokens,
        cacheReadTokens: resolved.cachedTokens,
        costUsd: resolved.costUsd,
        durationMs: Math.max(0, now - started.startedAt),
        outcome: session.turnState === "failed" ? "failed" : "completed",
      });
    }
  }, [input.sessions, teammatesState.profiles]);

  useEffect(() => {
    if (!isTauri()) return;
    const live = input.sessions ?? input.sessionsRef.current;
    const now = Date.now();
    const profileBySession = new Map(teammatesState.profiles.map((p) => [p.sessionId, p]));
    const taskByWorkerSession = new Map<string, TeammateTask>();
    for (const t of teammatesState.tasks) {
      if (t.workerSessionId) taskByWorkerSession.set(t.workerSessionId, t);
    }
    const profileNameById = new Map(teammatesState.profiles.map((p) => [p.id, p.name]));

    const activeWaitKeys = new Set<string>();
    const openMap = openWaitingSpansRef.current;

    for (const session of live) {
      const workerTask = taskByWorkerSession.get(session.id);
      const owner =
        profileBySession.get(session.id) ??
        (workerTask
          ? teammatesState.profiles.find((p) => p.id === workerTask.teammateId)
          : undefined);
      if (!owner) continue;
      const rootId = workerTask?.taskId ?? session.id;
      const parentSpanId = workerTask ? `root-${workerTask.taskId}` : null;

      for (const block of session.blocks) {
        if (!block.approval) continue;
        const key = `approval:${session.id}:${block.approval.requestId}`;
        if (!block.approval.decided) {
          activeWaitKeys.add(key);
          if (!openMap.has(key)) {
            const startedAt = block.startedAt ?? block.sentAt ?? now;
            const span: TraceSpan = {
              spanId: `sp-wait-approval-${session.id}-${block.approval.requestId}`,
              rootId,
              parentSpanId,
              teammateId: owner.id,
              kind: "waiting",
              label: `Approval: ${(block.text || `#${block.approval.requestId}`).trim().slice(0, 100)}`,
              startedAt,
              endedAt: null,
              inputTokens: 0,
              outputTokens: 0,
              cachedTokens: 0,
              costUsd: 0,
              failed: false,
              estimated: false,
            };
            openMap.set(key, span);
            void recordTraceSpan(span);
          }
        } else {
          const open = openMap.get(key);
          if (open) {
            openMap.delete(key);
            void recordTraceSpan({
              ...open,
              endedAt: now,
              failed:
                block.approval.decided === "deny" ||
                block.approval.decided === "cancelled",
            });
          }
        }
      }

      if (session.pendingQuestion) {
        const q = session.pendingQuestion;
        const key = `question:${session.id}:${q.requestId}`;
        activeWaitKeys.add(key);
        if (!openMap.has(key)) {
          const title =
            q.title ||
            q.questions[0]?.header ||
            q.questions[0]?.prompt ||
            `#${q.requestId}`;
          const span: TraceSpan = {
            spanId: `sp-wait-question-${session.id}-${q.requestId}`,
            rootId,
            parentSpanId,
            teammateId: owner.id,
            kind: "waiting",
            label: `Question: ${title.slice(0, 100)}`,
            startedAt: now,
            endedAt: null,
            inputTokens: 0,
            outputTokens: 0,
            cachedTokens: 0,
            costUsd: 0,
            failed: false,
            estimated: false,
          };
          openMap.set(key, span);
          void recordTraceSpan(span);
        }
      }
    }

    for (const card of teammatesState.cards) {
      if (card.kind === "created") continue;
      const key = `choice:${card.cardId}`;
      const ownerId =
        card.teammateId ?? profileBySession.get(card.sessionId)?.id ?? "";
      if (!ownerId) continue;
      const linkedTask = taskByWorkerSession.get(card.sessionId);
      const rootId = linkedTask?.taskId ?? card.sessionId;
      const parentSpanId = linkedTask ? `root-${linkedTask.taskId}` : null;
      if (!card.resolvedAt) {
        activeWaitKeys.add(key);
        if (!openMap.has(key)) {
          const span: TraceSpan = {
            spanId: `sp-wait-choice-${card.cardId}`,
            rootId,
            parentSpanId,
            teammateId: ownerId,
            kind: "waiting",
            label: `Choice: ${(card.label || card.kind).slice(0, 100)}`,
            startedAt: card.createdAt,
            endedAt: null,
            inputTokens: 0,
            outputTokens: 0,
            cachedTokens: 0,
            costUsd: 0,
            failed: false,
            estimated: false,
          };
          openMap.set(key, span);
          void recordTraceSpan(span);
        }
      } else {
        const open = openMap.get(key);
        if (open) {
          openMap.delete(key);
          void recordTraceSpan({
            ...open,
            endedAt: card.resolvedAt,
            failed: card.optionId === "dismiss" || card.optionId === "not-now",
          });
        }
      }
    }

    for (const [key, span] of [...openMap.entries()]) {
      if (activeWaitKeys.has(key)) continue;
      openMap.delete(key);
      void recordTraceSpan({
        ...span,
        endedAt: now,
      });
    }

    const terminalStates = new Set(["completed", "failed", "cancelled"]);
    for (const del of teammatesState.delegations) {
      const isTerminal = terminalStates.has(del.state) || del.settledAt !== undefined;
      const endedAt = isTerminal ? (del.settledAt ?? del.updatedAt) : null;
      const rootId = del.taskIds[0] ?? del.rootId;
      const sig = `${rootId}:${del.state}:${endedAt ?? "open"}`;
      if (recordedHandoffSigRef.current.get(del.delegationId) === sig) continue;
      recordedHandoffSigRef.current.set(del.delegationId, sig);
      const parentDel =
        del.depth > 0
          ? teammatesState.delegations.find(
              (c) =>
                c.rootId === del.rootId &&
                c.depth === del.depth - 1 &&
                c.toTeammateId === del.fromTeammateId,
            )
          : undefined;
      const fromName = profileNameById.get(del.fromTeammateId) ?? del.fromTeammateId;
      const toName = profileNameById.get(del.toTeammateId) ?? del.toTeammateId;
      void recordTraceSpan({
        spanId: `sp-handoff-${del.delegationId}`,
        rootId,
        parentSpanId: parentDel
          ? `sp-handoff-${parentDel.delegationId}`
          : del.taskIds[0]
            ? `root-${del.taskIds[0]}`
            : null,
        teammateId: del.toTeammateId,
        kind: "handoff",
        label: `Handoff ${fromName} → ${toName}: ${del.brief}`.slice(0, 140),
        startedAt: del.createdAt,
        endedAt,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        failed: del.state === "failed" || del.state === "cancelled",
        estimated: false,
      });
    }
  }, [
    input.sessions,
    teammatesState.profiles,
    teammatesState.tasks,
    teammatesState.delegations,
    teammatesState.cards,
  ]);

  useEffect(() => {
    if (!isTauri()) return;
    const lastReported = new Map<string, string>();
    const reportAll = () => {
      const state = getTeammatesState();
      const wanted = new Set<string>();
      for (const profile of state.profiles) wanted.add(profile.sessionId);
      for (const task of state.tasks) {
        if (task.workerSessionId) wanted.add(task.workerSessionId);
      }
      const live = latest.current.sessions ?? latest.current.sessionsRef.current;
      for (const session of live) {
        if (!wanted.has(session.id)) continue;
        const busy =
          !!session.busy ||
          session.blocks.some((b) => b.tool?.status === "running");
        const lastActivityMs = lastHumanActivityMs(session);
        const signature = `${busy}:${lastActivityMs}`;
        if (lastReported.get(session.id) === signature) continue;
        lastReported.set(session.id, signature);
        void invoke("teammates_report_session_activity", {
          sessionId: session.id,
          busy,
          lastActivityMs,
        }).catch(() => undefined);
      }
    };
    const delay = setTimeout(reportAll, 400);
    const interval = setInterval(reportAll, 10_000);
    return () => {
      clearTimeout(delay);
      clearInterval(interval);
    };
  }, [input.sessions]);

  useEffect(() => {
    if (!isTauri()) return;
    const busyUpserts = new Set<string>();
    const live = input.sessions ?? latest.current.sessionsRef.current;
    for (const task of teammatesState.tasks) {
      if (!task.workerSessionId) continue;
      if (task.state === "cancelled" || task.stoppedByUser) continue;
      if (busyUpserts.has(task.taskId)) continue;
      const workerSession = live.find((s) => s.id === task.workerSessionId);
      const patch = deriveWorkerTaskPatch(task, workerSession);
      if (!patch) continue;
      busyUpserts.add(task.taskId);
      const nextState = patch.task.state;
      const stateChanged = nextState !== task.state;
      void upsertTeammateTask(patch.task)
        .then(() => {
          if (!stateChanged) return;
          if (nextState === "completed") {
            void notifyCrewBridgeEvent({
              eventKind: "task_completed",
              teammateId: task.teammateId,
              title: patch.task.title,
              body: patch.task.resultSummary?.trim() || "Task completed.",
            });
          } else if (nextState === "failed") {
            void notifyCrewBridgeEvent({
              eventKind: "task_failed",
              teammateId: task.teammateId,
              title: patch.task.title,
              body:
                patch.task.resultSummary?.trim() ||
                patch.task.progress?.attention?.trim() ||
                "Task failed.",
            });
          }
        })
        .catch(() => undefined)
        .finally(() => {
          busyUpserts.delete(task.taskId);
        });
    }
  }, [input.sessions, teammatesState.tasks]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<TeammateOpenDetail>).detail;
      if (!detail?.teammateId) return;
      latest.current.openTeammatesView(detail.teammateId, detail.taskId ?? null);
    };
    const onClose = () => latest.current.closeTeammatesView();
    const onStopAll = () => {
      const state = getTeammatesState();
      const stop = latest.current.onStop;
      const seen = new Set<string>();
      for (const profile of state.profiles) {
        if (profile.sessionId && !seen.has(profile.sessionId)) {
          seen.add(profile.sessionId);
          stop(profile.sessionId);
        }
      }
      for (const task of state.tasks) {
        if (
          task.workerSessionId &&
          ["queued", "starting", "working", "waiting"].includes(task.state) &&
          !seen.has(task.workerSessionId)
        ) {
          seen.add(task.workerSessionId);
          stop(task.workerSessionId);
        }
      }
    };
    window.addEventListener(TEAMMATE_OPEN_EVENT, onOpen);
    window.addEventListener(TEAMMATE_CLOSE_EVENT, onClose);
    window.addEventListener(TEAMMATE_STOP_ALL_EVENT, onStopAll);
    return () => {
      window.removeEventListener(TEAMMATE_OPEN_EVENT, onOpen);
      window.removeEventListener(TEAMMATE_CLOSE_EVENT, onClose);
      window.removeEventListener(TEAMMATE_STOP_ALL_EVENT, onStopAll);
    };
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    const toggleCrew = () => {
      const target = computeCrewMenuTarget(
        getTeammatesState().profiles,
        latest.current.activeTeammateId ?? null,
        loadOpenTeammateId(),
      );
      const decision = decideCrewMenuToggle({
        teammatesOpen: Boolean(latest.current.teammatesOpen),
        activeTeammateId: latest.current.activeTeammateId ?? null,
        targetTeammateId: target.targetTeammateId,
      });
      if (decision.action === "close") {
        latest.current.closeTeammatesView();
      } else {
        latest.current.openTeammatesView(decision.teammateId, null);
      }
    };
    const newTeammate = () => openNewTeammateDialog();
    const stopAll = () => requestStopAllTeammatesConfirm();
    window.addEventListener(CREW_MENU_OPEN_EVENT, toggleCrew);
    window.addEventListener(CREW_MENU_NEW_EVENT, newTeammate);
    window.addEventListener(CREW_MENU_STOP_ALL_EVENT, stopAll);
    let unlistenOpen: (() => void) | undefined;
    let unlistenNew: (() => void) | undefined;
    let unlistenStop: (() => void) | undefined;
    void listen(CREW_MENU_OPEN_EVENT, () => toggleCrew())
      .then((stop) => {
        unlistenOpen = stop;
      })
      .catch(() => undefined);
    void listen(CREW_MENU_NEW_EVENT, () => openNewTeammateDialog())
      .then((stop) => {
        unlistenNew = stop;
      })
      .catch(() => undefined);
    void listen(CREW_MENU_STOP_ALL_EVENT, () => {
      requestStopAllTeammatesConfirm();
    })
      .then((stop) => {
        unlistenStop = stop;
      })
      .catch(() => undefined);
    const onKeyDown = (event: KeyboardEvent) => {
      if(event.defaultPrevented || event.isComposing || event.repeat)return;
      if(!latest.current.teammatesOpen && !document.querySelector('[aria-modal="true"]')){
        const action=matchCrewShortcut(event);
        const view=action==="crew.openHq"?"__hq__":action==="crew.openWarRoom"?"__warroom__":action==="crew.openPlaybooks"?crewPlaybooksView:null;
        if(view){event.preventDefault();latest.current.openTeammatesView(view,null);return;}
        if(action){
          const mates=getTeammatesState().profiles;
          const index=mates.findIndex(p=>p.id===loadOpenTeammateId());
          const mate=action==="crew.nextAttention"?findNextAttentionTeammate(crewRailEntries(getTeammatesState(),latest.current.sessionsRef.current))?.profile:action==="crew.toggleInfo"?mates[index]??mates[0]:mates[((index<0 && action==="crew.prevTeammate"?0:index)+(action==="crew.prevTeammate"?-1:1)+mates.length)%mates.length];
          if(mate){
            event.preventDefault();
            if(action==="crew.toggleInfo")sessionStorage.setItem("crew:showInfo",mate.id);
            latest.current.openTeammatesView(mate.id,null);
            return;
          }
        }
      }
      const defaultToggle = IS_MAC ? isCrewToggleShortcut(event) :
        event.ctrlKey && event.altKey && !event.metaKey && !event.shiftKey && event.code === "KeyB";
      if (!keybindingPressed("Crew: Open", event, defaultToggle)) return;
      event.preventDefault();
      toggleCrew();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(CREW_MENU_OPEN_EVENT, toggleCrew);
      window.removeEventListener(CREW_MENU_NEW_EVENT, newTeammate);
      window.removeEventListener(CREW_MENU_STOP_ALL_EVENT, stopAll);
      unlistenOpen?.();
      unlistenNew?.();
      unlistenStop?.();
    };
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    const target = computeCrewMenuTarget(
      teammatesState.profiles,
      input.activeTeammateId ?? null,
      loadOpenTeammateId(),
    );
    void invoke("crew_menu_set_labels", {
      openLabel: target.openLabel,
      newLabel: target.newLabel,
    }).catch(() => undefined);
  }, [teammatesState.profiles, input.activeTeammateId]);

  useEffect(() => {
    const liveSessions = (input.sessions ?? input.sessionsRef.current) as Session[];
    syncDockBadge(liveSessions, teammatesState);
    const obs = notificationObs.current;
    const plan = planTeammateNotifications({
      profiles: teammatesState.profiles,
      delegations: teammatesState.delegations,
      tasks: teammatesState.tasks,
      sessions: liveSessions,
      enabled: loadNotificationsEnabled(),
      windowFocused: isWindowFocused(),
      openTeammateId: input.teammatesOpen ? (input.activeTeammateId ?? null) : null,
      activeSessionId: input.activeSessionId ?? null,
      previousStatuses: obs.statuses,
      previousBusy: obs.busy,
      notifiedReplyKeys: obs.replyKeys,
    });
    obs.statuses = plan.nextStatuses;
    obs.busy = plan.nextBusy;
    obs.replyKeys = plan.notifiedReplyKeys;
    if (isTauri()) {
      for (const item of plan.notifications) {
        void announceTeammateNotification(item);
        if (item.category === "agentInput") {
          void notifyCrewBridgeEvent({
            eventKind: "needs_approval",
            teammateId: item.profile.id,
            title: item.title,
            body: item.body,
          });
        }
      }
    }
  }, [
    input.sessions,
    teammatesState,
    input.teammatesOpen,
    input.activeTeammateId,
    input.activeSessionId,
  ]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.get("detached") === "crew") {
        const kind = params.get("kind");
        const id = params.get("id");
        if (id) {
          latest.current.openTeammatesView(
            kind === "channel" ? `channel:${id}` : id,
            null,
          );
        }
      }
    }
    if (!isTauri()) return;
    let disposed = false;
    const unsubs: Array<() => void> = [];

    void invoke("crew_get_reliability_state").catch(() => {});
    void invoke("crew_local_api_status").catch(() => {});
    try {
      if (localStorage.getItem("vibegrid:crew-dock-enabled") === "1") {
        const edge = localStorage.getItem("vibegrid:crew-dock-edge") === "left" ? "left" : "right";
        void invoke("agent_dock_set_config", {
          config: { enabled: true, edge, autoHide: localStorage.getItem("crew:dockAutoHide")!=="0" },
        }).catch(() => {});
      }
    } catch {
    }

    void listen("crew_tray_open_hq", () => {
      if (disposed) return;
      latest.current.openTeammatesView("__hq__", null);
    })
      .then((fn) => {
        if (disposed) fn();
        else unsubs.push(fn);
      })
      .catch(() => {});

    void listen<{ url?: string }>("crew_deep_link", (ev) => {
      if (disposed || !ev.payload?.url) return;
      openCrewDeepLink(ev.payload.url);
    })
      .then((fn) => {
        if (disposed) fn();
        else unsubs.push(fn);
      })
      .catch(() => {});

    void listen<string>("island-selection", (ev) => {
      if (!disposed) selectIslandRow(ev.payload || undefined);
    }).then((fn) => disposed ? fn() : unsubs.push(fn)).catch(() => {});

    void listen<IslandAction>("crew_dynamic_island_action", (ev) => {
      if (disposed || !ev.payload?.row) return;
      const action = ev.payload;
      if (action.kind === "send" || action.kind === "stop") {
        void controlChat(action, latest.current.sessionsRef.current, bridge)
          .catch(() => false)
          .then(ok => emitTo("crew-dynamic-island", "island-result", {token: action.token, ok}))
          .catch(() => {});
        return;
      }
      routeIslandAction(action, latest.current.sessionsRef.current, latest.current);
    })
      .then((fn) => {
        if (disposed) fn();
        else unsubs.push(fn);
      })
      .catch(() => {});

    void listen<{ teammateId?: string; text?: string }>(
      "crew_local_api_message",
      (ev) => {
        if (disposed || !ev.payload?.teammateId || !ev.payload.text?.trim()) return;
        const prof = getTeammatesState().profiles.find((p) => p.id === ev.payload.teammateId);
        if (!prof) return;
        void bridge.ensureSession(prof).then((s) => {
          void bridge.submit(s.id, ev.payload.text!.trim());
        });
      },
    )
      .then((fn) => {
        if (disposed) fn();
        else unsubs.push(fn);
      })
      .catch(() => {});

    void listen<{
      bridgeId?: string;
      platform?: string;
      chatId?: string;
      teammateId?: string;
      text?: string;
    }>("crew_bridge_inbound_message", (ev) => {
      if (disposed || !ev.payload?.teammateId || !ev.payload.text?.trim()) return;
      const prof = getTeammatesState().profiles.find((p) => p.id === ev.payload.teammateId);
      if (!prof) return;
      void bridge.ensureSession(prof).then((s) => {
        void bridge.submit(s.id, ev.payload.text!.trim());
      });
    })
      .then((fn) => {
        if (disposed) fn();
        else unsubs.push(fn);
      })
      .catch(() => {});

    void listen<{ sessionId?: string; requestId?: number; decision?: "allow" | "deny" }>(
      "crew_local_api_approval",
      (ev) => {
        if (
          disposed ||
          !ev.payload?.sessionId ||
          typeof ev.payload.requestId !== "number" ||
          (ev.payload.decision !== "allow" && ev.payload.decision !== "deny")
        ) {
          return;
        }
        latest.current.onApproval(ev.payload.sessionId, ev.payload.requestId, ev.payload.decision);
      },
    )
      .then((fn) => {
        if (disposed) fn();
        else unsubs.push(fn);
      })
      .catch(() => {});

    void listen<{ type?: string; kind?: string; id?: string; text?: string }>(
      "crew_agent_dock_action",
      (ev) => {
        if (disposed || !ev.payload?.id) return;
        if(ev.payload.type==="openTask"){
          const task=getTeammatesState().tasks.find(t=>t.taskId===ev.payload.id);
          if(task)latest.current.openTeammatesView(task.teammateId,task.taskId);
          return;
        }
        if(!ev.payload.text?.trim())return;
        const { kind, id, text } = ev.payload;
        if (kind === "teammate") {
          const prof = getTeammatesState().profiles.find((p) => p.id === id);
          if (prof) {
            void bridge.ensureSession(prof).then((s) => {
              void bridge.submit(s.id, text.trim());
            });
          }
        }
        if(kind==="channel")enqueueDockMessage(id,text.trim());
        latest.current.openTeammatesView(kind === "channel" ? `channel:${id}` : id, null);
      },
    )
      .then((fn) => {
        if (disposed) fn();
        else unsubs.push(fn);
      })
      .catch(() => {});

    void listen<{ teammateId?: string; prompt?: string; imagePath?: string }>(
      "crew_screen_ask_submitted",
      (ev) => {
        if (disposed || !ev.payload?.teammateId || !ev.payload.prompt?.trim()) return;
        const { teammateId, prompt, imagePath } = ev.payload;
        const prof = getTeammatesState().profiles.find((p) => p.id === teammateId);
        if (!prof) return;
        latest.current.openTeammatesView(prof.id, null);
        void bridge.ensureSession(prof).then((s) => {
          const attachments = imagePath
            ? [
                {
                  id: `screen-ask-${Date.now().toString(36)}`,
                  kind: "image" as const,
                  name: "screen-capture.png",
                  mimeType: "image/png",
                  size: 0,
                  path: imagePath,
                },
              ]
            : undefined;
          void bridge.submit(s.id, prompt.trim(), attachments);
        });
      },
    )
      .then((fn) => {
        if (disposed) fn();
        else unsubs.push(fn);
      })
      .catch(() => {});

    return () => {
      disposed = true;
      for (const fn of unsubs) fn();
    };
  }, [bridge]);
}
