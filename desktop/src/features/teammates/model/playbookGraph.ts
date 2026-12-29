import type { PlaybookDefinition, PlaybookStage } from "./playbooks";

export type PlaybookNodeKind =
  "trigger" | "prompt" | "agent" | "condition" | "approval" | "output";

export type PlaybookGraphNode = {
  readonly id: string;
  readonly kind: PlaybookNodeKind;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly roleOrTeammate?: string;
  readonly promptTemplate?: string;
  readonly conditionPattern?: string;
  readonly outputTarget?: string;
};

export type PlaybookGraphEdge = {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly branch?: "true" | "false" | undefined;
};

export type PlaybookGraph = {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly nodes: readonly PlaybookGraphNode[];
  readonly edges: readonly PlaybookGraphEdge[];
};

export type GraphValidationResult =
  | { readonly valid: true; readonly order: readonly string[] }
  | {
      readonly valid: false;
      readonly error: string;
      readonly cycleNodeIds?: readonly string[];
    };

export function validatePlaybookGraph(
  graph: PlaybookGraph,
): GraphValidationResult {
  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  if (
    nodeIds.size !== graph.nodes.length ||
    [...nodeIds].some(
      (id) =>
        !id.trim() || ["__proto__", "constructor", "prototype"].includes(id),
    )
  ) {
    return {
      valid: false,
      error: "Every workflow node must have a unique, valid ID.",
    };
  }
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const id of nodeIds) {
    inDegree.set(id, 0);
    adj.set(id, []);
  }
  for (const edge of graph.edges) {
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) {
      return {
        valid: false,
        error: `Edge ${edge.id} references an unknown node (${edge.from} -> ${edge.to}).`,
      };
    }
    if (edge.from === edge.to) {
      return {
        valid: false,
        error: `Self-loop detected on node "${edge.from}".`,
        cycleNodeIds: [edge.from],
      };
    }
    adj.get(edge.from)!.push(edge.to);
    inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree) {
    if (deg === 0) queue.push(id);
  }
  const order: string[] = [];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    order.push(cur);
    for (const next of adj.get(cur) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }

  if (order.length !== nodeIds.size) {
    const cycleNodeIds = [...nodeIds].filter((id) => !order.includes(id));
    return {
      valid: false,
      error:
        "Playbook workflow contains a cycle. Remove cyclic edges before running.",
      cycleNodeIds,
    };
  }
  return { valid: true, order };
}

