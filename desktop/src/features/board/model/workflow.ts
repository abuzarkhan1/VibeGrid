import type { HarnessId, Session } from "../../sessions/model/session";
import { sessionWorkCwd } from "../../sessions/model/session";
import type { Todo } from "../../todos/model/todo";
import { toLocalDueDate } from "../../todos/model/todo";
import { sameProjectPath } from "../../projects/model/recents";
import type { BoardColumnKey } from "./board";

export type BoardRun = {
  harness: HarnessId;
  model: string;
  isolated: boolean;
  plan: boolean;
  feedback?: string;
};
export type WorkMeta = Partial<BoardRun> & {
  lane?: BoardColumnKey;
  labels?: string;
  pinned?: boolean;
  archived?: boolean;
  acceptedTurn?: string;
  parent?: string;
  depends?: string[];
  repeat?: number;
  next?: string;
  crew?: string;
  crewTask?: string;
  source?: string;
  budget?: number;
  queued?: boolean;
  previous?: string[];
  summary?: string;
  summaryTurn?: string;
};
export type Filters = {
  kind?: "all" | "tasks" | "sessions" | "active" | "pinned" | "archived";
  query?: string;
  status?: string;
  classicAttention?: boolean;
  mode?: "classic" | "attention" | "workflow";
  hideDone?: boolean;
  label?: string;
  reason?: string;
};
export type Preferences = {
  filters?: Filters;
  saved?: { name: string; filters: Filters }[];
  lanes?: string[];
  limit?: number;
};
export type Metadata = Record<string, WorkMeta>;
export const keyOf = (id: string) => "todo:" + id;

export function checkLinks(id: string, patch: WorkMeta, all: Metadata) {
  for (const relationship of ["parent", "depends"] as const) {
    const pending = [id];
    const seen = new Set<string>();
    while (pending.length) {
      const current = pending.pop()!;
      if (seen.has(current)) continue;
      seen.add(current);
      const row = current === id ? patch : all[keyOf(current)];
      const links =
        relationship === "parent"
          ? row?.parent
            ? [row.parent]
            : []
          : (row?.depends ?? []);
      if (links.includes(id))
        throw new Error("This link would create a cycle.");
      pending.push(...links);
    }
  }
}

export function taskUsage(
  sessions: readonly Session[],
  ids: readonly string[],
) {
  let tokens = 0,
    cost = 0,
    reported = 0,
    priced = 0;
  for (const s of sessions) {
    if (!ids.includes(s.id)) continue;
    for (const block of s.blocks) {
      const m = block.turnMetrics;
      if (!m) continue;
      if (m.inputTokens != null || m.outputTokens != null) {
        reported++;
        tokens += (m.inputTokens ?? 0) + (m.outputTokens ?? 0);
      }
      if (m.reportedCostUsd != null) {
        cost += m.reportedCostUsd;
        priced++;
      }
    }
  }
  return { tokens, cost, reported, priced };
}

export function runBlocker(
  todo: Todo,
  meta: WorkMeta,
  todos: readonly Todo[],
  sessions: readonly Session[],
  limit: number,
  existing?: Session,
) {
  if (!todo.projectId) return "Choose a project first.";
  if (todo.completedAt !== null || meta.archived)
    return "Reopen or restore this task first.";
  const dependency = meta.depends?.find(
    (id) => todos.find((t) => t.id === id)?.completedAt == null,
  );
  if (dependency)
    return (
      "Waiting for " +
      (todos.find((t) => t.id === dependency)?.title ??
        "a missing dependency. Edit links to continue.")
    );
  if (
    existing &&
    (existing.worktreeRemoved || !sameProjectPath(existing.cwd, todo.projectId))
  )
    return "Choose an available chat in the same project.";
  const active = sessions.filter((s) => s.busy || s.worktreePreparing);
  if (active.some((s) => s.id === todo.threadId || s.id === existing?.id))
    return "This task is already running.";
  if (active.length >= limit) return "Concurrency limit reached.";
  const path = existing
    ? sessionWorkCwd(existing)
    : meta.isolated
      ? null
      : todo.projectId;
  if (path && active.some((s) => sameProjectPath(sessionWorkCwd(s), path)))
    return "Another agent is working in this checkout. Use an isolated worktree or wait.";
  if (meta.budget) {
    const ids = [
      ...new Set(
        [...(meta.previous ?? []), todo.threadId, existing?.id].filter(
          (id): id is string => !!id,
        ),
      ),
    ];
    if (ids.some((id) => !sessions.some((s) => s.id === id)))
      return "Open linked chats to check usage before running.";
    const usage = taskUsage(sessions, ids);
    if (usage.cost >= meta.budget)
      return "Reported task spend reached its budget.";
  }
  return null;
}

export function nextDate(day: string, days: number) {
  const date = new Date(day + "T12:00:00");
  date.setDate(date.getDate() + days);
  return toLocalDueDate(date);
}

export function parseBreakdown(raw: string) {
  const items: unknown = JSON.parse(
    raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""),
  );
  if (!Array.isArray(items) || !items.length || items.length > 20)
    throw new Error("Expected 1–20 proposed tasks.");
  return items.map((item: unknown, index) => {
    if (
      !item ||
      typeof item !== "object" ||
      !("title" in item) ||
      typeof item.title !== "string" ||
      !item.title.trim()
    )
      throw new Error("Invalid task title.");
    const after = "after" in item ? item.after : [];
    if (
      !Array.isArray(after) ||
      after.some((n) => !Number.isInteger(n) || n < 1 || n > index)
    )
      throw new Error("Invalid dependency order.");
    return {
      title: item.title.trim().slice(0, 240),
      notes:
        "notes" in item && typeof item.notes === "string"
          ? item.notes.slice(0, 8000)
          : "",
      after: after as number[],
    };
  });
}
