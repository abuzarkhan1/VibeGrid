import type { PlaybookRun } from "./playbooks";
import {
  evaluateConditionPattern,
  validatePlaybookGraph,
  type PlaybookGraph,
} from "./playbookGraph";
import type { TeammateTask } from "./types";

export type NodeState =
  | "pending"
  | "ready"
  | "running"
  | "waiting"
  | "completed"
  | "skipped"
  | "failed"
  | "stopped";
export function graphProgress(
  graph: PlaybookGraph,
  goal: string,
  taskIds: Readonly<Record<string, string>>,
  tasks: ReadonlyMap<string, TeammateTask>,
  approved: ReadonlySet<string>,
) {
  const valid = validatePlaybookGraph(graph);
  if (!valid.valid) throw new Error(valid.error);
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const progress = new Map<string, { state: NodeState; output: string }>();
  for (const id of valid.order) {
    const node = nodes.get(id)!;
    const parents = graph.edges.filter((e) => e.to === id);
    const done = parents.every((e) =>
      ["completed", "skipped"].includes(progress.get(e.from)!.state),
    );
    const active = parents.filter((e) => {
      const result = progress.get(e.from)!;
      const source = nodes.get(e.from)!;
      return (
        result.state === "completed" &&
        (source.kind !== "condition" ||
          evaluateConditionPattern(source.conditionPattern, result.output) ===
            (e.branch !== "false"))
      );
    });
    let output =
      active
        .map((e) => progress.get(e.from)!.output)
        .join("\n")
        .slice(0, 4000) || (!parents.length ? goal : "");
    let state: NodeState = "completed";
    if (!done) state = "pending";
    else if (parents.length && !active.length) state = "skipped";
    else if (node.kind === "approval" && !approved.has(id)) state = "waiting";
    else if (node.kind === "agent" || node.kind === "prompt") {
      const tid = Object.prototype.hasOwnProperty.call(taskIds, id)
        ? taskIds[id]
        : undefined;
      const task = tid ? tasks.get(tid) : undefined;
      if (!tid) state = "ready";
      else if (task?.state === "completed")
        output = task.resultSummary ?? "completed";
      else if (task?.state === "failed") state = "failed";
      else if (task?.state === "cancelled") state = "stopped";
      else state = "running";
    }
    progress.set(id, { state, output });
  }
  return progress;
}

export function startGraphRun(
  run: PlaybookRun,
  graph: PlaybookGraph,
): PlaybookRun {
  const stages = graph.nodes
    .filter((n) => n.kind !== "trigger")
    .map((n) => ({
      stageId: n.id,
      label: n.label,
      state: "pending" as const,
      taskIds: [],
    }));
  return { ...run, graph, stages };
}