export function evaluateConditionPattern(
  pattern: string | undefined,
  upstreamText: string,
): boolean {
  const clean = (pattern ?? "").trim();
  if (!clean) return upstreamText.trim().length > 0;
  const containsMatch = clean.match(/^contains\((["'])(.+)\1\)$/i);
  if (containsMatch) {
    return upstreamText.toLowerCase().includes(containsMatch[2]!.toLowerCase());
  }
  try {
    return new RegExp(clean, "i").test(upstreamText);
  } catch {
    return upstreamText.toLowerCase().includes(clean.toLowerCase());
  }
}

export type GraphExecutionSnapshot = {
  readonly completedOutputs: Readonly<Record<string, string>>;
  readonly approvedGateIds?: ReadonlySet<string>;
};

export type RunnableGraphResolution = {
  readonly runnable: readonly PlaybookGraphNode[];
  readonly waitingApproval: readonly PlaybookGraphNode[];
  readonly skippedIds: ReadonlySet<string>;
};

export function nextRunnableGraphNodes(
  graph: PlaybookGraph,
  snapshot: GraphExecutionSnapshot,
): RunnableGraphResolution {
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const completed = snapshot.completedOutputs;
  const approved = snapshot.approvedGateIds ?? new Set<string>();
  const incomingByNode = new Map<string, PlaybookGraphEdge[]>();
  for (const n of graph.nodes) incomingByNode.set(n.id, []);
  for (const e of graph.edges) incomingByNode.get(e.to)?.push(e);

  const skippedIds = new Set<string>();
  const runnable: PlaybookGraphNode[] = [];
  const waitingApproval: PlaybookGraphNode[] = [];

  for (const node of graph.nodes) {
    if (node.id in completed) continue;
    const incoming = incomingByNode.get(node.id) ?? [];
    if (incoming.length === 0) {
      if (node.kind === "approval" && !approved.has(node.id)) {
        waitingApproval.push(node);
      } else {
        runnable.push(node);
      }
      continue;
    }

    let allParentsDone = true;
    let activeBranchCount = 0;
    let blockedByCondition = false;

    for (const edge of incoming) {
      if (!(edge.from in completed)) {
        allParentsDone = false;
        break;
      }
      const parent = nodeById.get(edge.from);
      if (parent?.kind === "condition") {
        const passed = evaluateConditionPattern(
          parent.conditionPattern,
          completed[edge.from] ?? "",
        );
        const expected = edge.branch ?? "true";
        if (
          (expected === "true" && passed) ||
          (expected === "false" && !passed)
        ) {
          activeBranchCount += 1;
        } else {
          blockedByCondition = true;
        }
      } else {
        activeBranchCount += 1;
      }
    }

    if (!allParentsDone) continue;
    if (activeBranchCount === 0 && blockedByCondition) {
      skippedIds.add(node.id);
      continue;
    }
    if (node.kind === "approval" && !approved.has(node.id)) {
      waitingApproval.push(node);
    } else {
      runnable.push(node);
    }
  }

  return { runnable, waitingApproval, skippedIds };
}

export function convertPlaybookToGraph(
  playbook: PlaybookDefinition,
): PlaybookGraph {
  const nodes: PlaybookGraphNode[] = [
    {
      id: "trigger-start",
      kind: "trigger",
      label: "Goal Trigger",
      x: 40,
      y: 160,
    },
  ];
  const edges: PlaybookGraphEdge[] = [];
  let prevIds: string[] = ["trigger-start"];

  playbook.stages.forEach((stage, stageIdx) => {
    const colX = 280 + stageIdx * 260;
    const currentStageNodeIds: string[] = [];
    stage.steps.forEach((step, stepIdx) => {
      const nodeId = `${stage.id}-${step.id}`;
      const rowY = 70 + stepIdx * 135;
      nodes.push({
        id: nodeId,
        kind: "agent",
        label: step.label,
        x: colX,
        y: rowY,
        roleOrTeammate: step.roleOrTeammate,
        promptTemplate: step.promptTemplate,
      });
      currentStageNodeIds.push(nodeId);
      if (stage.mode === "sequential" && stepIdx > 0) {
        const prevStepId = currentStageNodeIds[stepIdx - 1]!;
        edges.push({
          id: `e-${prevStepId}-${nodeId}`,
          from: prevStepId,
          to: nodeId,
        });
      } else {
        for (const pId of prevIds) {
          edges.push({ id: `e-${pId}-${nodeId}`, from: pId, to: nodeId });
        }
      }
    });
    prevIds =
      stage.mode === "sequential" && currentStageNodeIds.length > 0
        ? [currentStageNodeIds[currentStageNodeIds.length - 1]!]
        : currentStageNodeIds;
  });

  const outX = 280 + playbook.stages.length * 260;
  nodes.push({
    id: "output-summary",
    kind: "output",
    label: "Recap & Ship",
    x: outX,
    y: 160,
    outputTarget: "#crew",
  });
  for (const pId of prevIds) {
    edges.push({
      id: `e-${pId}-output-summary`,
      from: pId,
      to: "output-summary",
    });
  }

  return {
    id: playbook.id,
    name: playbook.name,
    description: playbook.description,
    nodes,
    edges,
  };
}

export function convertGraphToPlaybook(
  graph: PlaybookGraph,
): PlaybookDefinition {
  const validation = validatePlaybookGraph(graph);
  const orderedIds = validation.valid
    ? validation.order
    : graph.nodes.map((n) => n.id);
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const depth = new Map<string, number>();

  for (const id of orderedIds) {
    const parents = graph.edges
      .filter((e) => e.to === id)
      .map((e) => depth.get(e.from) ?? 0);
    depth.set(id, parents.length === 0 ? 0 : Math.max(...parents) + 1);
  }

  const byDepth = new Map<number, PlaybookGraphNode[]>();
  for (const id of orderedIds) {
    const node = nodeById.get(id);
    if (!node || node.kind === "trigger" || node.kind === "output") continue;
    const d = depth.get(id) ?? 1;
    const list = byDepth.get(d) ?? [];
    list.push(node);
    byDepth.set(d, list);
  }

  const stages: PlaybookStage[] = [...byDepth.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, list], idx) => ({
      id: `stage-${idx + 1}`,
      label: `Stage ${idx + 1}`,
      mode: list.length > 1 ? "parallel" : "sequential",
      steps: list.map((n) => ({
        id: n.id,
        label: n.label,
        roleOrTeammate: n.roleOrTeammate || "Lead",
        promptTemplate:
          n.promptTemplate ||
          (n.kind === "condition"
            ? `Evaluate condition (${n.conditionPattern || "pass"}) for: {{goal}}`
            : n.kind === "approval"
              ? `Request human approval before proceeding with: {{goal}}`
              : `Work on ${n.label}: {{goal}}`),
      })),
    }));

  return {
    id: graph.id.startsWith("custom-")
      ? graph.id
      : `custom-${Date.now().toString(36)}`,
    name: graph.name.trim() || "Visual Workflow",
    description: graph.description || `${stages.length}-stage visual workflow`,
    builtIn: false,
    stages,
  };
}

const GRAPH_STORE_KEY = "vibegrid:crew-playbook-graphs:v1";

export function loadSavedPlaybookGraph(
  playbookId: string,
): PlaybookGraph | null {
  try {
    const raw = localStorage.getItem(GRAPH_STORE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, PlaybookGraph>;
    return map[playbookId] ?? null;
  } catch {
    return null;
  }
}

export function savePlaybookGraph(graph: PlaybookGraph): void {
  try {
    const raw = localStorage.getItem(GRAPH_STORE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, PlaybookGraph>) : {};
    map[graph.id] = graph;
    localStorage.setItem(GRAPH_STORE_KEY, JSON.stringify(map));
  } catch {}
}
