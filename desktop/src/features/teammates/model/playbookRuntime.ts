import { trackFeatureAction } from "../../telemetry/telemetry";
import { graphProgress } from "./playbookGraphRun";
import { useSyncExternalStore } from "react";
import {
  BUILTIN_PLAYBOOKS,
  advancePlaybookRun,
  loadCustomPlaybooks,
  renderPlaybookPrompt,
  resolveTeammateForStep,
  type PlaybookDefinition,
  type PlaybookRun,
} from "./playbooks";
import { nextRunnableGraphNodes, type PlaybookGraph } from "./playbookGraph";
import {
  createTeammateTask,
  type CreateTeammateTaskInput,
} from "./teammatesActions";
import type { TeammateProfile, TeammateTask } from "./types";

const RUNS_STORAGE_KEY = "vibegrid:crew-playbook-runs";
const MAX_STORED_RUNS = 20;

let runsCache: PlaybookRun[] = loadRunsFromStorage();
const listeners = new Set<() => void>();

function loadRunsFromStorage(): PlaybookRun[] {
  try {
    const raw = localStorage.getItem(RUNS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PlaybookRun[]) : [];
  } catch {
    return [];
  }
}

const RUN_ACTIONS = {
  running: "playbook_run_started",
  completed: "playbook_run_completed",
  failed: "playbook_run_failed",
  stopped: "playbook_run_stopped",
} as const;

function trackRunTransitions(next: readonly PlaybookRun[]): void {
  for (const run of next) {
    const before = runsCache.find((item) => item.runId === run.runId)?.status;
    if (before === run.status) continue;
    if (before === undefined && run.status !== "running")
      trackFeatureAction("playbooks", "playbook_run_started");
    const action = RUN_ACTIONS[run.status as keyof typeof RUN_ACTIONS];
    if (action) trackFeatureAction("playbooks", action);
  }
}

function persistRuns(next: PlaybookRun[]): void {
  trackRunTransitions(next);
  runsCache = next.slice(-MAX_STORED_RUNS);
  try {
    localStorage.setItem(RUNS_STORAGE_KEY, JSON.stringify(runsCache));
  } catch {}
  for (const listener of listeners) listener();
}

export function getPlaybookRuns(): readonly PlaybookRun[] {
  return runsCache;
}

export function subscribePlaybookRuns(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePlaybookRuns(): readonly PlaybookRun[] {
  return useSyncExternalStore(
    subscribePlaybookRuns,
    getPlaybookRuns,
    getPlaybookRuns,
  );
}

export function registerPlaybookRun(run: PlaybookRun): void {
  const without = runsCache.filter((r) => r.runId !== run.runId);
  persistRuns([...without, run]);
}

export function stopPlaybookRun(runId: string, now = Date.now()): void {
  const next = runsCache.map((r) =>
    r.runId === runId && r.status === "running"
      ? advancePlaybookRun(r, "stopped", now)
      : r,
  );
  persistRuns(next);
}

export function clearPlaybookRunsForTests(): void {
  persistRuns([]);
}

function findPlaybookDefinition(
  playbookId: string,
  extraPlaybooks?: readonly PlaybookDefinition[],
): PlaybookDefinition | undefined {
  const all = [
    ...BUILTIN_PLAYBOOKS,
    ...loadCustomPlaybooks(),
    ...(extraPlaybooks ?? []),
  ];
  return all.find((p) => p.id === playbookId);
}

const GATE_APPROVALS_KEY = "vibegrid:crew-playbook-gate-approvals";

export function loadApprovedPlaybookGates(runId: string): ReadonlySet<string> {
  try {
    const raw = localStorage.getItem(GATE_APPROVALS_KEY);
    if (!raw) return new Set();
    const map = JSON.parse(raw) as Record<string, string[]>;
    return new Set(map[runId] ?? []);
  } catch {
    return new Set();
  }
}

export function approvePlaybookGate(runId: string, gateNodeId: string): void {
  try {
    const raw = localStorage.getItem(GATE_APPROVALS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
    const cur = new Set(map[runId] ?? []);
    cur.add(gateNodeId);
    map[runId] = [...cur];
    localStorage.setItem(GATE_APPROVALS_KEY, JSON.stringify(map));
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("vibegrid:teammates-sweep-now"));
    }
  } catch {}
}

export function evaluateDagStageRun(
  graph: PlaybookGraph,
  runId: string,
  completedOutputs: Readonly<Record<string, string>>,
) {
  return nextRunnableGraphNodes(graph, {
    completedOutputs,
    approvedGateIds: loadApprovedPlaybookGates(runId),
  });
}

const advancingRuns = new Set<string>();

