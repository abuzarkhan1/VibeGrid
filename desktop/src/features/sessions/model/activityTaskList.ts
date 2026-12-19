import type { Block, TaskListItem, TaskListItemStatus } from "./session";
import {
  activityPhaseTitle,
  buildActivityPhases,
  isToolBlock,
  toolCallState,
  type ActivityPhase,
} from "./transcriptActivity";

export function activityTaskList(blocks: Block[]): TaskListItem[] {
  const phases = buildActivityPhases(blocks).filter((phase) =>
    phase.steps.some(isToolBlock),
  );
  const toolCount = phases.reduce(
    (count, phase) => count + phase.steps.filter(isToolBlock).length,
    0,
  );
  if (toolCount < 2 && phases.length < 2) return [];

  const items: TaskListItem[] = [];
  for (const phase of phases) {
    const text = activityPhaseTitle(phase).trim();
    if (!text) continue;
    items.push({
      id: phase.id || `phase-${items.length}`,
      text,
      status: phaseStatus(phase),
    });
  }
  return items;
}

function phaseStatus(phase: ActivityPhase): TaskListItemStatus {
  const tools = phase.steps.filter(isToolBlock);
  if (tools.length === 0) return "pending";
  const states = tools.map(toolCallState);
  if (states.some((state) => state === "pending")) return "in_progress";
  if (states.some((state) => state === "rejected")) return "cancelled";
  return "completed";
}
