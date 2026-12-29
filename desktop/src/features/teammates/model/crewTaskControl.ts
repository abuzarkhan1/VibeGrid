import { planTaskControl } from "./crewTasks";
import { getTeammateTurnBridge } from "./teammateTurnBridge";
import { getTeammatesState } from "./teammatesStore";
import { upsertTeammateTask } from "./teammatesActions";
import { TEAMMATE_SWEEP_NOW_EVENT } from "./teammateUiBus";
import type { TeammateTask } from "./types";

export async function controlTask(
  task: TeammateTask,
  action: "stop" | "pause" | "resume",
) {
  const current = getTeammatesState().tasks.find(
    (t) => t.taskId === task.taskId,
  );
  if (!current || current.revision !== task.revision)
    throw new Error("Task changed. Check its status and retry.");
  const bridge = getTeammateTurnBridge();
  const interrupt =
    action !== "resume" && task.state !== "queued" && task.workerSessionId;
  if (interrupt && !bridge)
    throw new Error("Worker disconnected. Reconnect before stopping.");
  await upsertTeammateTask(planTaskControl(current, action));
  if (interrupt) bridge?.stop(interrupt);
  window.dispatchEvent(new Event(TEAMMATE_SWEEP_NOW_EVENT));
}
