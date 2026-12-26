import { useEffect, useMemo, useState } from "react";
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
import { useTeammatesState } from "../model/teammatesStore";
import {
  evaluateBudgetStatus,
  formatDurationCompact,
  formatUsd,
  loadTeammateUsageSummaries,
  type TeammateUsageSummary,
} from "../model/teammateSpend";
import { upsertTeammateTask } from "../model/teammatesActions";
import { getTeammateTurnBridge } from "../model/teammateTurnBridge";
import { stopPlaybookRun, usePlaybookRuns } from "../model/playbookRuntime";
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

const ACTIVE_STATES = new Set(["queued", "starting", "working", "waiting"]);

type PendingApprovalItem = {
  readonly session: Session;
  readonly block: Block;
  readonly profile: TeammateProfile;
  readonly task?: TeammateTask;
};

export function CrewHqView({
  sessions,
  onOpenTeammate,
  onOpenTask,
  onOpenWarRoom,
  onOpenPlaybooks,
}: {
  readonly sessions: readonly Session[];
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
  const [hqView, setHqView] = useState<"overview" | "tables" | "library" | "dashboards">("overview");

  useEffect(() => {
    let cancelled = false;
    void loadTeammateUsageSummaries().then((rows) => {
      if (!cancelled) setUsage(rows);
    });
    return () => {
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
      state.tasks
        .filter((t) => ACTIVE_STATES.has(t.state))
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [state.tasks],
  );

  const readyToShip = useMemo(
    () =>
      state.tasks
        .filter(
          (t) =>
            t.state === "completed" &&
            !t.progress?.appliedLocalAt &&
            t.progress?.pr?.state !== "merged" &&
            Boolean(t.branch || t.progress?.pr),
        )
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 8),
    [state.tasks],
  );

  const activeWatches = useMemo(
    () => state.watches.filter((w) => w.enabled).slice(0, 6),
    [state.watches],
  );

  const totalSpentToday = usage.reduce((sum, row) => sum + row.spentTodayUsd, 0);
  const totalRuns = usage.reduce((sum, row) => sum + row.runsTotal, 0);
  const totalSucceeded = usage.reduce((sum, row) => sum + row.runsSucceeded, 0);
  const avgDur =
    usage.length > 0
      ? Math.round(
          usage.reduce((sum, row) => sum + row.avgDurationMs, 0) /
            Math.max(1, usage.filter((r) => r.avgDurationMs > 0).length),
        )
      : 0;

  const stopTask = (task: TeammateTask) => {
    if (task.workerSessionId) getTeammateTurnBridge()?.stop(task.workerSessionId);
    void upsertTeammateTask({
      ...task,
      state: "cancelled",
      stoppedByUser: true,
      progress: { ...(task.progress ?? {}), endedAt: Date.now() },
      updatedAt: Date.now(),
    });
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
          <div className="flex items-center gap-2">
            {onOpenWarRoom ? (
              <button type="button" className="tm-btn tm-btn--sm" onClick={onOpenWarRoom}>
                <MessageSquare className="size-3.5" />
                {t("crew.hq.warRoomBtn")}
              </button>
            ) : null}
            {onOpenPlaybooks ? (
              <button
                type="button"
                className="tm-btn tm-btn--sm tm-btn--primary"
                onClick={onOpenPlaybooks}
              >
                <Sparkles className="size-3.5" />
                {t("crew.hq.runPlaybook")}
              </button>
            ) : null}
          </div>
        </header>

        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Crew workspace apps">
          {(
            [
              { id: "overview", label: t("crew.hq.tabOverview") },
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

        {hqView === "tables" ? <CrewSharedTablesView /> : null}
        {hqView === "library" ? <CrewLibraryView tasks={state.tasks} onOpenTask={onOpenTask} /> : null}
        {hqView === "dashboards" ? (
          <CrewDashboardsView
            ownerTeammateId={
              state.profiles.find((p) => p.kind === "main")?.id ??
              state.profiles[0]?.id ??
              "lead"
            }
            onInteractiveReply={(reply) => {
              const target =
                state.profiles.find((p) => p.kind === "main") ?? state.profiles[0];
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
          <div className="tm-hq-stat">
            <span className="tm-hq-stat__label">{t("crew.hq.needsYou")}</span>
            <span className="tm-hq-stat__value">
              <DigitRoll value={String(pendingApprovals.length)} />
            </span>
          </div>
          <div className="tm-hq-stat">
            <span className="tm-hq-stat__label">
              {activeTasks.length > 0 ? <ActivityShine>{t("crew.hq.workingNow")}</ActivityShine> : t("crew.hq.workingNow")}
            </span>
            <span className="tm-hq-stat__value">
              <DigitRoll value={String(activeTasks.length)} />
            </span>
          </div>
          <div className="tm-hq-stat">
            <span className="tm-hq-stat__label">{t("crew.hq.readyToShip")}</span>
            <span className="tm-hq-stat__value">
              <DigitRoll value={String(readyToShip.length)} />
            </span>
          </div>
          <div className="tm-hq-stat">
            <span className="tm-hq-stat__label">{t("crew.hq.spendToday")}</span>
            <span className="tm-hq-stat__value">
              <DigitRoll value={formatUsd(totalSpentToday)} />
            </span>
          </div>
        </div>

        {recentPlaybooks.length > 0 ? (
          <section className="tm-hq-panel" aria-label={t("crew.hq.playbookPipelines")}>
            <div className="tm-card__head">
              <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold">
                <Sparkles className="size-3.5 text-[var(--tm-accent-text)]" />
                {t("crew.hq.playbookPipelines")}
              </span>
              <span className="tm-chip">
                {t("crew.hq.runningCount", {
                  count: recentPlaybooks.filter((r) => r.status === "running").length,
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
                    <div className="mt-0.5 truncate text-[11px] text-content-muted">{run.goal}</div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {run.stages.map((st, idx) => {
                        const linkedTask = st.taskIds
                          .map((id) => state.tasks.find((t) => t.taskId === id))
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
                            onClick={() => onOpenTask(linkedTask.teammateId, linkedTask.taskId)}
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

        {pendingApprovals.length > 0 ? (
          <section className="flex flex-col gap-2" aria-label="Pending approvals">
            <div className="tm-section-label tm-section-label--needs px-0">
              <span>{t("crew.hq.needsApproval", { count: pendingApprovals.length })}</span>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              {pendingApprovals.map((item) => (
                <div key={`${item.session.id}:${item.block.approval?.requestId}`} className="min-w-0">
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

        <div className="grid gap-4 lg:grid-cols-2">
          <section className="tm-hq-panel" aria-label={t("crew.hq.workingNow")}>
            <div className="tm-card__head">
              <span className="text-[13px] font-semibold">{t("crew.hq.workingNow")}</span>
              <span className="tm-chip">{activeTasks.length}</span>
            </div>
            {activeTasks.length === 0 ? (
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
                          mood={task.state === "waiting" ? "waiting" : "working"}
                          seed={profile.id}
                          main={profile.kind === "main"}
                        />
                      ) : null}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[12.5px] font-medium text-content">
                            {task.title}
                          </span>
                          <span className={chip.className}>{chip.label}</span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-content-muted">
                          <span className="truncate">
                            {profile?.name ?? t("crew.common.teammate")} · {task.progress?.currentStep || t("crew.common.running")}
                          </span>
                          <LiveElapsedTimer
                            startedAt={task.progress?.startedAt ?? task.createdAt}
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
                          onClick={() => onOpenTask(task.teammateId, task.taskId)}
                        >
                          {t("crew.hq.inspect")}
                        </button>
                        <button
                          type="button"
                          className="tm-icon-btn"
                          title={t("crew.common.stopTask")}
                          aria-label={t("crew.common.stopNamed", { name: task.title })}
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

          <section className="tm-hq-panel" aria-label={t("crew.hq.readyToShip")}>
            <div className="tm-card__head">
              <span className="text-[13px] font-semibold">{t("crew.hq.readyToShipHeading")}</span>
              <span className="tm-chip tm-chip--done">{readyToShip.length}</span>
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
                          onClick={() => onOpenTask(task.teammateId, task.taskId)}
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
          <section className="tm-hq-panel" aria-label={t("crew.hq.spendAndReliability")}>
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
                const budget = evaluateBudgetStatus(spent, row?.dailyLimitUsd);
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
                      {row?.dailyLimitUsd ? ` / ${formatUsd(row.dailyLimitUsd)}` : ""}
                    </span>
                    {budget.status !== "ok" ? (
                      <span
                        className={`tm-chip ${budget.status === "exceeded" ? "tm-chip--bad" : "tm-chip--waiting"}`}
                      >
                        {budget.status === "exceeded" ? t("crew.hq.capHit") : "80%+"}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </section>

          <section className="tm-hq-panel" aria-label={t("crew.hq.activeWatches")}>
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
                          {profile?.name ?? t("crew.common.teammate")} · {w.schedule.type}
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

        <CrewFollowUpsPanel
          profiles={state.profiles}
          onJumpToTeammate={(id) => onOpenTeammate(id)}
        />
          </>
        ) : null}
      </div>

      {diffTask ? <TaskDiffModal task={diffTask} onClose={() => setDiffTask(null)} /> : null}
      {traceTask ? (
        <CrewTraceWaterfall
          title={traceTask.title}
          rootId={traceTask.taskId}
          spans={deriveTraceSpansFromSession(
            traceTask,
            traceTask.workerSessionId ? sessionById.get(traceTask.workerSessionId) : undefined,
          )}
          onClose={() => setTraceTask(null)}
        />
      ) : null}
    </section>
  );
}
