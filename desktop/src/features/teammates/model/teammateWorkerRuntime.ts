import type { Session } from "../../sessions/model/session";
import { parsePullRequestLinks } from "../../sessions/model/threadPullRequests";
import { stepSourceFromBlock, stepWords } from "./stepWords";
import { isSilentReplyText } from "./coordinatorCheckin.logic";
import { blockTime } from "./teammateThread.logic";
import { extractVisualProofFromSession } from "./visualProof";
import type { TeammateProfile, TeammateTask, TeammateTaskProgress } from "./types";

const ACTIVE_TASK_STATES = new Set(["queued", "starting", "working", "waiting"]);

export function workerBranchForTask(task: TeammateTask): string {
  const existing = task.branch?.trim() || task.progress?.branch?.trim();
  if (existing) return existing;
  const token = task.taskId
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(0, 10)
    .toLowerCase();
  return `mc/crew-${token || "task"}`;
}

export function buildWorkerTaskPrompt(task: TeammateTask, profile: TeammateProfile): string {
  const branch = task.branch || workerBranchForTask(task);
  const brief = typeof task.progress?.brief === "string" ? task.progress.brief.trim() : "";
  return [
    `Crew task for ${profile.name}: ${task.title}`,
    task.targetProjectCwd ? `Project repository: ${task.targetProjectCwd}` : "",
    `Working branch: ${branch}`,
    brief && brief !== task.title.trim() ? `Brief:\n${brief}` : "",
    "",
    "Work directly in your current working directory (an isolated git worktree). Do not switch branches or touch other checkouts.",
    "Implement the change completely, run relevant checks or tests available here, and stay within the requested scope.",
    `Commit your changes locally on branch ${branch}. Do not push to a remote or open pull requests autonomously: when your turn ends, VibeGrid prepares a ship-pr consent card for the user to review and approve pushing.`,
    "This task turn does not authorize merging pull requests, force-pushing, or expanding scope.",
    "When finished, end with a concise summary of what changed, what you verified, and anything you could not verify.",
  ]
    .filter(Boolean)
    .join("\n");
}

function lastAssistantSummary(session: Session): string {
  for (let i = session.blocks.length - 1; i >= 0; i -= 1) {
    const block = session.blocks[i]!;
    if (block.role !== "assistant" || block.tool || block.internal || !block.text.trim()) continue;
    return block.text.trim().slice(0, 600);
  }
  return "";
}

function sameSteps(
  a: TeammateTaskProgress["steps"],
  b: TeammateTaskProgress["steps"],
): boolean {
  const left = a ?? [];
  const right = b ?? [];
  if (left.length !== right.length) return false;
  return left.every(
    (step, i) =>
      step.text === right[i]!.text &&
      (step.done ?? false) === (right[i]!.done ?? false) &&
      (step.id ?? "") === (right[i]!.id ?? ""),
  );
}

export type WorkerTaskPatch = {
  readonly task: TeammateTask;
  readonly stateChanged: boolean;
};

export function deriveWorkerTaskPatch(
  task: TeammateTask,
  session: Session | undefined,
  now = Date.now(),
): WorkerTaskPatch | null {
  if (!session || task.stoppedByUser || task.state === "cancelled") return null;

  const steps: NonNullable<TeammateTaskProgress["steps"]> = [];
  for (const block of session.blocks) {
    if (block.role !== "tool" || !block.tool) continue;
    const text = stepWords(stepSourceFromBlock(block));
    if (!text) continue;
    const status = block.tool.status?.toLowerCase();
    steps.push({
      id: block.id,
      text,
      done: status !== "running" && status !== "pending" && status !== "in_progress",
    });
  }
  const cappedSteps = steps.slice(-24);
  const openStep = cappedSteps.find((s) => !s.done)?.text ?? "";

  const prev = task.progress ?? {};
  let nextPr = prev.pr;
  if (!nextPr) {
    for (let i = session.blocks.length - 1; i >= 0 && !nextPr; i -= 1) {
      const block = session.blocks[i]!;
      if (block.role !== "assistant" || !block.text) continue;
      const link = parsePullRequestLinks(block.text)[0];
      if (link) {
        nextPr = { number: link.number, url: link.url, state: "open" };
      }
    }
  }

  let nextState = task.state;
  const started = prev.startedAt !== undefined || session.blocks.some((b) => b.role === "user" || b.role === "tool");
  const nextProgress: TeammateTaskProgress = { ...prev };
  if (cappedSteps.length > 0 || prev.steps === undefined) {
    nextProgress.steps = cappedSteps;
  }
  nextProgress.currentStep = openStep;
  if (nextPr) nextProgress.pr = nextPr;
  const visualProof = extractVisualProofFromSession(session);
  if (visualProof.length > 0) {
    nextProgress.visualProof = visualProof.map((item) => ({ ...item }));
  }

  if (ACTIVE_TASK_STATES.has(task.state)) {
    if (prev.startedAt === undefined && started) nextProgress.startedAt = now;
    const hasApproval = session.blocks.some((b) => b.approval && !b.approval.decided);
    const hasQuestion = !!session.pendingQuestion;
    if (hasApproval || hasQuestion) {
      nextState = "waiting";
    } else if (session.busy) {
      nextState = "working";
    } else if (task.state === "working" || task.state === "waiting" || (task.state === "starting" && prev.startedAt !== undefined)) {
      const since = prev.startedAt ?? task.createdAt;
      const hasRunReply = session.blocks.some(
        (b) =>
          b.role === "assistant" &&
          !b.tool &&
          !b.internal &&
          !!b.text.trim() &&
          !isSilentReplyText(b.text) &&
          blockTime(b, 0) >= since,
      );
      if (hasRunReply) {
        nextState = session.turnState === "failed" ? "failed" : "completed";
        if (nextProgress.endedAt === undefined) nextProgress.endedAt = now;
      }
    }
  }

  const summary = lastAssistantSummary(session);
  const nextSummary =
    (nextState === "completed" || nextState === "failed") && summary
      ? summary
      : task.resultSummary;

  const unchanged =
    nextState === task.state &&
    nextSummary === task.resultSummary &&
    (nextProgress.startedAt ?? 0) === (prev.startedAt ?? 0) &&
    (nextProgress.endedAt ?? 0) === (prev.endedAt ?? 0) &&
    (nextProgress.currentStep ?? "") === (prev.currentStep ?? "") &&
    nextProgress.pr?.url === prev.pr?.url &&
    nextProgress.pr?.number === prev.pr?.number &&
    nextProgress.pr?.state === prev.pr?.state &&
    (nextProgress.visualProof?.length ?? 0) === (prev.visualProof?.length ?? 0) &&
    sameSteps(nextProgress.steps, prev.steps);

  if (unchanged) return null;

  const updatedTask: TeammateTask = {
    ...task,
    state: nextState,
    ...(nextSummary !== undefined ? { resultSummary: nextSummary } : {}),
    progress: nextProgress,
    updatedAt: now,
  };
  return { task: updatedTask, stateChanged: nextState !== task.state };
}
