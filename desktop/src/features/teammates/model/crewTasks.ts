import { openTeammateUi } from "./teammateUiBus";
import type { TeammateTask } from "./types";

export const TASK_VIEW = "crew:tasks";
export const PLAYBOOK_VIEW = "crew:playbooks";

export function draftCrewTask(text: string, teammateId?: string, cwd?: string) {
  openTeammateUi(TASK_VIEW);
  window.dispatchEvent(
    new CustomEvent("crew:draft", { detail: { text, teammateId, cwd } }),
  );
}

export function isRunning(task: TeammateTask) {
  return task.state === "working" || task.state === "starting";
}

export function needsReview(task: TeammateTask) {
  return (
    task.state === "completed" &&
    !task.progress?.appliedLocalAt &&
    task.progress?.pr?.state !== "merged" &&
    Boolean(task.branch || task.progress?.pr)
  );
}

export interface CrewPlan {
  id: string;
  title: string;
  teammateId: string;
  cwd: string;
  brief: string;
  priority: "High" | "Normal" | "Low";
  due: string;
  dependsOn: string[];
  criteria: string;
  subtasks: string;
}

export const PLAN_KEY = "vibegrid:crew-plans-v1";

export function readPlans(): CrewPlan[] {
  try {
    const plans: unknown = JSON.parse(localStorage.getItem(PLAN_KEY) || "[]");
    return Array.isArray(plans)
      ? plans.filter(
          (p) =>
            p &&
            Array.isArray(p.dependsOn) &&
            [
              p.id,
              p.title,
              p.teammateId,
              p.cwd,
              p.brief,
              p.criteria,
              p.subtasks,
              p.due,
            ].every((x) => typeof x === "string"),
        )
      : [];
  } catch {
    return [];
  }
}

export function newPlan(text = "", teammateId = "", cwd = ""): CrewPlan {
  return {
    id: crypto.randomUUID(),
    title: text.split("\n")[0]!.slice(0, 100),
    teammateId,
    cwd,
    brief: text,
    priority: "Normal",
    due: "",
    dependsOn: [],
    criteria: "",
    subtasks: "",
  };
}

export function handoff(task: TeammateTask) {
  return [
    task.title,
    task.progress?.currentStep,
    task.resultSummary,
    task.branch && "Branch: " + task.branch,
    task.progress?.pr?.url,
    task.progress?.attention,
    ...(task.progress?.steps ?? []).map(
      (s) => (s.done ? "[x] " : "[ ] ") + s.text,
    ),
  ]
    .filter(Boolean)
    .join("\n");
}

export function planBrief(plan: CrewPlan, tasks: readonly TeammateTask[]) {
  const dependencies = plan.dependsOn.map((id) =>
    tasks.find((t) => t.taskId === id),
  );
  if (
    dependencies.some(
      (t) => t?.state !== "completed" || t.targetProjectCwd !== plan.cwd,
    )
  )
    throw new Error(
      "Finish all prerequisites in this project before starting.",
    );
  return [
    plan.brief || plan.title,
    "Priority: " + plan.priority,
    plan.due && "Due: " + plan.due,
    plan.subtasks && "Subtasks:\n" + plan.subtasks,
    plan.criteria && "Acceptance criteria:\n" + plan.criteria,
    ...dependencies.map((t) => "Prerequisite result:\n" + handoff(t!)),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function taskEvents(task: TeammateTask) {
  return [
    { at: task.createdAt, label: "Created" },
    ...(task.progress?.startedAt
      ? [{ at: task.progress.startedAt, label: "Started" }]
      : []),
    { at: task.progress?.endedAt ?? task.updatedAt, label: task.state },
    ...(task.progress?.appliedLocalAt
      ? [{ at: task.progress.appliedLocalAt, label: "Applied locally" }]
      : []),
  ].sort((a, b) => a.at - b.at);
}

export function planTaskControl(
  task: TeammateTask,
  action: "pause" | "resume" | "stop",
): TeammateTask {
  const progress = { ...task.progress };
  if (action === "resume") {
    if (task.state !== "idle" || !progress.pausedAt)
      throw new Error("Only paused tasks can be resumed.");
    delete progress.pausedAt;
    delete progress.startedAt;
    return {
      ...task,
      progress,
      state: "queued",
      stoppedByUser: false,
      updatedAt: Date.now(),
    };
  }
  if (!["working", "waiting", "starting", "queued"].includes(task.state))
    throw new Error("Task is no longer active.");
  if (action === "pause") progress.pausedAt = Date.now();
  return {
    ...task,
    progress,
    state: action === "pause" ? "idle" : "cancelled",
    stoppedByUser: true,
    updatedAt: Date.now(),
  };
}
