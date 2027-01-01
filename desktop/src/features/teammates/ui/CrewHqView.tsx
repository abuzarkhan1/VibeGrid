import { CrewCoordination } from "./CrewCoordination";
import { useEffect, useMemo, useRef, useState } from "react";
import type { UserQuestionReply } from "../../sessions/model/userQuestion";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "../styles/teammates.css";
import {
  ExternalLink,
  Gauge,
  MessageMultiple,
  Pause,
  Plus,
  Sparkles,
  Square,
} from "../../../shared/ui/icons";
import type { Block, Session } from "../../sessions/model/session";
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
import { DigitRoll } from "./CrewMotionKit";
import { CrewEmpty, CrewMenu, CrewRow, CrewSection, MateAvatar, StatusGlyph } from "./CrewKit";
import { QuestionCard } from "./QuestionCard";
import { LiveElapsedTimer } from "./LiveElapsedTimer";
import { TaskDiffModal } from "./TaskDiffModal";
import { CrewTraceWaterfall } from "./CrewTraceWaterfall";
import { CrewFollowUpsPanel } from "./CrewFollowUpsPanel";
import { CrewSharedTablesView } from "./CrewSharedTablesView";
import { CrewLibraryView } from "./CrewLibraryView";
import { CrewDashboardsView } from "./CrewDashboardsView";
import { deriveTraceSpansFromSession } from "../model/crewTrace";
import { useCrewText } from "../model/crewI18n";
import { queueReasonLabel } from "./TaskCard";
import { retryTeammateTask } from "../model/teammatesActions";
import { dailyBrief } from "../model/crewCoordination";
import { crewStatus } from "../model/crewStatus";

