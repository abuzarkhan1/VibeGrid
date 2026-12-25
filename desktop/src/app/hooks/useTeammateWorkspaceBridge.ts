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
  evaluateBudgetStatus,
  formatUsd,
  loadTeammateUsageSummaries,
  recordTeammateUsage,
} from "../../features/teammates/model/teammateSpend";
import { sweepPlaybookRuns } from "../../features/teammates/model/playbookRuntime";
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

    return {
      submit: (sessionId, text, attachments, options) =>
        latest.current.onSubmit(sessionId, text, attachments, options),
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
    let disposed = false;
    let unlistenSweep: (() => void) | undefined;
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
        latest.current.onSubmit(sessionId, prompt, undefined, options),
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
    const kick = () => {
      if (disposed) return;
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

    const initialTimer = setTimeout(kick, 1_500);
    const interval = setInterval(kick, CREW_WORKER_SWEEP_INTERVAL_MS);
    if (typeof window !== "undefined") {
      window.addEventListener(TEAMMATE_SWEEP_NOW_EVENT, kick);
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
        if (!disposed) {
          void outbox.pump();
          kick();
        }
      });

    return () => {
      disposed = true;
      clearTimeout(initialTimer);
      clearInterval(interval);
      if (typeof window !== "undefined") {
        window.removeEventListener(TEAMMATE_SWEEP_NOW_EVENT, kick);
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
    }
  }, [
    input.sessions,
    teammatesState,
    input.teammatesOpen,
    input.activeTeammateId,
    input.activeSessionId,
  ]);
}
