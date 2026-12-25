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
import { LiveElapsedTimer } from "./LiveElapsedTimer";
import { TaskDiffModal } from "./TaskDiffModal";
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
  const playbookRuns = usePlaybookRuns();
  const recentPlaybooks = useMemo(
    () => [...playbookRuns].reverse().slice(0, 4),
    [playbookRuns],
  );
  const [usage, setUsage] = useState<TeammateUsageSummary[]>([]);
  const [diffTask, setDiffTask] = useState<TeammateTask | null>(null);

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
      aria-label="Crew Mission Control"
      data-crew-hq
    >
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-6 py-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="m-0 text-[18px] font-semibold tracking-tight text-content">
              Mission Control
            </h1>
            <p className="m-0 mt-0.5 text-[12.5px] text-content-muted">
              Live status, unified approvals, ready PRs, and today’s spend across your {state.profiles.length} teammates.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {onOpenWarRoom ? (
              <button type="button" className="tm-btn tm-btn--sm" onClick={onOpenWarRoom}>
                <MessageSquare className="size-3.5" />
                #crew War Room
              </button>
            ) : null}
            {onOpenPlaybooks ? (
              <button
                type="button"
                className="tm-btn tm-btn--sm tm-btn--primary"
                onClick={onOpenPlaybooks}
              >
                <Sparkles className="size-3.5" />
                Run Playbook
              </button>
            ) : null}
          </div>
        </header>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="tm-hq-stat">
            <span className="tm-hq-stat__label">Needs you</span>
            <span className="tm-hq-stat__value">{pendingApprovals.length}</span>
          </div>
          <div className="tm-hq-stat">
            <span className="tm-hq-stat__label">Working now</span>
            <span className="tm-hq-stat__value">{activeTasks.length}</span>
          </div>
          <div className="tm-hq-stat">
            <span className="tm-hq-stat__label">Ready to ship</span>
            <span className="tm-hq-stat__value">{readyToShip.length}</span>
          </div>
          <div className="tm-hq-stat">
            <span className="tm-hq-stat__label">Spend today</span>
            <span className="tm-hq-stat__value">{formatUsd(totalSpentToday)}</span>
          </div>
        </div>

        {recentPlaybooks.length > 0 ? (
          <section className="tm-hq-panel" aria-label="Playbook runs">
            <div className="tm-card__head">
              <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold">
                <Sparkles className="size-3.5 text-[var(--tm-accent-text)]" />
                Playbook pipelines
              </span>
              <span className="tm-chip">
                {recentPlaybooks.filter((r) => r.status === "running").length} running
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
                      Stop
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
              <span>Needs your approval ({pendingApprovals.length})</span>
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
          <section className="tm-hq-panel" aria-label="Working now">
            <div className="tm-card__head">
              <span className="text-[13px] font-semibold">Working now</span>
              <span className="tm-chip">{activeTasks.length}</span>
            </div>
            {activeTasks.length === 0 ? (
              <p className="m-0 py-3 text-[12px] text-content-muted">
                All teammates are idle. Message any teammate or launch a playbook to start parallel work.
              </p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {activeTasks.map((task) => {
                  const profile = profileById.get(task.teammateId);
                  const chip = taskStateChip(task.state);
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
                            {profile?.name ?? "Teammate"} · {task.progress?.currentStep || "Running…"}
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
                          onClick={() => onOpenTask(task.teammateId, task.taskId)}
                        >
                          Inspect
                        </button>
                        <button
                          type="button"
                          className="tm-icon-btn"
                          title="Stop task"
                          aria-label={`Stop ${task.title}`}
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

          <section className="tm-hq-panel" aria-label="Ready to ship">
            <div className="tm-card__head">
              <span className="text-[13px] font-semibold">Ready to ship or review</span>
              <span className="tm-chip tm-chip--done">{readyToShip.length}</span>
            </div>
            {readyToShip.length === 0 ? (
              <p className="m-0 py-3 text-[12px] text-content-muted">
                Completed task branches and open PRs awaiting your review will appear here.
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
                          {profile?.name ?? "Teammate"}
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
                            Diff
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
                          Review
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
          <section className="tm-hq-panel" aria-label="Spend and reliability">
            <div className="tm-card__head">
              <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold">
                <Gauge className="size-3.5 text-content-muted" />
                Spend & reliability
              </span>
              <span className="tm-card__meta">
                {totalRuns > 0
                  ? `${Math.round((totalSucceeded / totalRuns) * 100)}% pass · avg ${formatDurationCompact(avgDur)}`
                  : "No tracked runs yet"}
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
                        {budget.status === "exceeded" ? "Cap hit" : "80%+"}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </section>

          <section className="tm-hq-panel" aria-label="Active watches">
            <div className="tm-card__head">
              <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold">
                <Clock className="size-3.5 text-content-muted" />
                Active watches
              </span>
              <span className="tm-chip">{activeWatches.length}</span>
            </div>
            {activeWatches.length === 0 ? (
              <p className="m-0 py-3 text-[12px] text-content-muted">
                No active watches. Add PR, CI, branch, file, or URL watches inside any teammate’s Edit sheet.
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
                          {profile?.name ?? "Teammate"} · {w.schedule.type}
                          {w.lastOutcome ? ` · ${w.lastOutcome}` : ""}
                        </div>
                      </div>
                      {profile ? (
                        <button
                          type="button"
                          className="tm-btn tm-btn--sm tm-btn--ghost"
                          onClick={() => onOpenTeammate(profile.id)}
                        >
                          Open
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>

      {diffTask ? <TaskDiffModal task={diffTask} onClose={() => setDiffTask(null)} /> : null}
    </section>
  );
}
