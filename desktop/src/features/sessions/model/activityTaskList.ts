import type { Block, TaskListItem, TaskListItemStatus } from "./session";
import {
  activityPhaseTitle,
  buildActivityPhases,
  isToolBlock,
  toolCallState,
  type ActivityPhase,
} from "./transcriptActivity";

/**
 * A task list derived from the work the agent actually did, for turns where it
 * never wrote one. Every provider already publishes tool calls, so this needs no
 * cooperation from the model: the agent's own narration titles each group and
 * the calls inside it decide the status.
 *
 * This is a progress trail, not a promise. It says what is happening and what
 * finished; it cannot say what the agent intends next, because nothing in the
 * transcript states that unless the agent wrote it down.
 */
export function activityTaskList(blocks: Block[]): TaskListItem[] {
  const phases = buildActivityPhases(blocks).filter((phase) =>
    phase.steps.some(isToolBlock),
  );
  const toolCount = phases.reduce(
    (count, phase) => count + phase.steps.filter(isToolBlock).length,
    0,
  );
  // One call is transcript detail, not a plan. Keep richer trails: several
  // calls in one narrated phase, or work spanning several phases.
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
  // A single failed call means the step did not go through: a green check
  // on a phase whose command errored lies about the work.
  if (states.some((state) => state === "rejected")) return "cancelled";
  return "completed";
}
