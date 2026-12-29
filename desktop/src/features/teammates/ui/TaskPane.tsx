import {CrewTaskHistory} from "./CrewTaskHistory";
import { useEffect, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import "../styles/teammates.css";
import { ExternalLink, FileDiff, RotateCcw, X } from "../../../shared/ui/icons";
import { Modal } from "../../../shared/ui/Modal";
import { SessionPane, type SessionPaneProps } from "../../sessions/ui/SessionPane";
import type { Session } from "../../sessions/model/session";
import type { TeammateProfile, TeammateTask } from "../model/types";
import { Mascot } from "../kit/Mascot";
import { taskStateChip } from "./TaskCard";
import { ApprovalCard } from "./ApprovalCard";
import { BridgeSendMenu } from "./BridgeSendMenu";
import { CrewHoldButton } from "./CrewHoldButton";
import { ProofCard } from "./ProofCard";
import { TaskDiffModal } from "./TaskDiffModal";
import { CrewTraceWaterfall } from "./CrewTraceWaterfall";
import { deriveTraceSpansFromSession } from "../model/crewTrace";
import { retryTeammateTask } from "../model/teammatesActions";
import { cleanTaskWorktree } from "../model/worktreeLifecycle";
import { useTeammatesState } from "../model/teammatesStore";
import { getTeammateTurnBridge } from "../model/teammateTurnBridge";

type ApplyLocalResult = {
  merged: boolean;
  conflicts?: string[];
  message?: string;
};

export function ApplyLocalRow({
  task,
  onApplied,
}: {
  readonly task: TeammateTask;
  readonly onApplied?: () => void;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ApplyLocalResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const apply = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await invoke<ApplyLocalResult>("teammates_apply_local", { taskId: task.taskId });
      setResult(res);
      if (res.merged) {
        setConfirmOpen(false);
        onApplied?.();
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="px-3 pb-2">
      <div className="tm-card tm-card--panel flex items-center justify-between gap-2 px-3 py-2">
        <div className="min-w-0 flex-1">
          <div className="text-[12px] font-medium text-content">Apply to project</div>
          <div className="truncate text-[11px] text-content-muted">
            Merge branch {task.branch || "task branch"} into {task.targetProjectCwd}
          </div>
        </div>
        <button
          type="button"
          className="tm-btn tm-btn--sm tm-btn--primary"
          disabled={!task.branch || busy}
          onClick={() => {
            setResult(null);
            setError(null);
            setConfirmOpen(true);
          }}
        >
          Apply to project
        </button>
      </div>
      {result && !result.merged ? (
        <div className="tm-banner mt-1.5 text-[12px]" role="status">
          {result.conflicts?.length
            ? `Merge conflicts in: ${result.conflicts.join(", ")}`
            : result.message || "Could not apply cleanly."}
        </div>
      ) : null}
      {error ? (
        <div className="tm-banner mt-1.5 text-[12px]" role="alert">
          {error}
        </div>
      ) : null}

      {confirmOpen ? (
        <Modal
          title="Apply task branch locally?"
          description="Checks that your local checkout is clean and merges with git merge --no-edit."
          size="sm"
          onClose={() => setConfirmOpen(false)}
        >
          <div className="tm flex flex-col gap-4 px-5 pb-5 pt-1 text-[13px] leading-relaxed">
            <p className="m-0 text-content-muted">
              Merge <code>{task.branch}</code> into the checkout at <code>{task.targetProjectCwd}</code>? If git reports conflicts, VibeGrid runs <code>git merge --abort</code> and lists the conflicting files.
            </p>
            <div className="tm-card__actions justify-end">
              <button type="button" className="tm-btn tm-btn--sm tm-btn--ghost" onClick={() => setConfirmOpen(false)}>
                Cancel
              </button>
              <button type="button" className="tm-btn tm-btn--sm tm-btn--primary" disabled={busy} onClick={() => void apply()}>
                {busy ? "Applying…" : "Apply merge"}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

export function TaskPane({
  task,
  profile,
  session,
  sessionPaneProps,
  onClose,
  onOpenInWorkspace,
}: {
  readonly task: TeammateTask;
  readonly profile: TeammateProfile;
  readonly session: Session | undefined;
  readonly sessionPaneProps: Omit<SessionPaneProps, "session" | "visible" | "focused" | "inSplit">;
  readonly onClose: () => void;
  readonly onOpenInWorkspace: (sessionId: string) => void;
}) {
  const state = useTeammatesState();
  const chip = taskStateChip(task.state);
  const pendingApproval = session?.blocks.find((b) => b.approval && !b.approval.decided);
  const pr = task.progress?.pr;
  const [workerError,setWorkerError]=useState("");
  const [attempt,reconnect]=useState(0);
  const [diffOpen, setDiffOpen] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [zoomProof, setZoomProof] = useState<{ label: string; src: string; kind: string } | null>(null);
  const canRetry = task.state === "failed" || task.state === "cancelled";
  const canCleanWorktree = Boolean(
    task.worktreeCwd &&
      !task.progress?.worktreeCleanedAt &&
      (task.progress?.appliedLocalAt || pr?.state === "merged" || task.state === "cancelled"),
  );

  useEffect(() => {
    if(session || !(task.workerSessionId || task.state==="starting" || task.state==="working"))return;
    let disposed=false;
    const bridge=getTeammateTurnBridge();
    setWorkerError("");
    if(!bridge)setWorkerError("Worker disconnected.");
    else void bridge.ensureWorkerSession(task,profile).catch(err=>{if(!disposed)setWorkerError(String(err))});
    return ()=>{disposed=true};
  },[task.taskId,task.workerSessionId,task.state,session?.id,attempt]);

  return (
    <aside className="tm-task-pane flex h-full flex-col" data-task-pane={task.taskId} aria-label={`Task ${task.title}`}>
      <div className="tm-task-pane__head">
        <Mascot
          shape={profile.mascot.shape}
          color={profile.mascot.color}
          size={22}
          mood={task.state === "working" || task.state === "starting" ? "working" : task.state === "waiting" ? "waiting" : task.state === "completed" ? "done" : "idle"}
          seed={task.teammateId}
        />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold text-content">{task.title}</div>
          <div className="flex items-center gap-2 text-[11px] text-content-muted">
            <span className={chip.className}>{chip.label}</span>
            {task.branch ? <code className="truncate">{task.branch}</code> : null}
          </div>
        </div>
        {task.branch ? (
          <button
            type="button"
            className="tm-btn tm-btn--sm tm-btn--ghost inline-flex items-center gap-1"
            onClick={() => setDiffOpen(true)}
          >
            <FileDiff className="size-3" />
            Diff
          </button>
        ) : null}
        <button
          type="button"
          className="tm-btn tm-btn--sm tm-btn--ghost"
          onClick={() => setTraceOpen(true)}
        >
          Trace
        </button>
        {canRetry ? (
          <button
            type="button"
            className="tm-btn tm-btn--sm tm-btn--primary inline-flex items-center gap-1"
            disabled={retrying}
            onClick={() => {
              setRetrying(true);
              void retryTeammateTask(task).catch(err=>setWorkerError(String(err))).finally(() => setRetrying(false));
            }}
          >
            <RotateCcw className="size-3" />
            {retrying ? "Retrying…" : "Retry"}
          </button>
        ) : null}
        {canCleanWorktree ? (
          <CrewHoldButton
            label={cleaning ? "Cleaning…" : "Hold to clean"}
            holdingLabel="Cleaning…"
            disabled={cleaning}
            className="tm-btn--ghost"
            onConfirm={() => {
              setCleaning(true);
              void cleanTaskWorktree(task, task.state === "cancelled")
                .catch(() => {})
                .finally(() => setCleaning(false));
            }}
          />
        ) : null}
        {pr ? (
          <a href={pr.url} target="_blank" rel="noreferrer" className="tm-btn tm-btn--sm tm-btn--ghost inline-flex items-center gap-1">
            PR #{pr.number}
            <ExternalLink className="size-3" />
          </a>
        ) : null}
        <BridgeSendMenu task={task} />
        {task.workerSessionId ? (
          <button
            type="button"
            className="tm-btn tm-btn--sm tm-btn--ghost"
            onClick={() => onOpenInWorkspace(task.workerSessionId!)}
          >
            Open thread
          </button>
        ) : null}
        <button type="button" className="tm-icon-btn" title="Close task pane" aria-label="Close task pane" onClick={onClose}>
          <X className="size-4" />
        </button>
      </div>

      {workerError && <div className="tm-task-pane__banner" role="alert">{workerError} <button className="tm-btn" onClick={()=>{setWorkerError("");reconnect(n=>n+1)}}>Reconnect</button></div>}
      <CrewTaskHistory key={task.taskId} task={task}/>
      {task.queueReason && task.state === "queued" ? (
        <div className="tm-task-pane__banner">Queued: {task.queueReason}</div>
      ) : null}
      {task.resultSummary ? (
        <div className="tm-task-pane__banner whitespace-pre-wrap">{task.resultSummary}</div>
      ) : null}
      {task.progress?.visualProof && task.progress.visualProof.length > 0 ? (
        <div className="tm-task-pane__banner flex flex-wrap items-center gap-2" aria-label="Task visual proof">
          {task.progress.visualProof.map((item) => {
            const src = convertFileSrc(item.path);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setZoomProof({ label: item.label, src, kind: item.kind })}
                className="relative overflow-hidden rounded-lg border border-[var(--tm-border)] bg-content/5 transition-transform hover:scale-[1.02]"
                title={item.label}
              >
                <img src={src} alt={item.label} className="h-14 w-20 object-cover" />
                <span className="absolute bottom-0.5 left-0.5 rounded bg-black/65 px-1 py-0.5 text-[9px] font-semibold uppercase text-white">
                  {item.kind}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
      {pendingApproval && session ? (
        <div className="px-3 pt-2">
          <ApprovalCard
            sessionId={session.id}
            block={pendingApproval}
            teammateId={profile.id}
            teammateName={profile.name}
            harness={session.harness}
          />
        </div>
      ) : null}

      {pr && state.settings.mergeProofEnabled ? (
        <div className="px-3">
          <ProofCard task={task} profile={profile} />
        </div>
      ) : null}
      {task.branch && task.state === "completed" && !pr && task.targetProjectCwd ? (
        <ApplyLocalRow task={task} />
      ) : null}

      <div className="tm-task-pane__session relative min-h-0 flex-1">
        {session ? (
          <SessionPane
            {...sessionPaneProps}
            session={session}
            visible
            focused
            inSplit={false}
            onApproval={sessionPaneProps.onApproval}
            onQuestionReply={sessionPaneProps.onQuestionReply}
          />
        ) : (
          <div className="grid h-full place-items-center p-6 text-center text-[12.5px] text-content-muted">
            {workerError ? "Worker thread unavailable." : task.workerSessionId
              ? "Loading worker thread…"
              : task.state === "queued"
                ? "This task is waiting in the parallel task queue."
                : "The worker session will appear here once the task starts."}
          </div>
        )}
      </div>
      {diffOpen ? <TaskDiffModal task={task} onClose={() => setDiffOpen(false)} /> : null}
      {traceOpen ? (
        <CrewTraceWaterfall
          title={task.title}
          rootId={task.taskId}
          spans={deriveTraceSpansFromSession(task, session)}
          onClose={() => setTraceOpen(false)}
        />
      ) : null}
      {zoomProof ? (
        <Modal
          title={`Visual proof · ${zoomProof.label}`}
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
    </aside>
  );
}
