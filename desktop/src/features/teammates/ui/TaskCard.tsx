import {CrewBlockCard} from "./CrewBlockCard";
import { useEffect, useMemo, useState } from "react";
import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import "../styles/teammates.css";
import { Modal } from "../../../shared/ui/Modal";
import { FileDiff, RotateCcw, Trash2 } from "../../../shared/ui/icons";
import { Popover } from "../../../shared/ui/Popover";
import type { Session } from "../../sessions/model/session";
import type { MascotShape, TeammateTask, TeammateTaskState } from "../model/types";
import { Mascot } from "../kit/Mascot";
import { stepSourceFromBlock, stepWords } from "../model/stepWords";
import { formatRelativeTime } from "../model/teammateThread.logic";
import { ApprovalCard } from "./ApprovalCard";
import { BridgeSendMenu } from "./BridgeSendMenu";
import { LiveElapsedTimer } from "./LiveElapsedTimer";
import { TaskDiffModal, type TaskDiffSummary } from "./TaskDiffModal";
import { retryTeammateTask, upsertTeammateTask } from "../model/teammatesActions";
import { cleanTaskWorktree } from "../model/worktreeLifecycle";
import { getTeammateTurnBridge } from "../model/teammateTurnBridge";
import { waitReasonLabelKey } from "../model/crewChannels";
import { translateCrew, useCrewText, type CrewMessageKey } from "../model/crewI18n";

const diffStatCache = new Map<string, { files: number; add: number; del: number }>();

export function taskStateChip(
  state: TeammateTaskState,
  translate: (key: CrewMessageKey) => string = translateCrew,
): { label: string; className: string } {
  switch (state) {
    case "queued":
      return { label: translate("crew.task.state.queued"), className: "tm-chip tm-chip--waiting" };
    case "starting":
      return { label: translate("crew.task.state.starting"), className: "tm-chip tm-chip--working" };
    case "working":
      return { label: translate("crew.task.state.working"), className: "tm-chip tm-chip--working" };
    case "waiting":
      return { label: translate("crew.task.state.waiting"), className: "tm-chip tm-chip--waiting" };
    case "completed":
      return { label: translate("crew.task.state.completed"), className: "tm-chip tm-chip--done" };
    case "failed":
      return { label: translate("crew.task.state.failed"), className: "tm-chip tm-chip--bad" };
    case "idle":
      return { label: translate("crew.task.state.idle"), className: "tm-chip" };
    case "cancelled":
      return { label: translate("crew.task.state.cancelled"), className: "tm-chip" };
  }
}

export function queueReasonLabel(
  reason: string | undefined,
  translate: (key: CrewMessageKey) => string = translateCrew,
): string | null {
  switch (reason) {
    case "waiting-slot":
      return translate("crew.task.queue.waitingSlot");
    case "resume-teammate":
      return translate("crew.task.queue.resumeTeammate");
    case "link-project":
      return translate("crew.task.queue.linkProject");
    case "browser-lock":
    case "worktree-lock":
    case "concurrency-cap":
    case "rate-limit":
    case "teammate-busy": {
      const label = translate(waitReasonLabelKey(reason));
      return label.charAt(0).toUpperCase() + label.slice(1);
    }
    default:
      return reason ? reason : null;
  }
}

type StepItem = { id: string; text: string; done: boolean };

function stepsFromTask(task: TeammateTask, workerSession?: Session): StepItem[] {
  const progressSteps = task.progress?.steps ?? [];
  if (progressSteps.length > 0) {
    return progressSteps.map((step, index) => ({
      id: step.id ?? `p-${index}`,
      text: step.text,
      done: step.done ?? false,
    }));
  }
  if (!workerSession) return [];
  const out: StepItem[] = [];
  for (const block of workerSession.blocks) {
    if (block.role !== "tool" || !block.tool) continue;
    const text = stepWords(stepSourceFromBlock(block));
    if (!text) continue;
    const status = block.tool.status?.toLowerCase();
    out.push({
      id: block.id,
      text,
      done: status !== "running" && status !== "pending" && status !== "in_progress",
    });
  }
  return out.slice(-24);
}

