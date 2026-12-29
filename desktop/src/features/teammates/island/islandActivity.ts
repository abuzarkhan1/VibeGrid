import { recentChat, turnKey } from "./islandChat";
import { isCustomSelection } from "../../sessions/model/userQuestion";
import { inlineApproval } from "./islandActions";
import { projectName } from "../../../shared/lib/paths";
import { liveAgentsFromSessions } from "../../sessions/model/liveAgents";
import {
  sessionNeedsInput,
  type Session,
  type HarnessId,
} from "../../sessions/model/session";
import { isActiveTask } from "../model/islandTask";
import type { TeammateProfile, TeammateTask } from "../model/types";
import type { IslandPreferences } from "./islandPreferences";

export const priority = [
  "approval",
  "question",
  "plan",
  "failed",
  "stopped",
  "working",
  "queued",
  "completed",
] as const;
export type IslandRow = {
  id: string;
  owner?: string;
  preview?: boolean;
  turn?: string;
  chat?: ReturnType<typeof recentChat>;
  mode: (typeof priority)[number];
  sessionId?: string;
  teammateId?: string;
  taskId?: string;
  requestId?: number;
  blockId?: string;
  questionId?: string;
  title: string;
  project?: string;
  summary?: string;
  harness?: HarnessId;
  mascot?: TeammateProfile["mascot"];
  startedAt?: number;
  durationMs?: number;
  quick?: boolean;
  options?: { id: string; label: string }[];
  freeText?: boolean;
};
export type ActivityInput = {
  selected?: string;
  sessions: readonly Session[];
  tasks: readonly TeammateTask[];
  profiles: readonly TeammateProfile[];
  excluded?: ReadonlySet<string>;
  visibleSession?: string | null;
  visibleTask?: string | null;
  visibleMate?: string | null;
  allowed?: (cwd: string, mode: IslandRow["mode"]) => boolean;
};
export type ActivityHistory = Map<string, number>;

export function orderRows(rows: IslandRow[]) {
  return rows.sort(
    (a, b) =>
      priority.indexOf(a.mode) - priority.indexOf(b.mode) ||
      (a.startedAt ?? Infinity) - (b.startedAt ?? Infinity) ||
      a.id.localeCompare(b.id),
  );
}

