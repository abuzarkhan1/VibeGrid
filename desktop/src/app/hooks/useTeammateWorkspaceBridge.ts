import {
  useEffect,
  useMemo,
  useRef,
  type Dispatch,
  type SetStateAction,
} from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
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
import {
  estimateTurnCostUsd,
  evaluateBudgetStatus,
  formatUsd,
  loadTeammateUsageSummaries,
  recordTeammateUsage,
} from "../../features/teammates/model/teammateSpend";
import { sweepPlaybookRuns } from "../../features/teammates/model/playbookRuntime";
import {
  backupModelKey,
  loadBackupModels,
  selectFallbackModel,
} from "../../features/teammates/model/backupModels";
import { loadTeammateBusyPrefs } from "../../features/teammates/model/busyMessageMode";
import { recordTraceSpan } from "../../features/teammates/model/crewTrace";
import { blockTime } from "../../features/teammates/model/teammateThread.logic";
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
import type { Submit } from "../model/workspaceTypes";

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
    if (!html) continue;
    results.push({ title, html });
  }
  return results;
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
  const outboxRef = useRef<TeammateOutboxRuntime | null>(null);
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
              await upsertTeammateTask({
                ...task,
                state: "failed",
                resultSummary: decision.reason,
                progress: {
                  ...(task.progress ?? {}),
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
        title: task.title || profile.name,
      };
      addSession(created);

      if (
        task.workerSessionId !== created.id ||
        worktreeCwd !== task.worktreeCwd ||
        (branch !== task.branch && !task.workerSessionId)
      ) {
        await upsertTeammateTask({
          ...task,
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
        state.profiles.find((p) => p.sessionId === sessionId) ??
        (ownerTask ? state.profiles.find((p) => p.id === ownerTask.teammateId) : undefined);

      if (!ownerProfile) {
        return latest.current.onSubmit(sessionId, text, attachments, options);
      }

      const alreadyRetriedSubmit = Boolean(
        (options as { __crewFailoverRetried?: boolean } | undefined)?.__crewFailoverRetried,
      );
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
      const preContextUsed = preSess?.context?.used ?? 0;
      let quickAckBlockId: string | null = null;
      if (
        !alreadyRetriedSubmit &&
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
          const hasContextMeta = typeof liveSess?.context?.used === "number";
          const contextDelta = hasContextMeta
            ? Math.max(0, (liveSess!.context!.used ?? 0) - preContextUsed)
            : 0;
          const inputTokens =
            contextDelta > 0 || hasContextMeta
              ? contextDelta
              : Math.max(0, Math.round(submittedText.trim().length / 4));
          const rawCached =
            liveSess?.context?.cache?.cacheReadTokens ??
            (liveSess?.context as { cachedTokens?: number } | undefined)?.cachedTokens ??
            turnAssistant?.turnMetrics?.cacheReadTokens ??
            0;
          const cachedTokens =
            typeof rawCached === "number" && Number.isFinite(rawCached) && rawCached > 0
              ? Math.round(rawCached)
              : 0;
          const outputTokens = turnAssistant
            ? Math.max(1, Math.round(turnAssistant.text.length / 4))
            : 0;
          const costUsd = liveSess
            ? estimateTurnCostUsd({
                model: liveSess.model,
                inputTokens,
                outputTokens,
                cacheReadTokens: cachedTokens,
              })
            : 0;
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
            inputTokens,
            outputTokens,
            cachedTokens,
            costUsd,
            failed: Boolean(outcome.error),
          });
          if (turnAssistant?.text && isTauri()) {
            const dashboards = extractCrewDashboardsFromText(
              turnAssistant.text,
              `${ownerProfile.name} Dashboard`,
            );
            for (let idx = 0; idx < dashboards.length; idx += 1) {
              const parsed = dashboards[idx]!;
              void invoke("teammates_dashboards_save", {
                dashboard: {
                  dashboardId: `dash-${ownerProfile.id}-${turnAssistant.id}-${idx}`,
                  title: parsed.title,
                  html: parsed.html,
                  ownerTeammateId: ownerProfile.id,
                  updatedAt: endedAt,
                },
              }).catch(() => {});
            }
          }
          if (liveSess) {
            const turnTools = liveSess.blocks.filter(
              (b) => b.tool && (b.startedAt ?? b.sentAt ?? 0) >= startedAt,
            );
            for (const tb of turnTools) {
              const tStart = tb.startedAt ?? startedAt;
              void recordTraceSpan({
                spanId: `sp-tool-${tb.id}`,
                rootId,
                parentSpanId: spanId,
                teammateId: ownerProfile.id,
                kind: "tool",
                label: (tb.tool?.title || tb.tool?.kind || tb.text || "Tool call").slice(0, 120),
                startedAt: tStart,
                endedAt,
                inputTokens: 0,
                outputTokens: 0,
                cachedTokens: 0,
                costUsd: 0,
                failed: tb.tool?.status === "error",
              });
            }
          }
          if (outcome.error) {
            const failed = new Set<string>(
              liveSess
                ? [backupModelKey({ harness: liveSess.harness, model: liveSess.model })]
                : [],
            );
            const fallback = selectFallbackModel(
              loadBackupModels(ownerProfile.id),
              failed,
              outcome.error,
            );
            const alreadyRetried = Boolean(
              (options as { __crewFailoverRetried?: boolean } | undefined)?.__crewFailoverRetried,
            );
            if (fallback && liveSess && !alreadyRetried) {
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
              void submitTurn(sessionId, submittedText, attachments, {
                ...options,
                ...({ __crewFailoverRetried: true } as Record<string, unknown>),
              });
              return;
            }
          }
          origSettled?.(outcome);
        },
      };
      return latest.current.onSubmit(sessionId, submittedText, attachments, wrappedOptions);
    };

    return {
      submit: submitTurn,
      stop: (sessionId) => latest.current.onStop(sessionId),
      approve: (sessionId, requestId, decision) =>
        latest.current.onApproval(sessionId, requestId, decision),
      answerQuestion: (sessionId, requestId, reply) =>
        latest.current.onQuestionReply(sessionId, requestId, reply),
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
      checkBudget: async (teammateId) => {
        const rows = await loadTeammateUsageSummaries(teammateId);
        const row = rows[0];
        if (!row || !row.autoPause || !row.dailyLimitUsd) {
          return { blocked: false };
        }
        const status = evaluateBudgetStatus(row.spentTodayUsd, row.dailyLimitUsd);
        if (status.status === "exceeded") {
          return {
            blocked: true,
            reason: `Daily spend cap reached (${formatUsd(row.spentTodayUsd)} / ${formatUsd(row.dailyLimitUsd)}). Resume manually or raise the cap in Edit.`,
          };
        }
        return { blocked: false };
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
    let didAutoPruneLibrary = false;
    const runKickBody = () => {
      if (disposed) return;
      if (!didAutoPruneLibrary) {
        didAutoPruneLibrary = true;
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
        window.removeEventListener("beforeunload", leader.release);
      }
      unlistenSweep?.();
      outbox.stop();
      if (outboxRef.current === outbox) outboxRef.current = null;
    };
  }, [bridge]);

  const dmTurnStartRef = useRef<Map<string, number>>(new Map());
  const recordedDmBlocksRef = useRef<Set<string>>(new Set());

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
        if (started === undefined) dmTurnStartRef.current.set(session.id, now);
        continue;
      }
      if (started === undefined) continue;
      dmTurnStartRef.current.delete(session.id);
      const lastAssistant = [...session.blocks]
        .reverse()
        .find((b) => b.role === "assistant" && !b.tool && !b.internal && b.text.trim().length > 0);
      if (!lastAssistant) continue;
      const dedupeKey = `${session.id}:${lastAssistant.id}`;
      if (recordedDmBlocksRef.current.has(dedupeKey)) continue;
      recordedDmBlocksRef.current.add(dedupeKey);
      const lastUser = [...session.blocks]
        .reverse()
        .find((b) => b.role === "user" && !b.internal);
      const inputTokens =
        session.context?.used ??
        Math.max(120, Math.round((lastUser?.text.length ?? 200) / 4));
      const outputTokens = Math.max(40, Math.round(lastAssistant.text.length / 4));
      void recordTeammateUsage({
        entryId: `dm-${session.id}-${lastAssistant.id}`,
        teammateId: profile.id,
        sessionId: session.id,
        harness: session.harness,
        model: session.model,
        inputTokens,
        outputTokens,
        durationMs: Math.max(0, now - started),
        outcome: session.turnState === "failed" ? "failed" : "completed",
      });
    }
  }, [input.sessions, teammatesState.profiles]);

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
      void upsertTeammateTask(patch.task)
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
      if (!isCrewToggleShortcut(event)) return;
      event.preventDefault();
      toggleCrew();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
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
      }
      let islandPayload: {
        mode: string;
        teammateId?: string | null;
        teammateName?: string | null;
        summary?: string | null;
        pendingCount: number;
        requestId?: number | null;
        sessionId?: string | null;
      } = { mode: "idle", pendingCount: 0 };

      for (const profile of teammatesState.profiles) {
        const s = liveSessions.find((item) => item.id === profile.sessionId);
        const pending = s?.blocks.find((b) => b.approval && !b.approval.decided);
        if (pending?.approval && s) {
          islandPayload = {
            mode: "approval",
            teammateId: profile.id,
            teammateName: profile.name,
            summary: pending.text?.slice(0, 120) || "Action requires approval",
            pendingCount: 1,
            requestId: pending.approval.requestId,
            sessionId: s.id,
          };
          break;
        }
      }
      if (islandPayload.mode === "idle") {
        const activeTask = teammatesState.tasks.find((t) =>
          ["working", "starting", "waiting"].includes(t.state),
        );
        if (activeTask) {
          const owner = teammatesState.profiles.find((p) => p.id === activeTask.teammateId);
          islandPayload = {
            mode: "working",
            teammateId: activeTask.teammateId,
            teammateName: owner?.name ?? "Crew",
            summary: activeTask.title,
            pendingCount: teammatesState.tasks.filter((t) =>
              ["working", "starting", "waiting"].includes(t.state),
            ).length,
          };
        }
      }
      void invoke("dynamic_island_push_state", { payload: islandPayload }).catch(() => {});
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
      if (localStorage.getItem("vibegrid:crew-island-enabled") === "1") {
        void invoke("dynamic_island_set_enabled", { enabled: true }).catch(() => {});
      }
      if (localStorage.getItem("vibegrid:crew-dock-enabled") === "1") {
        const edge = localStorage.getItem("vibegrid:crew-dock-edge") === "left" ? "left" : "right";
        void invoke("agent_dock_set_config", {
          config: { enabled: true, edge, autoHide: true },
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

    void listen<{
      kind?: string;
      type?: string;
      decision?: "allow" | "deny";
      sessionId?: string;
      requestId?: number;
      teammateId?: string;
      text?: string;
    }>("crew_dynamic_island_action", (ev) => {
      if (disposed || !ev.payload) return;
      const act = ev.payload;
      const actionKind = act.kind ?? act.type;
      if (
        actionKind === "approve" &&
        (act.decision === "allow" || act.decision === "deny") &&
        act.sessionId &&
        typeof act.requestId === "number"
      ) {
        latest.current.onApproval(act.sessionId, act.requestId, act.decision);
      } else if (
        (actionKind === "allow" || actionKind === "deny") &&
        act.sessionId &&
        typeof act.requestId === "number"
      ) {
        latest.current.onApproval(act.sessionId, act.requestId, actionKind);
      } else if (actionKind === "open" && act.teammateId) {
        latest.current.openTeammatesView(act.teammateId, null);
      } else if (actionKind === "reply" && act.teammateId && act.text?.trim()) {
        const prof = getTeammatesState().profiles.find((p) => p.id === act.teammateId);
        if (prof) {
          void bridge.ensureSession(prof).then((s) => {
            void bridge.submit(s.id, act.text!.trim());
          });
        }
      }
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
        if (disposed || !ev.payload || !ev.payload.id || !ev.payload.text?.trim()) return;
        const { kind, id, text } = ev.payload;
        if (kind === "teammate") {
          const prof = getTeammatesState().profiles.find((p) => p.id === id);
          if (prof) {
            void bridge.ensureSession(prof).then((s) => {
              void bridge.submit(s.id, text.trim());
            });
          }
        }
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