export function TaskCard({
  task,
  workerSession,
  teammateName,
  teammateShape,
  teammateColor,
  onOpen,
  onRetry,
  elevated = false,
}: {
  readonly task: TeammateTask;
  readonly workerSession?: Session | undefined;
  readonly teammateName: string;
  readonly teammateShape: MascotShape;
  readonly teammateColor: string;
  readonly onOpen: (taskId: string) => void;
  readonly onRetry?: ((task: TeammateTask, hint?: string) => void | Promise<unknown>) | undefined;
  readonly elevated?: boolean | undefined;
}) {
  const { t } = useCrewText();
  const [stopping, setStopping] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryAnchor, setRetryAnchor] = useState<HTMLElement | null>(null);
  const [retryHint, setRetryHint] = useState("");
  const [diffOpen, setDiffOpen] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [zoomProof, setZoomProof] = useState<{ label: string; src: string; kind: string } | null>(null);
  const diffCacheKey = `${task.taskId}:${task.updatedAt}`;
  const [diffStat, setDiffStat] = useState<{ files: number; add: number; del: number } | null>(
    () => diffStatCache.get(diffCacheKey) ?? null,
  );

  useEffect(() => {
    if (!isTauri() || !task.branch || task.state !== "completed") return;
    const cached = diffStatCache.get(diffCacheKey);
    if (cached) {
      setDiffStat(cached);
      return;
    }
    let cancelled = false;
    void invoke<TaskDiffSummary>("teammates_task_diff_summary", { taskId: task.taskId })
      .then((res) => {
        if (cancelled || !res || !Array.isArray(res.files)) return;
        const next = {
          files: res.files.length,
          add: res.totalAdditions,
          del: res.totalDeletions,
        };
        diffStatCache.set(diffCacheKey, next);
        setDiffStat(next);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [task.taskId, task.branch, task.state, diffCacheKey]);
  const active =
    task.state === "queued" ||
    task.state === "starting" ||
    task.state === "working" ||
    task.state === "waiting";
  const chip = taskStateChip(task.state, t);
  const steps = useMemo(
    () => stepsFromTask(task, workerSession),
    [task.progress, workerSession?.blocks, task.state],
  );
  const pendingApproval = useMemo(
    () => workerSession?.blocks.find((b) => b.approval && !b.approval.decided),
    [workerSession?.blocks],
  );
  const mood =
    task.state === "working" || task.state === "starting"
      ? "working"
      : task.state === "waiting"
        ? "waiting"
        : task.state === "completed"
          ? "done"
            : "idle";
  const startedAt = task.progress?.startedAt ?? task.createdAt;
  const visibleSteps = steps.slice(-6);
  const earlierCount = Math.max(0, steps.length - visibleSteps.length);
  const currentStep =
    task.progress?.currentStep ||
    steps.find((s) => !s.done)?.text ||
    (task.state === "queued" ? queueReasonLabel(task.queueReason, t) : null);
  const pr = task.progress?.pr;
  const queueNote = task.state === "queued" ? queueReasonLabel(task.queueReason, t) : null;
  const canRetry = task.state === "failed" || task.state === "cancelled";
  const canInspectDiff = Boolean(task.branch && (task.state === "completed" || task.state === "failed" || task.state === "working"));
  const canCleanWorktree = Boolean(
    task.worktreeCwd &&
      !task.progress?.worktreeCleanedAt &&
      (task.progress?.appliedLocalAt || pr?.state === "merged" || task.state === "cancelled"),
  );

  const runRetry = async (hint?: string) => {
    if (retrying) return;
    setRetrying(true);
    setRetryAnchor(null);
    try {
      if (onRetry) await onRetry(task, hint);
      else await retryTeammateTask(task, hint);
      setRetryHint("");
    } finally {
      setRetrying(false);
    }
  };

  const runCleanWorktree = async () => {
    if (cleaning) return;
    setCleaning(true);
    try {
      await cleanTaskWorktree(task, task.state === "cancelled");
    } finally {
      setCleaning(false);
    }
  };

  const stopTask = async () => {
    if (stopping) return;
    setStopping(true);
    try {
      if (task.workerSessionId) {
        getTeammateTurnBridge()?.stop(task.workerSessionId);
      }
      await upsertTeammateTask({
        ...task,
        state: "cancelled",
        stoppedByUser: true,
        progress: { ...(task.progress ?? {}), endedAt: Date.now() },
        updatedAt: Date.now(),
      });
    } finally {
      setStopping(false);
    }
  };

  return (
    <div className="my-2" data-task-card={task.taskId}>
    <CrewBlockCard icon={active?"◷":task.state==="completed"?"✓":task.state==="failed"?"!":"–"} title={chip.label} elevated={!!elevated} tone={task.state==="failed"?"danger":active?"accent":"neutral"}>
      <button
        type="button"
        className="tm-card__head w-full text-left"
        onClick={() => onOpen(task.taskId)}
        aria-label={t("crew.task.openTask", { title: task.title })}
      >
        <Mascot
          shape={teammateShape}
          color={teammateColor}
          size="card"
          mood={mood}
          seed={task.teammateId}
        />
        <span className="tm-card__title min-w-0 flex-1">
          <span className="tm-card__title-text block truncate">{task.title}</span>
          <span className="tm-card__meta">
            {teammateName} · {formatRelativeTime(task.updatedAt)}
            {pr ? ` · PR #${pr.number}` : ""}
          </span>
        </span>
        <span className={chip.className}>{chip.label}</span>
      </button>

      {active ? (
        <div className="tm-card__live-step">
          <span className={`tm-dot ${task.state === "waiting" ? "tm-dot--waiting" : "tm-dot--working tm-dot--pulse"}`} />
          <span className="min-w-0 flex-1 truncate">{currentStep || chip.label}</span>
          <LiveElapsedTimer startedAt={startedAt} active={task.state !== "queued"} />
          {steps.length > 0 ? <span className="tm-card__meta tabular-nums">{steps.filter((s) => s.done).length}/{steps.length}</span> : null}
        </div>
      ) : null}

      {queueNote ? <div className="tm-card__meta">{queueNote}</div> : null}

      {task.state === "waiting" || pendingApproval ? (
        pendingApproval && workerSession ? (
          <div>
            <ApprovalCard
              sessionId={workerSession.id}
              block={pendingApproval}
              teammateId={task.teammateId}
              teammateName={teammateName}
              harness={workerSession.harness}
              elevated
            />
          </div>
        ) : (
          <div className="text-[12px] text-[var(--color-state-waiting-fg)]">
            {task.progress?.attention || t("crew.task.waitingAnswer")}
          </div>
        )
      ) : null}

      {visibleSteps.length > 0 ? (
        <ul className="tm-card__steps">
          {earlierCount > 0 ? (
            <li className="tm-card__meta">{t("crew.task.earlierSteps", { count: earlierCount })}</li>
          ) : null}
          {visibleSteps.map((step) => (
            <li key={step.id} className={`tm-card__step ${step.done ? "opacity-75" : ""}`}>
              <span aria-hidden="true" className="w-4 shrink-0 text-center">
                {step.done ? "✓" : "·"}
              </span>
              <span className="min-w-0 flex-1 truncate">{step.text}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {task.resultSummary ? (
        <p className="tm-card__summary line-clamp-3">{task.resultSummary}</p>
      ) : null}

      {task.progress?.visualProof && task.progress.visualProof.length > 0 ? (
        <div className="flex flex-wrap gap-2" aria-label={t("crew.task.visualProofAria")}>
          {task.progress.visualProof.map((item) => {
            const src = convertFileSrc(item.path);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setZoomProof({ label: item.label, src, kind: item.kind })}
                className="group relative overflow-hidden rounded-xl border border-[var(--tm-border)] bg-content/5 transition-transform hover:scale-[1.02]"
                title={item.label}
              >
                <img
                  src={src}
                  alt={item.label}
                  className="h-20 w-28 object-cover"
                />
                <span className="absolute bottom-1 left-1 rounded bg-black/65 px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-white">
                  {item.kind}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="tm-card__foot">
        <div className="flex flex-wrap items-center gap-1.5">
          {active ? (
            <button
              type="button"
              className="tm-btn tm-btn--sm tm-btn--ghost"
              disabled={stopping}
              onClick={() => void stopTask()}
            >
              {t("crew.common.stop")}
            </button>
          ) : null}
          {canRetry ? (
            <>
              <button
                type="button"
                aria-label={t("crew.task.retryAria")}
                className="tm-btn tm-btn--sm tm-btn--primary"
                disabled={retrying}
                onClick={() => void runRetry()}
              >
                <RotateCcw className="size-3" />
                {retrying ? t("crew.task.retrying") : t("crew.task.retry")}
              </button>
              <button
                type="button"
                aria-label={t("crew.task.retryWithNoteAria")}
                className="tm-btn tm-btn--sm tm-btn--ghost"
                disabled={retrying}
                onClick={(e) => setRetryAnchor(retryAnchor ? null : e.currentTarget)}
              >
                {t("crew.task.withNote")}
              </button>
            </>
          ) : null}
          {canInspectDiff ? (
            <button
              type="button"
              aria-label={t("crew.task.diffAria")}
              className="tm-btn tm-btn--sm tm-btn--ghost"
              onClick={() => setDiffOpen(true)}
            >
              <FileDiff className="size-3" />
              <span>{t("crew.common.diff")}</span>
              {diffStat && diffStat.files > 0 ? (
                <span className="ml-0.5 font-mono text-[10.5px] tabular-nums">
                  <span className="text-[var(--color-diff-add-fg)]">+{diffStat.add}</span>{" "}
                  <span className="text-[var(--color-diff-del-fg)]">-{diffStat.del}</span>
                  <span className="text-content-muted"> · {diffStat.files}f</span>
                </span>
              ) : null}
            </button>
          ) : null}
          {canCleanWorktree ? (
            <button
              type="button"
              aria-label={t("crew.task.cleanWorktreeAria")}
              className="tm-btn tm-btn--sm tm-btn--ghost"
              disabled={cleaning}
              onClick={() => void runCleanWorktree()}
            >
              <Trash2 className="size-3" />
              {cleaning ? t("crew.task.cleaning") : t("crew.task.cleanWorktree")}
            </button>
          ) : null}
          {pr ? (
            <a
              href={pr.url}
              target="_blank"
              rel="noreferrer"
              className="tm-btn tm-btn--sm tm-btn--ghost"
              onClick={(e) => e.stopPropagation()}
            >
              PR #{pr.number}
            </a>
          ) : null}
          <BridgeSendMenu task={task} />
        </div>
        <button
          type="button"
          className="tm-btn tm-btn--sm tm-btn--ghost"
          onClick={() => onOpen(task.taskId)}
        >
          {t("crew.task.openArrow")}
        </button>
      </div>
      {retryAnchor ? (
        <Popover anchor={retryAnchor} onDismiss={() => setRetryAnchor(null)} width={280}>
          <div className="tm flex flex-col gap-2.5 p-3">
            <label htmlFor={`tm-retry-hint-${task.taskId}`} className="tm-field-label">
              {t("crew.task.retryGuidance")}
            </label>
            <textarea
              id={`tm-retry-hint-${task.taskId}`}
              className="tm-textarea min-h-[68px]"
              rows={2}
              placeholder={t("crew.task.retryPlaceholder")}
              value={retryHint}
              onChange={(e) => setRetryHint(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <button type="button" className="tm-btn tm-btn--sm tm-btn--ghost" onClick={() => setRetryAnchor(null)}>
                {t("crew.common.cancel")}
              </button>
              <button
                type="button"
                className="tm-btn tm-btn--sm tm-btn--primary"
                disabled={retrying}
                onClick={() => void runRetry(retryHint)}
              >
                {t("crew.task.retryNow")}
              </button>
            </div>
          </div>
        </Popover>
      ) : null}
      {diffOpen ? <TaskDiffModal task={task} onClose={() => setDiffOpen(false)} /> : null}
      {zoomProof ? (
        <Modal
          title={t("crew.task.visualProofTitle", { label: zoomProof.label })}
          size="lg"
          onClose={() => setZoomProof(null)}
        >
          <div className="tm flex flex-col items-center gap-3 px-5 pb-5 pt-1">
            <img
              src={zoomProof.src}
              alt={zoomProof.label}
              className="max-h-[70vh] max-w-full rounded-xl border border-[var(--tm-border)] object-contain"
            />
          </div>
        </Modal>
      ) : null}
    </CrewBlockCard>
    </div>
  );
}
