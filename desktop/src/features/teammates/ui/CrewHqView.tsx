import { CrewCoordination } from "./CrewCoordination";
import { useEffect, useMemo, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "../styles/teammates.css";
import {
  CheckCircle,
  Clock,
  ExternalLink,
  FileDiff,
  Gauge,
  MessageSquare,
  Sparkles,
  Square,
} from "../../../shared/ui/icons";
import type { Block, Session } from "../../sessions/model/session";
import { Mascot } from "../kit/Mascot";
import { updateTeammatesState, useTeammatesState } from "../model/teammatesStore";
import {
  evaluateBudgetStatus,
  formatDurationCompact,
  formatUsd,
  loadTeammateUsageSummaries,
  type TeammateUsageSummary,
} from "../model/teammateSpend";
import { controlTask } from "../model/crewTaskControl";
import { CrewPreferences } from "./CrewPreferences";
import { getTeammateTurnBridge } from "../model/teammateTurnBridge";
import { approvePlaybookGate, stopPlaybookRun, usePlaybookRuns } from "../model/playbookRuntime";
import type { TeammateProfile, TeammateTask } from "../model/types";
import { ApprovalCard } from "./ApprovalCard";
import { ActivityShine, DigitRoll } from "./CrewMotionKit";
import { LiveElapsedTimer } from "./LiveElapsedTimer";
import { TaskDiffModal } from "./TaskDiffModal";
import { CrewTraceWaterfall } from "./CrewTraceWaterfall";
import { CrewFollowUpsPanel } from "./CrewFollowUpsPanel";
import { CrewSharedTablesView } from "./CrewSharedTablesView";
import { CrewLibraryView } from "./CrewLibraryView";
import { CrewDashboardsView } from "./CrewDashboardsView";
import { deriveTraceSpansFromSession } from "../model/crewTrace";
import { useCrewText } from "../model/crewI18n";
import { taskStateChip } from "./TaskCard";

export const CREW_HQ_ID = "__hq__";
export const CREW_WARROOM_ID = "__warroom__";

import { draftCrewTask, needsReview, isRunning } from "../model/crewTasks";
import "../styles/crewWorkspace.css";

type PendingApprovalItem = {
  readonly session: Session;
  readonly block: Block;
  readonly profile: TeammateProfile;
  readonly task?: TeammateTask;
};

export function CrewHqView({
  sessions,
  onSourceMessage,
  onOpenTeammate,
  onOpenTask,
  onOpenWarRoom,
  onOpenPlaybooks,
}: {
  readonly sessions: readonly Session[];
  readonly onSourceMessage?:(mate:string,block:string)=>void;
  readonly onOpenTeammate: (teammateId: string) => void;
  readonly onOpenTask: (teammateId: string, taskId: string) => void;
  readonly onOpenWarRoom?: (() => void) | undefined;
  readonly onOpenPlaybooks?: (() => void) | undefined;
}) {
  const state = useTeammatesState();
  const { t } = useCrewText();
  const playbookRuns = usePlaybookRuns();
  const recentPlaybooks = useMemo(
    () => [...playbookRuns].reverse().slice(0, 4),
    [playbookRuns],
  );
  const [usage, setUsage] = useState<TeammateUsageSummary[]>([]);
  const [diffTask, setDiffTask] = useState<TeammateTask | null>(null);
  const [traceTask, setTraceTask] = useState<TeammateTask | null>(null);
  const [hqView, setHqView] = useState<
    "overview" | "team" | "tables" | "library" | "dashboards"
  >("overview");
  const [resumingWatches, setResumingWatches] = useState(false);

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    const applyReliability = (raw: unknown) => {
      if (cancelled || !raw || typeof raw !== "object") return;
      const candidate = (raw as { watchesPaused?: unknown }).watchesPaused;
      if (typeof candidate === "boolean") {
        updateTeammatesState((prev) =>
          prev.watchesPaused === candidate ? prev : { ...prev, watchesPaused: candidate },
        );
      }
    };
    void invoke("crew_get_reliability_state")
      .then(applyReliability)
      .catch(() => {});
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      void listen("crew_reliability_changed", (event) => {
        applyReliability(event.payload);
      })
        .then((fn) => {
          if (cancelled) fn();
          else unlisten = fn;
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const resumeAllWatches = () => {
    if (resumingWatches) return;
    setResumingWatches(true);
    const finish = () => {
      updateTeammatesState((prev) => (prev.watchesPaused ? { ...prev, watchesPaused: false } : prev));
      setResumingWatches(false);
    };
    if (!isTauri()) {
      finish();
      return;
    }
    void invoke("crew_set_watches_paused", { paused: false })
      .then((raw) => {
        const nextPaused =
          raw && typeof raw === "object" && typeof (raw as { watchesPaused?: unknown }).watchesPaused === "boolean"
            ? (raw as { watchesPaused: boolean }).watchesPaused
            : false;
        updateTeammatesState((prev) =>
          prev.watchesPaused === nextPaused ? prev : { ...prev, watchesPaused: nextPaused },
        );
      })
      .catch(() => {})
      .finally(() => setResumingWatches(false));
  };

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void loadTeammateUsageSummaries().then((rows) => {
        if (!cancelled) setUsage(rows);
      });
    }, 180);
    return () => {
      clearTimeout(timer);
      cancelled = true;
    };
  }, [state.lastEventAt, state.tasks.length]);

  const profileById = useMemo(() => {
    const map = new Map<string, TeammateProfile>();
    for (const p of state.profiles) map.set(p.id, p);
    return map;
  }, [state.profiles]);

  const sessionById = useMemo(() => {
    const map = new Map<string, Session>();
    for (const s of sessions) map.set(s.id, s);
    return map;
  }, [sessions]);

  const pendingApprovals = useMemo<PendingApprovalItem[]>(() => {
    const out: PendingApprovalItem[] = [];
    const seen = new Set<string>();
    for (const profile of state.profiles) {
      const s = sessionById.get(profile.sessionId);
      if (s) {
        for (const block of s.blocks) {
          if (block.approval && !block.approval.decided) {
            const key = `${s.id}:${block.approval.requestId}`;
            if (!seen.has(key)) {
              seen.add(key);
              out.push({ session: s, block, profile });
            }
          }
        }
      }
    }
    for (const task of state.tasks) {
      if (!task.workerSessionId) continue;
      const s = sessionById.get(task.workerSessionId);
      const profile = profileById.get(task.teammateId);
      if (!s || !profile) continue;
      for (const block of s.blocks) {
        if (block.approval && !block.approval.decided) {
          const key = `${s.id}:${block.approval.requestId}`;
          if (!seen.has(key)) {
            seen.add(key);
            out.push({ session: s, block, profile, task });
          }
        }
      }
    }
    return out;
  }, [state.profiles, state.tasks, sessionById, profileById]);

  const activeTasks = useMemo(
    () =>
      state.tasks.filter(isRunning).sort((a, b) => b.updatedAt - a.updatedAt),
    [state.tasks],
  );

  const readyToShip = useMemo(
    () =>
      state.tasks.filter(needsReview).sort((a, b) => b.updatedAt - a.updatedAt),
    [state.tasks],
  );

  const activeWatches = useMemo(
    () => state.watches.filter((w) => w.enabled),
    [state.watches],
  );

  const blocked = state.tasks.filter(
    (task) =>
      task.state === "waiting" &&
      !pendingApprovals.some((a) => a.session.id === task.workerSessionId),
  );
  const questions = state.profiles.filter(
    (p) => sessionById.get(p.sessionId)?.pendingQuestion,
  );
  const attentionCount =
    pendingApprovals.length + blocked.length + questions.length;
  const queued = state.tasks.filter((task) => task.state === "queued");
  const jump = (target: string) => {
    const section = document.getElementById("crew-hq-" + target);
    section?.focus({ preventScroll: true });
    section?.scrollIntoView({ block: "nearest" });
  };
  const totalSpentToday = usage.reduce(
    (sum, row) => sum + row.spentTodayUsd,
    0,
  );
  const totalRuns = usage.reduce((sum, row) => sum + row.runsTotal, 0);
  const totalSucceeded = usage.reduce((sum, row) => sum + row.runsSucceeded, 0);
  const avgDur =
    usage.length > 0
      ? Math.round(
          usage.reduce((sum, row) => sum + row.avgDurationMs, 0) /
            Math.max(1, usage.filter((r) => r.avgDurationMs > 0).length),
        )
      : 0;

  const [stopError, setStopError] = useState("");
  const stopTask = (task: TeammateTask) => {
    setStopError("");
    void controlTask(task, "stop").catch((e) => setStopError(String(e)));
  };
  return (
    <section
      className="tm-thread-pane flex min-w-0 flex-1 flex-col overflow-y-auto"
      aria-label={t("crew.hq.ariaLabel")}
      data-crew-hq
    >
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-6 py-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="m-0 text-[18px] font-semibold tracking-tight text-content">
              {t("crew.hq.title")}
            </h1>
            <p className="m-0 mt-0.5 text-[12.5px] text-content-muted">
              {t("crew.hq.subtitle", { count: state.profiles.length })}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="tm-btn tm-btn--sm tm-btn--primary"
              onClick={() => draftCrewTask("")}
            >
              + New task
            </button>
            {state.watchesPaused ? (
              <div
                className="inline-flex items-center gap-1.5 rounded-full border border-stroke bg-surface px-2.5 py-1 text-[12px]"
                role="status"
                data-watches-paused-pill
              >
                <span className="tm-chip tm-chip--waiting">{t("crew.hq.watchesPaused")}</span>
                <button
                  type="button"
                  className="tm-btn tm-btn--sm tm-btn--ghost"
                  disabled={resumingWatches}
                  onClick={resumeAllWatches}
                >
                  {t("crew.hq.resumeWatches")}
                </button>
              </div>
            ) : null}
            {onOpenWarRoom ? (
              <button
                type="button"
                className="tm-btn tm-btn--sm"
                onClick={onOpenWarRoom}
              >
                <MessageSquare className="size-3.5" />
                {t("crew.hq.warRoomBtn")}
              </button>
            ) : null}
            {onOpenPlaybooks ? (
              <button
                type="button"
                className="tm-btn tm-btn--sm"
                onClick={onOpenPlaybooks}
              >
                <Sparkles className="size-3.5" />
                {t("crew.hq.runPlaybook")}
              </button>
            ) : null}
          </div>
        </header>
        {stopError && <p role="alert">{stopError}</p>}

        <div
          className="flex flex-wrap items-center gap-1.5"
          role="tablist"
          aria-label="Crew workspace apps"
        >
          {(
            [
              { id: "overview", label: t("crew.hq.tabOverview") },
              { id: "team", label: t("crew.hq.tabTeam") },
              { id: "tables", label: t("crew.hq.tabTables") },
              { id: "library", label: t("crew.hq.tabLibrary") },
              { id: "dashboards", label: t("crew.hq.tabDashboards") },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={hqView === tab.id}
              className={`tm-btn tm-btn--sm ${hqView === tab.id ? "tm-btn--primary" : "tm-btn--ghost"}`}
              onClick={() => setHqView(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {hqView === "team" && (
          <CrewCoordination sessions={sessions} usage={usage} />
        )}
        {hqView === "tables" ? <CrewSharedTablesView /> : null}
        {hqView === "library" ? (
          <CrewLibraryView tasks={state.tasks} onOpenTask={onOpenTask} />
        ) : null}
        {hqView === "dashboards" ? (
          <CrewDashboardsView
            ownerTeammateId={
              state.profiles.find((p) => p.kind === "main")?.id ??
              state.profiles[0]?.id ??
              "lead"
            }
            onInteractiveReply={(reply) => {
              const target =
                state.profiles.find((p) => p.kind === "main") ??
                state.profiles[0];
              if (!target) return;
              onOpenTeammate(target.id);
              const b = getTeammateTurnBridge();
              if (b) {
                void b.ensureSession(target).then((s) => b.submit(s.id, reply));
              }
            }}
          />
        ) : null}

        {hqView === "overview" ? (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <button
                type="button"
                className="tm-hq-stat"
                onClick={() => jump("attention")}
              >
                <span className="tm-hq-stat__label">
                  {t("crew.hq.needsYou")}
                </span>
                <span className="tm-hq-stat__value">
                  <DigitRoll value={String(attentionCount)} />
                </span>
              </button>
              <button
                type="button"
                className="tm-hq-stat"
                onClick={() => jump("working")}
              >
                <span className="tm-hq-stat__label">
                  {activeTasks.length > 0 ? (
                    <ActivityShine>{t("crew.hq.workingNow")}</ActivityShine>
                  ) : (
                    t("crew.hq.workingNow")
                  )}
                </span>
                <span className="tm-hq-stat__value">
                  <DigitRoll value={String(activeTasks.length)} />
                </span>
              </button>
              <button
                type="button"
                className="tm-hq-stat"
                onClick={() => jump("review")}
              >
                <span className="tm-hq-stat__label">
                  {t("crew.hq.readyToShip")}
                </span>
                <span className="tm-hq-stat__value">
                  <DigitRoll value={String(readyToShip.length)} />
                </span>
              </button>
              <button
                type="button"
                className="tm-hq-stat"
                onClick={() => jump("spend")}
              >
                <span className="tm-hq-stat__label">
                  {t("crew.hq.spendToday")}
                </span>
                <span className="tm-hq-stat__value">
                  <DigitRoll value={formatUsd(totalSpentToday)} />
                </span>
              </button>
            </div>

            <section
              id="crew-hq-attention"
              tabIndex={-1}
              className="crew-decisions"
            >
              {pendingApprovals.length > 0 ? (
                <section
                  className="flex flex-col gap-2"
                  aria-label="Pending approvals"
                >
                  <div className="tm-section-label tm-section-label--needs px-0">
                    <span>
                      {t("crew.hq.needsApproval", {
                        count: pendingApprovals.length,
                      })}
                    </span>
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    {pendingApprovals.map((item) => (
                      <div
                        key={`${item.session.id}:${item.block.approval?.requestId}`}
                        className="min-w-0"
                      >
                        <ApprovalCard
                          sessionId={item.session.id}
                          block={item.block}
                          teammateId={item.profile.id}
                          teammateName={item.profile.name}
                          harness={item.session.harness}
                          elevated
                        />
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}

              {blocked.map((task) => (
                <button
                  className="tm-hq-row"
                  key={task.taskId}
                  onClick={() => onOpenTask(task.teammateId, task.taskId)}
                >
                  <strong>{profileById.get(task.teammateId)?.name}</strong>{" "}
                  {task.progress?.attention || task.title} · Review →
                </button>
              ))}
              {questions.map((p) => (
                <button
                  key={p.id}
                  className="tm-hq-row"
                  onClick={() => onOpenTeammate(p.id)}
                >
                  {p.name} has a question · Reply →
                </button>
              ))}
              {!attentionCount && (
                <span className="text-content-muted text-xs">
                  No pending decisions
                </span>
              )}
            </section>
            <CrewCoordination sessions={sessions} usage={usage} summary />
            {recentPlaybooks.length > 0 ? (
              <section
                className="tm-hq-panel"
                aria-label={t("crew.hq.playbookPipelines")}
              >
                <div className="tm-card__head">
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold">
                    <Sparkles className="size-3.5 text-[var(--tm-accent-text)]" />
                    {t("crew.hq.playbookPipelines")}
                  </span>
                  <span className="tm-chip">
                    {t("crew.hq.runningCount", {
                      count: recentPlaybooks.filter(
                        (r) => r.status === "running",
                      ).length,
                    })}
                  </span>
                </div>
                <div className="flex flex-col gap-2">
                  {recentPlaybooks.map((run) => (
                    <div key={run.runId} className="tm-hq-row flex-wrap">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[12.5px] font-semibold text-content">
                            {run.playbookName}
                          </span>
                          <span
                            className={`tm-chip ${
                              run.status === "running"
                                ? "tm-chip--working"
                                : run.status === "completed"
                                  ? "tm-chip--done"
                                  : run.status === "failed"
                                    ? "tm-chip--bad"
                                    : ""
                            }`}
                          >
                            {run.status}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-content-muted">
                          {run.goal}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          {run.stages.map((st, idx) => {
                            if (run.status === "running" && run.nodeStates?.[st.stageId] === "waiting") {
                              return <button key={st.stageId} type="button" className="tm-btn tm-btn--primary tm-btn--sm" onClick={() => approvePlaybookGate(run.runId, st.stageId)}>Approve · {st.label}</button>;
                            }
                            if (run.nodeStates?.[st.stageId] === "skipped") return <span key={st.stageId} className="tm-chip">{st.label} · Skipped</span>;
                            const linkedTask = st.taskIds
                              .map((id) =>
                                state.tasks.find((t) => t.taskId === id),
                              )
                              .find((t) => t !== undefined);
                            const chipCls = `tm-chip ${
                              st.state === "running"
                                ? "tm-chip--working"
                                : st.state === "completed"
                                  ? "tm-chip--done"
                                  : st.state === "failed"
                                    ? "tm-chip--bad"
                                    : ""
                            }`;
                            return linkedTask ? (
                              <button
                                key={st.stageId}
                                type="button"
                                className={`${chipCls} cursor-pointer border-0 hover:brightness-110`}
                                title={`Open ${linkedTask.title}`}
                                onClick={() =>
                                  onOpenTask(
                                    linkedTask.teammateId,
                                    linkedTask.taskId,
                                  )
                                }
                              >
                                {idx + 1}. {st.label} ↗
                              </button>
                            ) : (
                              <span key={st.stageId} className={chipCls}>
                                {idx + 1}. {st.label}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                      {run.status === "running" ? (
                        <button
                          type="button"
                          className="tm-btn tm-btn--sm tm-btn--ghost"
                          onClick={() => stopPlaybookRun(run.runId)}
                        >
                          {t("crew.common.stop")}
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            <div className="grid gap-4 lg:grid-cols-2">
              <section
                data-empty={!activeTasks.length && !queued.length}
                tabIndex={-1}
                id="crew-hq-working"
                className="tm-hq-panel"
                aria-label={t("crew.hq.workingNow")}
              >
                <div className="tm-card__head">
                  <span className="text-[13px] font-semibold">
                    {t("crew.hq.workingNow")}
                  </span>
                  <span className="tm-chip">{activeTasks.length}</span>
                </div>
                {queued.map((task) => (
                  <button
                    key={task.taskId}
                    className="tm-hq-row"
                    onClick={() => onOpenTask(task.teammateId, task.taskId)}
                  >
                    Queued · {task.title}
                  </button>
                ))}
                {activeTasks.length === 0 && !queued.length ? (
                  <p className="m-0 py-3 text-[12px] text-content-muted">
                    {t("crew.hq.emptyWorking")}
                  </p>
                ) : (
                  <ul className="m-0 flex list-none flex-col gap-2 p-0">
                    {activeTasks.map((task) => {
                      const profile = profileById.get(task.teammateId);
                      const chip = taskStateChip(task.state, t);
                      return (
                        <li key={task.taskId} className="tm-hq-row">
                          {profile ? (
                            <Mascot
                              shape={profile.mascot.shape}
                              color={profile.mascot.color}
                              size={26}
                              mood={
                                task.state === "waiting" ? "waiting" : "working"
                              }
                              seed={profile.id}
                              main={profile.kind === "main"}
                            />
                          ) : null}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-[12.5px] font-medium text-content">
                                {task.title}
                              </span>
                              <span className={chip.className}>
                                {chip.label}
                              </span>
                            </div>
                            <div className="mt-0.5 flex items-center gap-2 text-[11px] text-content-muted">
                              <span className="truncate">
                                {profile?.name ?? t("crew.common.teammate")} ·{" "}
                                {task.progress?.currentStep ||
                                  t("crew.common.running")}
                              </span>
                              <LiveElapsedTimer
                                startedAt={
                                  task.progress?.startedAt ?? task.createdAt
                                }
                                active={task.state !== "queued"}
                              />
                            </div>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              className="tm-btn tm-btn--sm tm-btn--ghost"
                              onClick={() => setTraceTask(task)}
                            >
                              {t("crew.hq.trace")}
                            </button>
                            <button
                              type="button"
                              className="tm-btn tm-btn--sm tm-btn--ghost"
                              onClick={() =>
                                onOpenTask(task.teammateId, task.taskId)
                              }
                            >
                              {t("crew.hq.inspect")}
                            </button>
                            <button
                              type="button"
                              className="tm-icon-btn"
                              title={t("crew.common.stopTask")}
                              aria-label={t("crew.common.stopNamed", {
                                name: task.title,
                              })}
                              onClick={() => stopTask(task)}
                            >
                              <Square className="size-3 fill-current" />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section
                data-empty={!readyToShip.length}
                tabIndex={-1}
                id="crew-hq-review"
                className="tm-hq-panel"
                aria-label={t("crew.hq.readyToShip")}
              >
                <div className="tm-card__head">
                  <span className="text-[13px] font-semibold">
                    {t("crew.hq.readyToShipHeading")}
                  </span>
                  <span className="tm-chip tm-chip--done">
                    {readyToShip.length}
                  </span>
                </div>
                {readyToShip.length === 0 ? (
                  <p className="m-0 py-3 text-[12px] text-content-muted">
                    {t("crew.hq.emptyReady")}
                  </p>
                ) : (
                  <ul className="m-0 flex list-none flex-col gap-2 p-0">
                    {readyToShip.map((task) => {
                      const profile = profileById.get(task.teammateId);
                      const pr = task.progress?.pr;
                      return (
                        <li key={task.taskId} className="tm-hq-row">
                          {profile ? (
                            <Mascot
                              shape={profile.mascot.shape}
                              color={profile.mascot.color}
                              size={24}
                              mood="done"
                              seed={profile.id}
                              main={profile.kind === "main"}
                            />
                          ) : null}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[12.5px] font-medium text-content">
                              {task.title}
                            </div>
                            <div className="truncate text-[11px] text-content-muted">
                              {profile?.name ?? t("crew.common.teammate")}
                              {task.branch ? ` · ${task.branch}` : ""}
                            </div>
                          </div>
                          <div className="flex items-center gap-1">
                            {task.branch ? (
                              <button
                                type="button"
                                className="tm-btn tm-btn--sm tm-btn--ghost"
                                onClick={() => setDiffTask(task)}
                              >
                                <FileDiff className="size-3" />
                                {t("crew.common.diff")}
                              </button>
                            ) : null}
                            {pr ? (
                              <a
                                href={pr.url}
                                target="_blank"
                                rel="noreferrer"
                                className="tm-btn tm-btn--sm tm-btn--ghost inline-flex items-center gap-1"
                              >
                                PR #{pr.number}
                                <ExternalLink className="size-3" />
                              </a>
                            ) : null}
                            <button
                              type="button"
                              className="tm-btn tm-btn--sm tm-btn--primary"
                              onClick={() =>
                                onOpenTask(task.teammateId, task.taskId)
                              }
                            >
                              {t("crew.common.review")}
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <section
                tabIndex={-1}
                id="crew-hq-spend"
                className="tm-hq-panel"
                aria-label={t("crew.hq.spendAndReliability")}
              >
                <div className="tm-card__head">
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold">
                    <Gauge className="size-3.5 text-content-muted" />
                    {t("crew.hq.spendAndReliability")}
                  </span>
                  <span className="tm-card__meta">
                    {totalRuns > 0
                      ? t("crew.hq.passAvg", {
                          pct: Math.round((totalSucceeded / totalRuns) * 100),
                          dur: formatDurationCompact(avgDur),
                        })
                      : t("crew.hq.noTrackedRuns")}
                  </span>
                </div>
                <div className="flex flex-col gap-2">
                  {state.profiles.map((profile) => {
                    const row = usage.find((u) => u.teammateId === profile.id);
                    const spent = row?.spentTodayUsd ?? 0;
                    const budget = evaluateBudgetStatus(
                      spent,
                      row?.dailyLimitUsd,
                    );
                    return (
                      <button
                        key={profile.id}
                        type="button"
                        className="tm-hq-row w-full text-left"
                        onClick={() => onOpenTeammate(profile.id)}
                      >
                        <Mascot
                          shape={profile.mascot.shape}
                          color={profile.mascot.color}
                          size={22}
                          still
                          main={profile.kind === "main"}
                        />
                        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">
                          {profile.name}
                        </span>
                        <span className="text-[11.5px] tabular-nums text-content-muted">
                          {formatUsd(spent)}
                          {row?.dailyLimitUsd
                            ? ` / ${formatUsd(row.dailyLimitUsd)}`
                            : ""}
                        </span>
                        {budget.status !== "ok" ? (
                          <span
                            className={`tm-chip ${budget.status === "exceeded" ? "tm-chip--bad" : "tm-chip--waiting"}`}
                          >
                            {budget.status === "exceeded"
                              ? t("crew.hq.capHit")
                              : "80%+"}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </section>

              <section
                data-empty={!activeWatches.length}
                className="tm-hq-panel"
                aria-label={t("crew.hq.activeWatches")}
              >
                <div className="tm-card__head">
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold">
                    <Clock className="size-3.5 text-content-muted" />
                    {t("crew.hq.activeWatches")}
                  </span>
                  <span className="tm-chip">{activeWatches.length}</span>
                </div>
                {activeWatches.length === 0 ? (
                  <p className="m-0 py-3 text-[12px] text-content-muted">
                    {t("crew.hq.emptyWatches")}
                  </p>
                ) : (
                  <ul className="m-0 flex list-none flex-col gap-2 p-0">
                    {activeWatches.map((w) => {
                      const profile = profileById.get(w.teammateId);
                      return (
                        <li key={w.watchId} className="tm-hq-row">
                          <CheckCircle className="size-3.5 shrink-0 text-[var(--tm-good)]" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[12.5px] font-medium text-content">
                              {w.title}
                            </div>
                            <div className="truncate text-[11px] text-content-muted">
                              {profile?.name ?? t("crew.common.teammate")} ·{" "}
                              {w.schedule.type}
                              {w.lastOutcome ? ` · ${w.lastOutcome}` : ""}
                            </div>
                          </div>
                          {profile ? (
                            <button
                              type="button"
                              className="tm-btn tm-btn--sm tm-btn--ghost"
                              onClick={() => onOpenTeammate(profile.id)}
                            >
                              {t("crew.common.open")}
                            </button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>

            <CrewPreferences />
            <CrewFollowUpsPanel onOpenTask={(mate,source)=>{
              const block=source.startsWith("message:")?source.slice(8):state.tasks.find(t=>t.taskId===source)?.sourceMessageId;
              if(block&&onSourceMessage)onSourceMessage(mate,block);
              else onOpenTask(mate,source);
            }}
              profiles={state.profiles}
              onJumpToTeammate={(id) => onOpenTeammate(id)}
            />
          </>
        ) : null}
      </div>

      {diffTask ? (
        <TaskDiffModal task={diffTask} onClose={() => setDiffTask(null)} />
      ) : null}
      {traceTask ? (
        <CrewTraceWaterfall
          title={traceTask.title}
          rootId={traceTask.taskId}
          spans={deriveTraceSpansFromSession(
            traceTask,
            traceTask.workerSessionId
              ? sessionById.get(traceTask.workerSessionId)
              : undefined,
          )}
          onClose={() => setTraceTask(null)}
        />
      ) : null}
    </section>
  );
}