export { CREW_HQ_ID, CREW_WARROOM_ID } from "../model/crewIds";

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
  onQuestionReply,
  onOpenTeammate,
  onOpenTask,
  onOpenWarRoom,
  onOpenPlaybooks,
}: {
  readonly sessions: readonly Session[];
  readonly onSourceMessage?:(mate:string,block:string)=>void;
  readonly onQuestionReply?:
    | ((sessionId: string, requestId: number, reply: UserQuestionReply) => void)
    | undefined;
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
  const paused = state.tasks
    .filter((task) => task.state === "idle" && task.progress?.pausedAt)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const failed = dailyBrief(state.tasks, Date.now()).failed.filter(
    (task) =>
      !state.tasks.some(
        (next) =>
          next.taskId !== task.taskId &&
          next.teammateId === task.teammateId &&
          next.title === task.title &&
          next.createdAt >= task.updatedAt,
      ),
  );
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
  const spenders = state.profiles
    .map((profile) => ({
      profile,
      row: usage.find((u) => u.teammateId === profile.id),
    }))
    .filter(({ row }) => row && (row.spentTodayUsd > 0 || row.dailyLimitUsd));

  const [actionError, setActionError] = useState("");
  const [acting, setActing] = useState(false);
  const inFlight = useRef(false);
  const run = (work: () => Promise<unknown>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setActing(true);
    setActionError("");
    void work()
      .catch((e) => setActionError(e instanceof Error ? e.message : String(e)))
      .finally(() => {
        inFlight.current = false;
        setActing(false);
      });
  };
  const mateName = (id: string) =>
    profileById.get(id)?.name ?? t("crew.common.teammate");
  const open = (task: TeammateTask) => onOpenTask(task.teammateId, task.taskId);
  const quiet =
    !attentionCount &&
    !activeTasks.length &&
    !queued.length &&
    !paused.length &&
    !readyToShip.length &&
    !failed.length &&
    !recentPlaybooks.length;

  const pulse = [
    {
      target: "attention",
      status: "needs",
      label: t("crew.hq.needsYou"),
      value: String(attentionCount),
      zero: !attentionCount,
    },
    {
      target: "working",
      status: "working",
      label: t("crew.hq.workingNow"),
      value: String(activeTasks.length + queued.length),
      zero: !activeTasks.length && !queued.length,
    },
    {
      target: "review",
      status: "review",
      label: t("crew.hq.readyToShip"),
      value: String(readyToShip.length),
      zero: !readyToShip.length,
    },
    {
      target: "spend",
      status: null,
      label: t("crew.hq.spendToday"),
      value: formatUsd(totalSpentToday),
      zero: !totalSpentToday,
    },
  ] as const;

  return (
    <section
      className="tm-thread-pane flex min-w-0 flex-1 flex-col overflow-y-auto"
      aria-label={t("crew.hq.ariaLabel")}
      data-crew-hq
    >
      <div className="crew-page">
        <header className="crew-head">
          <h1>{t("crew.hq.title")}</h1>
          {state.watchesPaused ? (
            <div
              className="inline-flex items-center gap-1"
              role="status"
              data-watches-paused-pill
            >
              <span className="tm-chip tm-chip--waiting">
                {t("crew.hq.watchesPaused")}
              </span>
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
              className="tm-btn tm-btn--sm tm-btn--ghost"
              onClick={onOpenWarRoom}
            >
              <MessageMultiple className="size-3.5" />
              {t("crew.hq.warRoomBtn")}
            </button>
          ) : null}
          {onOpenPlaybooks ? (
            <button
              type="button"
              className="tm-btn tm-btn--sm tm-btn--ghost"
              onClick={onOpenPlaybooks}
            >
              <Sparkles className="size-3.5" />
              {t("crew.hq.runPlaybook")}
            </button>
          ) : null}
          <button
            type="button"
            className="tm-btn tm-btn--sm tm-btn--primary"
            onClick={() => draftCrewTask("")}
          >
            <Plus className="size-3.5" />
            {t("crew.hq.newTask")}
          </button>
        </header>

        <div className="crew-tabs" role="tablist" aria-label="Crew workspace apps">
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
              onClick={() => setHqView(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        {actionError ? <p role="alert">{actionError}</p> : null}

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
            <div className="crew-pulse">
              {pulse.map((item) => (
                <button
                  key={item.target}
                  type="button"
                  data-zero={item.zero}
                  disabled={item.zero && item.target !== "spend"}
                  onClick={() => jump(item.target)}
                >
                  {item.status ? <StatusGlyph status={item.status} /> : null}
                  <strong>
                    <DigitRoll value={item.value} />
                  </strong>
                  <span>{item.label}</span>
                </button>
              ))}
            </div>

            <div className="crew-desk">
              <div>
                {attentionCount ? (
                  <CrewSection
                    id="crew-hq-attention"
                    tone="needs"
                    title={
                      pendingApprovals.length === attentionCount
                        ? t("crew.hq.needsApproval", { count: attentionCount })
                        : t("crew.hq.needsYou")
                    }
                    count={
                      pendingApprovals.length === attentionCount
                        ? undefined
                        : attentionCount
                    }
                  >
                    {pendingApprovals.length || questions.length ? (
                      <div className="crew-section__cards">
                        {pendingApprovals.map((item) => (
                          <ApprovalCard
                            key={`${item.session.id}:${item.block.approval?.requestId}`}
                            sessionId={item.session.id}
                            block={item.block}
                            teammateId={item.profile.id}
                            teammateName={item.profile.name}
                            harness={item.session.harness}
                            elevated
                          />
                        ))}
                        {questions.map((p) => {
                          const prompt = sessionById.get(p.sessionId)?.pendingQuestion;
                          return prompt && onQuestionReply ? (
                            <div key={p.id} className="grid gap-1.5">
                              <button
                                type="button"
                                className="inline-flex items-center gap-2 text-left text-[12px] text-content-muted"
                                onClick={() => onOpenTeammate(p.id)}
                              >
                                <MateAvatar profile={p} size={20} />
                                {p.name}
                              </button>
                              <QuestionCard
                                key={prompt.requestId}
                                prompt={prompt}
                                elevated={false}
                                inline
                                onReply={(requestId, reply) =>
                                  onQuestionReply(p.sessionId, requestId, reply)
                                }
                              />
                            </div>
                          ) : null;
                        })}
                      </div>
                    ) : null}
                    <ul className="crew-rows">
                      {blocked.map((task) => (
                        <CrewRow
                          key={task.taskId}
                          tone="needs"
                          lead={
                            <MateAvatar
                              profile={profileById.get(task.teammateId)}
                              size={28}
                              mood="waiting"
                            />
                          }
                          title={task.progress?.attention || task.title}
                          onOpen={() => open(task)}
                          meta={
                            <>
                              <span>{mateName(task.teammateId)}</span>
                              {task.progress?.attention ? (
                                <span className="crew-clip">{task.title}</span>
                              ) : null}
                            </>
                          }
                          actions={
                            <button
                              type="button"
                              className="tm-btn tm-btn--sm tm-btn--primary"
                              onClick={() => open(task)}
                            >
                              {t("crew.hq.reply")}
                            </button>
                          }
                        />
                      ))}
                      {onQuestionReply
                        ? null
                        : questions.map((p) => (
                            <CrewRow
                              key={p.id}
                              tone="needs"
                              lead={<MateAvatar profile={p} size={28} mood="waiting" />}
                              title={
                                sessionById.get(p.sessionId)?.pendingQuestion
                                  ?.questions[0]?.prompt ?? p.name
                              }
                              meta={<span>{p.name}</span>}
                              onOpen={() => onOpenTeammate(p.id)}
                              actions={
                                <button
                                  type="button"
                                  className="tm-btn tm-btn--sm tm-btn--primary"
                                  onClick={() => onOpenTeammate(p.id)}
                                >
                                  {t("crew.hq.reply")}
                                </button>
                              }
                            />
                          ))}
                    </ul>
                  </CrewSection>
                ) : null}

                {failed.length ? (
                  <CrewSection title={t("crew.hq.failedToday")} count={failed.length}>
                    <ul className="crew-rows">
                      {failed.map((task) => (
                        <CrewRow
                          key={task.taskId}
                          lead={<StatusGlyph status="failed" />}
                          title={task.title}
                          onOpen={() => open(task)}
                          meta={
                            <>
                              <span>{mateName(task.teammateId)}</span>
                              {task.resultSummary ? (
                                <span className="crew-clip">{task.resultSummary}</span>
                              ) : null}
                            </>
                          }
                          actions={
                            <button
                              type="button"
                              className="tm-btn tm-btn--sm"
                              disabled={acting}
                              onClick={() => run(() => retryTeammateTask(task))}
                            >
                              {t("crew.task.retry")}
                            </button>
                          }
                        />
                      ))}
                    </ul>
                  </CrewSection>
                ) : null}

                {readyToShip.length ? (
                  <CrewSection
                    id="crew-hq-review"
                    title={t("crew.hq.readyToShipHeading")}
                    label={t("crew.hq.readyToShip")}
                    count={readyToShip.length}
                  >
                    <ul className="crew-rows">
                      {readyToShip.map((task) => {
                        const pr = task.progress?.pr;
                        return (
                          <CrewRow
                            key={task.taskId}
                            lead={<StatusGlyph status="review" />}
                            title={task.title}
                            onOpen={() => open(task)}
                            meta={
                              <>
                                <span>{mateName(task.teammateId)}</span>
                                <span className="crew-clip" title={task.branch}>
                                  {task.resultSummary || task.branch}
                                </span>
                              </>
                            }
                            actions={
                              <>
                                {pr ? (
                                  <a
                                    href={pr.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="tm-btn tm-btn--sm tm-btn--ghost"
                                  >
                                    PR #{pr.number}
                                    <ExternalLink className="size-3" />
                                  </a>
                                ) : null}
                                {task.branch ? (
                                  <button
                                    type="button"
                                    className="tm-btn tm-btn--sm tm-btn--ghost"
                                    onClick={() => setDiffTask(task)}
                                  >
                                    {t("crew.common.diff")}
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  className="tm-btn tm-btn--sm"
                                  onClick={() => open(task)}
                                >
                                  {t("crew.common.review")}
                                </button>
                              </>
                            }
                          />
                        );
                      })}
                    </ul>
                  </CrewSection>
                ) : null}

                {activeTasks.length || queued.length ? (
                  <CrewSection
                    id="crew-hq-working"
                    title={t("crew.hq.workingNow")}
                    count={activeTasks.length + queued.length}
                  >
                    <ul className="crew-rows">
                      {[...activeTasks, ...queued].map((task) => {
                        const waiting = task.state === "queued";
                        return (
                          <CrewRow
                            key={task.taskId}
                            lead={<StatusGlyph status={crewStatus(task)} />}
                            title={task.title}
                            onOpen={() => open(task)}
                            meta={
                              <>
                                <span>{mateName(task.teammateId)}</span>
                                <span className="crew-clip">
                                  {waiting
                                    ? queueReasonLabel(task.queueReason, t) ||
                                      t("crew.task.state.queued")
                                    : task.progress?.currentStep ||
                                      t("crew.common.running")}
                                </span>
                                {waiting ? null : (
                                  <span>
                                    <LiveElapsedTimer
                                      startedAt={
                                        task.progress?.startedAt ?? task.createdAt
                                      }
                                      active
                                    />
                                  </span>
                                )}
                              </>
                            }
                            actions={
                              <CrewMenu
                                label={`${task.title} actions`}
                                items={[
                                  ...(waiting
                                    ? []
                                    : [
                                        {
                                          label: t("crew.hq.trace"),
                                          icon: <Gauge className="size-3.5" />,
                                          onSelect: () => setTraceTask(task),
                                        },
                                      ]),
                                  {
                                    label: t("crew.hq.pause"),
                                    icon: <Pause className="size-3.5" />,
                                    disabled: acting,
                                    onSelect: () => run(() => controlTask(task, "pause")),
                                  },
                                  {
                                    label: t("crew.common.stopTask"),
                                    icon: <Square className="size-3.5" />,
                                    danger: true,
                                    disabled: acting,
                                    onSelect: () => run(() => controlTask(task, "stop")),
                                  },
                                ]}
                              />
                            }
                          />
                        );
                      })}
                    </ul>
                  </CrewSection>
                ) : null}

                {paused.length ? (
                  <CrewSection title={t("crew.hq.paused")} count={paused.length}>
                    <ul className="crew-rows">
                      {paused.map((task) => (
                        <CrewRow
                          key={task.taskId}
                          lead={<StatusGlyph status="paused" />}
                          title={task.title}
                          onOpen={() => open(task)}
                          meta={<span>{mateName(task.teammateId)}</span>}
                          actions={
                            <button
                              type="button"
                              className="tm-btn tm-btn--sm"
                              disabled={
                                acting ||
                                sessions.some(
                                  (s) => s.id === task.workerSessionId && s.busy,
                                )
                              }
                              onClick={() => run(() => controlTask(task, "resume"))}
                            >
                              {t("crew.hq.resumeWatches")}
                            </button>
                          }
                        />
                      ))}
                    </ul>
                  </CrewSection>
                ) : null}

                {recentPlaybooks.length > 0 ? (
                  <CrewSection
                    title={t("crew.hq.playbookPipelines")}
                    aside={t("crew.hq.runningCount", {
                      count: recentPlaybooks.filter((r) => r.status === "running").length,
                    })}
                  >
                    {recentPlaybooks.map((playbook) => (
                      <div key={playbook.runId} className="tm-hq-row flex-wrap">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <StatusGlyph
                              status={
                                playbook.status === "running"
                                  ? "working"
                                  : playbook.status === "completed"
                                    ? "done"
                                    : playbook.status === "failed"
                                      ? "failed"
                                      : "cancelled"
                              }
                              label={playbook.status}
                            />
                            <span className="truncate font-medium">
                              {playbook.playbookName}
                            </span>
                          </div>
                          <div className="mt-0.5 truncate text-[12px] text-content-muted">
                            {playbook.goal}
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            {playbook.stages.map((st, idx) => {
                              if (
                                playbook.status === "running" &&
                                playbook.nodeStates?.[st.stageId] === "waiting"
                              )
                                return (
                                  <button
                                    key={st.stageId}
                                    type="button"
                                    className="tm-btn tm-btn--primary tm-btn--sm"
                                    onClick={() =>
                                      approvePlaybookGate(playbook.runId, st.stageId)
                                    }
                                  >
                                    Approve · {st.label}
                                  </button>
                                );
                              if (playbook.nodeStates?.[st.stageId] === "skipped")
                                return (
                                  <span key={st.stageId} className="tm-chip">
                                    {st.label} · Skipped
                                  </span>
                                );
                              const linkedTask = st.taskIds
                                .map((id) => state.tasks.find((row) => row.taskId === id))
                                .find((row) => row !== undefined);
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
                                  onClick={() => open(linkedTask)}
                                >
                                  {idx + 1}. {st.label}
                                </button>
                              ) : (
                                <span key={st.stageId} className={chipCls}>
                                  {idx + 1}. {st.label}
                                </span>
                              );
                            })}
                          </div>
                        </div>
                        {playbook.status === "running" ? (
                          <button
                            type="button"
                            className="tm-btn tm-btn--sm tm-btn--ghost"
                            onClick={() => stopPlaybookRun(playbook.runId)}
                          >
                            {t("crew.common.stop")}
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </CrewSection>
                ) : null}

                {quiet ? (
                  <CrewEmpty
                    title={t("crew.hq.quietTitle")}
                    body={t("crew.hq.quietBody")}
                  >
                    <button
                      type="button"
                      className="tm-btn tm-btn--primary"
                      onClick={() => draftCrewTask("")}
                    >
                      {t("crew.hq.newTask")}
                    </button>
                    {onOpenPlaybooks ? (
                      <button type="button" className="tm-btn" onClick={onOpenPlaybooks}>
                        {t("crew.hq.runPlaybook")}
                      </button>
                    ) : null}
                  </CrewEmpty>
                ) : null}
              </div>

              <div>
                <CrewCoordination sessions={sessions} usage={usage} summary />
                <CrewSection
                  id="crew-hq-spend"
                  title={t("crew.hq.spendAndReliability")}
                  aside={
                    totalRuns > 0
                      ? t("crew.hq.passAvg", {
                          pct: Math.round((totalSucceeded / totalRuns) * 100),
                          dur: formatDurationCompact(avgDur),
                        })
                      : undefined
                  }
                >
                  {spenders.length ? (
                    <ul className="crew-ledger">
                      {spenders.map(({ profile, row }) => {
                        const spent = row?.spentTodayUsd ?? 0;
                        const budget = evaluateBudgetStatus(spent, row?.dailyLimitUsd);
                        return (
                          <li key={profile.id}>
                            <button
                              type="button"
                              onClick={() => onOpenTeammate(profile.id)}
                            >
                              <MateAvatar profile={profile} size={20} />
                              <span className="truncate">{profile.name}</span>
                              {budget.status !== "ok" ? (
                                <span
                                  className={`tm-chip ${budget.status === "exceeded" ? "tm-chip--bad" : "tm-chip--waiting"}`}
                                >
                                  {budget.status === "exceeded"
                                    ? t("crew.hq.capHit")
                                    : "80%+"}
                                </span>
                              ) : null}
                              <span className="crew-ledger__value">
                                {formatUsd(spent)}
                                {row?.dailyLimitUsd
                                  ? ` / ${formatUsd(row.dailyLimitUsd)}`
                                  : ""}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="crew-section__note">{t("crew.hq.noTrackedRuns")}</p>
                  )}
                </CrewSection>

                <CrewSection
                  title={t("crew.hq.activeWatches")}
                  count={activeWatches.length || undefined}
                >
                  {activeWatches.length ? (
                    <ul className="crew-ledger">
                      {activeWatches.map((w) => (
                        <li key={w.watchId}>
                          <button
                            type="button"
                            onClick={() => onOpenTeammate(w.teammateId)}
                          >
                            <MateAvatar
                              profile={profileById.get(w.teammateId)}
                              size={20}
                            />
                            <span className="min-w-0">
                              <span className="block truncate">{w.title}</span>
                              <small>
                                {w.schedule.type}
                                {w.lastOutcome ? ` · ${w.lastOutcome}` : ""}
                              </small>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="crew-section__note">{t("crew.hq.emptyWatches")}</p>
                  )}
                </CrewSection>
              </div>
            </div>

            <CrewFollowUpsPanel
              onOpenTask={(mate, source) => {
                const block = source.startsWith("message:")
                  ? source.slice(8)
                  : state.tasks.find((row) => row.taskId === source)?.sourceMessageId;
                if (block && onSourceMessage) onSourceMessage(mate, block);
                else onOpenTask(mate, source);
              }}
              profiles={state.profiles}
              onJumpToTeammate={(id) => onOpenTeammate(id)}
            />
            <CrewPreferences />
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