export async function sweepPlaybookRuns(input: {
  readonly tasks: readonly TeammateTask[];
  readonly profiles: readonly TeammateProfile[];
  readonly createTaskFn?: (
    task: CreateTeammateTaskInput,
  ) => Promise<TeammateTask>;
  readonly extraPlaybooks?: readonly PlaybookDefinition[];
  readonly now?: () => number;
}): Promise<number> {
  const createTask = input.createTaskFn ?? createTeammateTask;
  const now = input.now ?? (() => Date.now());
  const taskById = new Map(input.tasks.map((t) => [t.taskId, t]));
  let transitions = 0;

  for (const run of [...runsCache]) {
    if (run.status !== "running") continue;
    if (advancingRuns.has(run.runId)) continue;
    if (run.graph) {
      advancingRuns.add(run.runId);
      try {
        const graph = run.graph;
        const ids = Object.fromEntries(
          run.stages.flatMap((st) =>
            st.taskIds[0] ? [[st.stageId, st.taskIds[0]]] : [],
          ),
        );
        const progress = graphProgress(
          graph,
          run.goal,
          ids,
          taskById,
          loadApprovedPlaybookGates(run.runId),
        );
        const states = Object.fromEntries(
          [...progress].map(([id, p]) => [id, p.state]),
        );
        const active = () =>
          runsCache.some(
            (r) => r.runId === run.runId && r.status === "running",
          );
        if (
          !Object.values(states).some((s) => s === "failed" || s === "stopped")
        ) {
          for (const node of graph.nodes) {
            if (states[node.id] !== "ready" || !active()) continue;
            const mate = resolveTeammateForStep(
              node.roleOrTeammate || "Lead",
              input.profiles,
            );
            if (!mate) {
              states[node.id] = "failed";
              break;
            }
            const context = progress.get(node.id)!.output;
            const prompt = renderPlaybookPrompt(
              node.promptTemplate || "Work on " + node.label + ": {{goal}}",
              run.goal,
            );
            const created = await createTask({
              requestId: "pb-" + run.runId + "-dag-" + node.id,
              teammateId: mate.id,
              title: "[" + run.playbookName + "] " + node.label,
              brief:
                context && context !== run.goal
                  ? prompt + "\n\nPrevious results:\n" + context
                  : prompt,
              targetProjectCwd: run.projectCwd,
            });
            ids[node.id] = created.taskId;
            states[node.id] = "running";
          }
        }
        if (
          !active() ||
          JSON.stringify(states) === JSON.stringify(run.nodeStates)
        )
          continue;
        const values = Object.values(states);
        const status = values.includes("failed")
          ? "failed"
          : values.includes("stopped")
            ? "stopped"
            : values.every((s) => s === "completed" || s === "skipped")
              ? "completed"
              : "running";
        const stages = run.stages.map((st) => {
          const state = states[st.stageId]!;
          return {
            ...st,
            taskIds: ids[st.stageId] ? [ids[st.stageId]!] : [],
            state:
              state === "skipped"
                ? ("completed" as const)
                : state === "waiting"
                  ? ("running" as const)
                  : state === "ready"
                    ? ("pending" as const)
                    : state,
          };
        });
        registerPlaybookRun({
          ...run,
          stages,
          status,
          nodeStates: states,
          updatedAt: now(),
          stageIndex: Math.max(
            0,
            stages.findIndex((st) => st.state === "running"),
          ),
        });
        transitions++;
      } catch (error) {
        if (
          runsCache.some(
            (item) => item.runId === run.runId && item.status === "running",
          )
        ) {
          registerPlaybookRun({ ...run, status: "failed", updatedAt: now() });
          console.warn("Crew workflow could not advance", error);
        }
      } finally {
        advancingRuns.delete(run.runId);
      }
      continue;
    }
    const currentStage = run.stages[run.stageIndex];
    if (!currentStage || currentStage.taskIds.length === 0) continue;

    const stageTasks = currentStage.taskIds
      .map((id) => taskById.get(id))
      .filter((t): t is TeammateTask => t !== undefined);
    if (stageTasks.length < currentStage.taskIds.length) continue;

    const anyFailed = stageTasks.some((t) => t.state === "failed");
    const anyCancelled = stageTasks.some((t) => t.state === "cancelled");
    const allCompleted = stageTasks.every((t) => t.state === "completed");

    if (!anyFailed && !anyCancelled && !allCompleted) continue;

    advancingRuns.add(run.runId);
    try {
      const outcome = anyFailed
        ? "failed"
        : anyCancelled
          ? "stopped"
          : "completed";
      let nextRun = advancePlaybookRun(run, outcome, now());

      if (nextRun.status === "running") {
        const prevSummaries = stageTasks
          .map((t) =>
            t.resultSummary
              ? `- ${t.title}: ${t.resultSummary.slice(0, 320)}`
              : "",
          )
          .filter(Boolean)
          .join("\n");

        const playbook = findPlaybookDefinition(
          run.playbookId,
          input.extraPlaybooks,
        );
        const nextStageDef = playbook?.stages[nextRun.stageIndex];
        if (!nextStageDef || nextStageDef.steps.length === 0) {
          nextRun = advancePlaybookRun(nextRun, "completed", now());
        } else {
          const spawnedIds: string[] = [];
          for (const step of nextStageDef.steps) {
            const mate = resolveTeammateForStep(
              step.roleOrTeammate,
              input.profiles,
            );
            if (!mate) continue;
            const basePrompt = renderPlaybookPrompt(
              step.promptTemplate,
              run.goal,
            );
            const fullPrompt = prevSummaries
              ? `${basePrompt}\n\nContext from previous stage (${currentStage.label}):\n${prevSummaries}`
              : basePrompt;
            const created = await createTask({
              requestId: `pb-${run.runId}-s${nextRun.stageIndex}-${step.id}`,
              teammateId: mate.id,
              title: `[${run.playbookName}] ${step.label}`,
              brief: fullPrompt,
              targetProjectCwd: run.projectCwd,
            });
            spawnedIds.push(created.taskId);
          }
          nextRun = {
            ...nextRun,
            stages: nextRun.stages.map((s, idx) =>
              idx === nextRun.stageIndex ? { ...s, taskIds: spawnedIds } : s,
            ),
          };
          if (typeof window !== "undefined") {
            window.dispatchEvent(
              new CustomEvent("vibegrid:teammates-sweep-now"),
            );
          }
        }
      }

      registerPlaybookRun(nextRun);
      transitions += 1;
    } finally {
      advancingRuns.delete(run.runId);
    }
  }

  return transitions;
}