export function islandActivity(
  input: ActivityInput,
  prefs: IslandPreferences,
  previous: ActivityHistory,
  now: number,
) {
  const history: ActivityHistory = new Map();
  const rows: IslandRow[] = [];
  let nextExpiry = Infinity;
  const { sessions, tasks, profiles } = input;
  const owners = new Map(profiles.map((p) => [p.sessionId, p]));
  const workers = new Map<string, TeammateTask>();
  const mates = new Map(profiles.map((p) => [p.id, p]));
  for (const task of tasks)
    if (task.workerSessionId) workers.set(task.workerSessionId, task);
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const recent = (id: string, active: boolean, finished: boolean) => {
    if (active) {
      history.set(id, Infinity);
      return false;
    }
    const last = previous.get(id);
    if (!finished || !last) return false;
    const expires = last === Infinity ? now + 4000 : last;
    if (expires <= now) return false;
    history.set(id, expires);
    nextExpiry = Math.min(nextExpiry, expires);
    return true;
  };
  function add(row: IslandRow, cwd: string, session?: Session) {
    const pending = session?.blocks.find(
      (b) => b.approval && !b.approval.decided,
    );
    const question = session?.pendingQuestion;
    if (pending?.approval) {
      row.mode = "approval";
      row.requestId = pending.approval.requestId;
      row.blockId = pending.id;
      const quick = prefs.details && inlineApproval(pending);
      if (quick) row.quick = true;
      row.summary = quick || pending.text;
    } else if (question) {
      row.mode = "question";
      row.requestId = question.requestId;
      const q = question.questions[0];
      row.summary = q?.prompt || question.title;
      if (
        prefs.details &&
        question.questions.length === 1 &&
        !q.multiSelect &&
        q.prompt.length <= 160 &&
        q.options.length <= 4 &&
        q.options.every((o) => !o.description && o.label.length <= 50)
      ) {
        row.questionId = q.id;
        if (q.allowCustom) row.freeText = true;
        const choices = q.options
          .filter((o) => !isCustomSelection(q, o.id))
          .map(({ id, label }) => ({ id, label }));
        if (choices.length) row.options = choices;
      }
    }
    const viewing = prefs.details && input.selected === row.id;
    const needsInput =
      row.mode === "plan" || row.mode === "approval" || row.mode === "question";
    if (
      !viewing &&
      prefs.visibility === "attention" &&
      !needsInput &&
      row.mode !== "failed"
    )
      return;
    if (
      !viewing &&
      prefs.visibility === "background" &&
      ((row.taskId && row.taskId === input.visibleTask) ||
        (!row.taskId &&
          row.teammateId &&
          row.teammateId === input.visibleMate) ||
        (row.sessionId && row.sessionId === input.visibleSession))
    )
      return;
    if (!viewing && row.mode === "completed" && !prefs.completions) return;
    if (input.allowed && !input.allowed(cwd, row.mode)) return;
    if (!prefs.details) {
      row.title = row.teammateId ? "Crew" : "Chat";
      delete row.summary;
      delete row.mascot;
      delete row.harness;
    } else {
      if (session && !session.worktreeRemoved && session.id === row.sessionId) {
        row.preview = true;
        if (viewing) {
          row.turn = turnKey(session);
          row.chat = recentChat(session);
        }
      }
      row.project = projectName(cwd);
      row.summary = row.summary?.slice(0, 200);
      row.title = row.title.slice(0, 120);
    }
    rows.push(row);
  }

  const finished = new Set<string>();
  const live: Session[] = [];
  const plans = new Set<string>();
  for (const s of sessions) {
    if (
      s.ephemeral ||
      s.inboxAsk ||
      s.worktreeRemoved ||
      (input.excluded?.has(s.id) && !owners.has(s.id)) ||
      workers.has(s.id)
    )
      continue;
    const mate = owners.get(s.id);
    if (mate ? prefs.source === "chat" : prefs.source === "crew") continue;
    const waiting = sessionNeedsInput(s);
    if (s.orchestrationLeadId && !waiting) continue;
    const active = Boolean(s.busy || waiting);
    const result = recent(
      "s:" + s.id,
      active,
      s.turnState === "completed" || s.turnState === "failed",
    );
    if (!active) {
      for (let i = s.blocks.length - 1; i >= 0; i--) {
        const b = s.blocks[i];
        if (b.role === "user") break;
        if (b.plan) {
          if (b.plan.status === "ready") plans.add(s.id);
          break;
        }
      }
    }
    if (
      result ||
      plans.has(s.id) ||
      (prefs.details && input.selected === "s:" + s.id)
    )
      finished.add(s.id);
    if (active || finished.has(s.id))
      live.push(
        s.orchestrationLeadId
          ? ({ ...s, orchestrationLeadId: undefined } as Session)
          : s,
      );
  }
  for (const a of liveAgentsFromSessions(live, finished)) {
    const s = byId.get(a.id)!;
    const mate = owners.get(a.id);
    const mode = plans.has(a.id)
      ? "plan"
      : a.done
        ? s.turnState === "interrupted"
          ? "stopped"
          : s.turnState === "failed"
            ? "failed"
            : "completed"
        : "working";
    let currentTool = false;
    for (let i = s.blocks.length - 1; i >= 0; i--) {
      const block = s.blocks[i];
      if (block.role === "user") break;
      if (block.role === "tool" || block.role === "handoff") {
        currentTool =
          !block.approval?.decided &&
          !["completed", "failed", "cancelled"].includes(
            block.tool?.status ?? "",
          );
        break;
      }
    }
    add(
      {
        id: "s:" + s.id,
        sessionId: s.id,
        title: mate?.name || a.title,
        mode,
        ...(mate
          ? { teammateId: mate.id, mascot: mate.mascot }
          : { harness: s.harness }),
        ...(a.startedAt ? { startedAt: a.startedAt } : {}),
        ...(a.durationMs ? { durationMs: a.durationMs } : {}),
        summary: mode === "working" && currentTool ? a.activity : "",
      },
      s.cwd,
      s,
    );
  }
  if (prefs.source !== "chat")
    for (const task of tasks) {
      const mate = mates.get(task.teammateId);
      if (!mate) continue;
      const s = task.workerSessionId
        ? byId.get(task.workerSessionId)
        : undefined;
      const id = "t:" + task.taskId;
      const active = isActiveTask(task);
      const result = recent(
        id,
        active,
        task.state === "completed" || task.state === "failed",
      );
      const viewing = prefs.details && input.selected === id && !!s;
      if (!active && !result && !viewing && task.state !== "queued") continue;
      const startedAt = task.progress?.startedAt;
      add(
        {
          id,
          taskId: task.taskId,
          teammateId: mate.id,
          mascot: mate.mascot,
          ...(s ? { sessionId: s.id } : {}),
          ...(startedAt ? { startedAt } : {}),
          ...(result && startedAt
            ? {
                durationMs: Math.max(
                  0,
                  (task.progress?.endedAt ?? task.updatedAt) - startedAt,
                ),
              }
            : {}),
          title: mate.name + " · " + task.title,
          summary:
            (result ? task.resultSummary : task.progress?.currentStep) || "",
          mode:
            result || (viewing && !active && task.state !== "queued")
              ? task.state === "cancelled"
                ? "stopped"
                : task.state === "failed"
                  ? "failed"
                  : "completed"
              : task.state === "queued"
                ? "queued"
                : task.state === "waiting"
                  ? "question"
                  : "working",
        },
        task.targetProjectCwd,
        active || result || viewing ? s : undefined,
      );
    }
  return { rows: orderRows(rows), history, nextExpiry };
}
