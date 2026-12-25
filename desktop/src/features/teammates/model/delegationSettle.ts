import type { Session } from "../../sessions/model/session";
import { isSilentReplyText } from "./coordinatorCheckin.logic";
import {
  renderDelegationReport,
  summarizeDelegationResult,
  type DelegationReportEntry,
} from "./teammatePrompts";
import { blockTime, TEAMMATE_REPORT_MESSAGE_PREFIX } from "./teammateThread.logic";
import { upsertTeammateDelegation } from "./teammatesActions";
import { getTeammatesState } from "./teammatesStore";
import type { TeammateDelegation, TeammateTask } from "./types";

export const DELEGATION_ROLLUP_GRACE_MS = 60_000;
const REPORT_GROUP_LIMIT = 6;
const IN_FLIGHT_STALE_MS = 5 * 60_000;
const RECOVERED_REPORT_IDLE_MS = 25_000;
const TERMINAL_DELEGATION_STATES = new Set(["completed", "failed", "cancelled"]);
const OPEN_TASK_STATES = new Set(["queued", "starting", "working", "waiting", "idle"]);

export function childrenOfDelegation(
  delegations: readonly TeammateDelegation[],
  delegation: TeammateDelegation,
): TeammateDelegation[] {
  return delegations.filter(
    (c) =>
      c.delegationId !== delegation.delegationId &&
      c.rootId === delegation.rootId &&
      c.depth === delegation.depth + 1 &&
      c.chain.length === delegation.chain.length + 1 &&
      c.chain.slice(0, delegation.chain.length).every((id, i) => id === delegation.chain[i]),
  );
}

export function pendingChildrenFor(
  delegations: readonly TeammateDelegation[],
  delegation: TeammateDelegation,
): TeammateDelegation[] {
  return childrenOfDelegation(delegations, delegation).filter((c) => {
    if (c.state === "cancelled") return false;
    return !(TERMINAL_DELEGATION_STATES.has(c.state) && c.reportedAt !== undefined);
  });
}

export function delegationLinkedTasks(
  tasks: readonly TeammateTask[],
  delegation: TeammateDelegation,
): TeammateTask[] {
  const explicit = new Set(delegation.taskIds);
  return tasks.filter((t) => explicit.has(t.taskId));
}

export type DelegationEvaluation =
  | { readonly kind: "none" }
  | { readonly kind: "update"; readonly delegation: TeammateDelegation }
  | { readonly kind: "settle"; readonly delegation: TeammateDelegation };

function nonSilentReplies(session: Session | undefined) {
  if (!session) return [];
  return session.blocks.filter(
    (b) =>
      b.role === "assistant" &&
      !b.internal &&
      !b.tool &&
      !!b.text.trim() &&
      !isSilentReplyText(b.text),
  );
}

export function evaluateDelegation(input: {
  readonly delegation: TeammateDelegation;
  readonly delegations: readonly TeammateDelegation[];
  readonly tasks: readonly TeammateTask[];
  readonly targetSession?: Session | null;
  readonly idleSince?: number | null;
  readonly now: number;
  readonly graceMs?: number;
}): DelegationEvaluation {
  const { delegation: d, delegations, tasks, targetSession, now } = input;
  const graceMs = input.graceMs ?? DELEGATION_ROLLUP_GRACE_MS;
  if (d.state === "awaiting-start" || d.state === "cancelled") return { kind: "none" };
  if (d.settledAt !== undefined || TERMINAL_DELEGATION_STATES.has(d.state)) return { kind: "none" };

  const floor = d.startedAt ?? d.createdAt;
  const replies = nonSilentReplies(targetSession ?? undefined).filter(
    (b) => blockTime(b, 0) >= floor - 1_000,
  );
  const lastReplyBlock = replies.length > 0 ? replies[replies.length - 1]! : undefined;
  const lastReply = lastReplyBlock ? lastReplyBlock.text.trim() : null;
  const lastReplyAt = lastReplyBlock ? blockTime(lastReplyBlock, 0) : null;

  const targetBusy =
    !!targetSession?.busy ||
    !!targetSession?.blocks.some((b) => b.tool?.status === "running");
  const hasApproval = !!targetSession?.blocks.some((b) => b.approval && !b.approval.decided);
  const hasQuestion = !!targetSession?.pendingQuestion;

  const linked = delegationLinkedTasks(tasks, d).filter((t) => !t.stoppedByUser);
  const openTasks = linked.filter((t) => OPEN_TASK_STATES.has(t.state));
  const endedTasks = linked.filter((t) => !OPEN_TASK_STATES.has(t.state));
  const taskSummaries = endedTasks.map((t) =>
    t.resultSummary
      ? `${t.title}: ${t.resultSummary}`.slice(0, 400)
      : `${t.title}: ${t.state}`,
  );
  const tasksEndedAt =
    endedTasks.length > 0
      ? Math.max(...endedTasks.map((t) => t.progress?.endedAt ?? t.updatedAt))
      : 0;

  const reportedChildren = childrenOfDelegation(delegations, d).filter(
    (c) => c.reportedAt !== undefined,
  );
  const lastChildReportedAt = reportedChildren.length
    ? Math.max(...reportedChildren.map((c) => c.reportedAt!))
    : 0;

  const pendingChildren = pendingChildrenFor(delegations, d);
  const dispatchedOrActive =
    d.state === "working" ||
    d.state === "waiting" ||
    d.startedAt !== undefined ||
    lastReplyAt !== null ||
    linked.length > 0;

  if (!dispatchedOrActive) return { kind: "none" };

  const readyToSettle =
    !targetBusy &&
    !hasApproval &&
    !hasQuestion &&
    pendingChildren.length === 0 &&
    openTasks.length === 0;

  if (!readyToSettle) {
    const nextState = hasApproval || hasQuestion ? "waiting" : "working";
    if (nextState !== d.state) {
      return {
        kind: "update",
        delegation: { ...d, state: nextState, settledAt: undefined, updatedAt: now },
      };
    }
    return { kind: "none" };
  }

  const lastActivity = Math.max(
    floor,
    lastReplyAt ?? 0,
    tasksEndedAt,
    lastChildReportedAt,
    input.idleSince ?? 0,
    d.updatedAt > (d.startedAt ?? d.createdAt) && !lastReplyAt ? d.updatedAt : 0,
  );
  if (now - lastActivity < graceMs) return { kind: "none" };

  const childSummaries = childrenOfDelegation(delegations, d)
    .filter((c) => c.reportedAt !== undefined && !!c.resultSummary?.trim())
    .map((c) => `${c.toTeammateId}: ${c.resultSummary!.trim()}`.slice(0, 400));
  const summary =
    summarizeDelegationResult({
      lastReply,
      lastReplyAt,
      taskSummaries: [...taskSummaries, ...childSummaries],
      tasksEndedAt: tasksEndedAt || null,
    }) ??
    d.resultSummary ??
    "Finished without a written summary.";

  const failedByTurn = targetSession?.turnState === "failed" && !lastReply;
  const failedByTasks =
    linked.length > 0 && linked.every((t) => t.state === "failed") && !lastReply;
  const finalState =
    targetSession?.turnState === "interrupted" && !lastReply && !linked.length
      ? "cancelled"
      : failedByTurn || failedByTasks
        ? "failed"
        : "completed";

  return {
    kind: "settle",
    delegation: {
      ...d,
      state: finalState,
      resultSummary: summary,
      startedAt: d.startedAt ?? d.createdAt,
      settledAt: now,
      updatedAt: now,
    },
  };
}

export interface DelegationReportGroup {
  readonly key: string;
  readonly fromSessionId: string;
  readonly rootId: string;
  readonly delegations: readonly TeammateDelegation[];
  readonly prompt: string;
}

export function delegationReportEntries(
  group: Pick<DelegationReportGroup, "delegations">,
  state: { readonly profiles: readonly { readonly id: string; readonly name: string }[]; readonly tasks: readonly TeammateTask[] },
): DelegationReportEntry[] {
  return group.delegations.map((d) => {
    const mate = state.profiles.find((p) => p.id === d.toTeammateId);
    const linked = delegationLinkedTasks(state.tasks, d);
    return {
      delegationId: d.delegationId,
      mateName: mate?.name ?? d.toTeammateId,
      state: d.state,
      resultSummary: d.resultSummary ?? null,
      tasks: linked.map((t) => ({
        title: t.title,
        state: t.state,
        resultSummary: t.resultSummary ?? null,
        prUrl: t.progress?.pr?.url ?? null,
        branch: t.branch ?? null,
        threadId: t.workerSessionId ?? null,
      })),
    };
  });
}

export function renderDelegationReportPrompt(
  group: Pick<DelegationReportGroup, "delegations">,
  state: { readonly profiles: readonly { readonly id: string; readonly name: string }[]; readonly tasks: readonly TeammateTask[] },
): string {
  const ids = group.delegations.map((d) => d.delegationId).join(",");
  return `${TEAMMATE_REPORT_MESSAGE_PREFIX}${ids}\n\n${renderDelegationReport(
    delegationReportEntries(group, state),
  )}`;
}

export function pendingReportGroups(
  state: {
    readonly delegations: readonly TeammateDelegation[];
    readonly tasks: readonly TeammateTask[];
    readonly profiles: readonly { readonly id: string; readonly name: string }[];
  },
  now: number,
): DelegationReportGroup[] {
  const buckets = new Map<string, TeammateDelegation[]>();
  for (const d of state.delegations) {
    if (d.settledAt === undefined || d.state === "cancelled") continue;
    if (d.reportedAt !== undefined || d.reportMessageId) continue;
    const key = `${d.fromSessionId}::${d.rootId}`;
    const list = buckets.get(key) ?? [];
    list.push(d);
    buckets.set(key, list);
  }
  const out: DelegationReportGroup[] = [];
  for (const [key, list] of buckets) {
    const sorted = [...list].sort((a, b) => (a.settledAt ?? 0) - (b.settledAt ?? 0));
    for (let i = 0; i < sorted.length; i += REPORT_GROUP_LIMIT) {
      const chunk = sorted.slice(i, i + REPORT_GROUP_LIMIT);
      const fromSessionId = chunk[0]!.fromSessionId;
      const rootId = chunk[0]!.rootId;
      const group: DelegationReportGroup = {
        key: `${key}::${i / REPORT_GROUP_LIMIT}::${now}`,
        fromSessionId,
        rootId,
        delegations: chunk,
        prompt: "",
      };
      out.push({ ...group, prompt: renderDelegationReportPrompt(group, state) });
    }
  }
  return out;
}

export interface DelegationSettleDeps {
  readonly getState?: () => ReturnType<typeof getTeammatesState>;
  readonly getSession: (sessionId: string) => Session | undefined;
  readonly submit: (
    sessionId: string,
    prompt: string,
    options?: { hiddenPrompt?: boolean; coldCacheBypass?: boolean; onSettled?: (outcome: { status: string }) => void },
  ) => unknown;
  readonly upsertDelegation?: (d: TeammateDelegation) => Promise<unknown>;
  readonly now?: () => number;
  readonly graceMs?: number;
}

export function createDelegationSettleRuntime(deps: DelegationSettleDeps): {
  sweep(): Promise<void>;
  idle(): Promise<void>;
} {
  const getState = deps.getState ?? (() => getTeammatesState());
  const upsert = deps.upsertDelegation ?? upsertTeammateDelegation;
  const now = deps.now ?? (() => Date.now());
  const idleSinceBySession = new Map<string, number>();
  const inFlightGroups = new Map<string, number>();
  let sweepChain: Promise<void> = Promise.resolve();

  const persistNonTerminal = async (next: TeammateDelegation) => {
    const fresh = getState().delegations.find((d) => d.delegationId === next.delegationId);
    if (!fresh || fresh.settledAt !== undefined || TERMINAL_DELEGATION_STATES.has(fresh.state)) return;
    await upsert({ ...fresh, state: next.state, settledAt: undefined, updatedAt: now() });
  };

  const persistSettlement = async (candidate: TeammateDelegation) => {
    const fresh = getState().delegations.find((d) => d.delegationId === candidate.delegationId);
    if (!fresh || fresh.settledAt !== undefined || TERMINAL_DELEGATION_STATES.has(fresh.state)) return;
    await upsert({
      ...fresh,
      state: candidate.state,
      resultSummary: candidate.resultSummary ?? fresh.resultSummary,
      startedAt: fresh.startedAt ?? candidate.startedAt,
      settledAt: candidate.settledAt ?? now(),
      updatedAt: now(),
    });
  };

  const sweepInner = async () => {
    const state = getState();

    for (const d of state.delegations) {
      if (d.settledAt !== undefined || d.state === "awaiting-start" || d.state === "cancelled") {
        idleSinceBySession.delete(d.delegationId);
        continue;
      }
      const target = deps.getSession(d.toSessionId);
      const targetBusy =
        !!target?.busy || !!target?.blocks.some((b) => b.tool?.status === "running");
      if (targetBusy) idleSinceBySession.delete(d.delegationId);
      else if (!idleSinceBySession.has(d.delegationId)) {
        idleSinceBySession.set(d.delegationId, d.startedAt ?? d.createdAt);
      }
    }

    for (const d of state.delegations) {
      const result = evaluateDelegation({
        delegation: d,
        delegations: getState().delegations,
        tasks: getState().tasks,
        targetSession: deps.getSession(d.toSessionId),
        idleSince: idleSinceBySession.get(d.delegationId) ?? null,
        now: now(),
        graceMs: deps.graceMs,
      });
      if (result.kind === "update") await persistNonTerminal(result.delegation).catch(() => undefined);
      else if (result.kind === "settle") {
        idleSinceBySession.delete(d.delegationId);
        await persistSettlement(result.delegation).catch(() => undefined);
      }
    }

    const current = getState();
    for (const d of current.delegations) {
      if (d.settledAt === undefined || d.state === "cancelled" || d.reportedAt !== undefined) continue;
      if (!d.reportMessageId) continue;
      const inFlight = inFlightGroups.get(d.reportMessageId);
      if (inFlight !== undefined && now() - inFlight < IN_FLIGHT_STALE_MS) continue;
      const requester = deps.getSession(d.fromSessionId);
      const requesterBusy =
        !!requester?.busy || !!requester?.blocks.some((b) => b.tool?.status === "running");
      if (requesterBusy) continue;
      if (now() - d.updatedAt < RECOVERED_REPORT_IDLE_MS) continue;
      inFlightGroups.delete(d.reportMessageId);
      await upsert({ ...d, reportedAt: now(), updatedAt: now() }).catch(() => undefined);
    }

    const freshState = getState();
    const groups = pendingReportGroups(freshState, now());
    for (const group of groups) {
      const requester = deps.getSession(group.fromSessionId);
      if (requester?.busy) continue;
      const alreadySending = group.delegations.some((d) => {
        const msgId = d.reportMessageId;
        return !!msgId && (inFlightGroups.get(msgId) ?? 0) + IN_FLIGHT_STALE_MS > now();
      });
      if (alreadySending) continue;

      const reportMessageId = `report-${group.delegations
        .map((d) => d.delegationId)
        .sort()
        .join(",")}`;
      let settledSeen = false;
      const finalizedIds = new Set<string>();
      const finalizeReport = async () => {
        const liveAll = getState().delegations;
        const updates: TeammateDelegation[] = [];
        for (const row of group.delegations) {
          if (finalizedIds.has(row.delegationId)) continue;
          const d = liveAll.find((item) => item.delegationId === row.delegationId);
          if (!d || d.reportedAt !== undefined || d.settledAt === undefined) continue;
          finalizedIds.add(row.delegationId);
          updates.push({ ...d, reportedAt: now(), reportMessageId, updatedAt: now() });
        }
        for (const u of updates) {
          await upsert(u).catch(() => undefined);
        }
      };
      const onSettled = () => {
        settledSeen = true;
        inFlightGroups.delete(reportMessageId);
        void finalizeReport();
      };

      let accepted: unknown;
      try {
        accepted = deps.submit(group.fromSessionId, group.prompt, {
          hiddenPrompt: true,
          coldCacheBypass: true,
          onSettled,
        });
      } catch {
        continue;
      }
      const resolved = accepted instanceof Promise ? await accepted : accepted;
      if (resolved === false) {
        inFlightGroups.delete(reportMessageId);
        continue;
      }

      if (settledSeen) {
        await finalizeReport();
        continue;
      }
      inFlightGroups.set(reportMessageId, now());
      for (const row of group.delegations) {
        if (finalizedIds.has(row.delegationId)) continue;
        const live = getState().delegations.find((d) => d.delegationId === row.delegationId);
        if (!live || live.reportedAt !== undefined) continue;
        await upsert({ ...live, reportMessageId, updatedAt: now() }).catch(() => undefined);
      }
    }
  };

  return {
    sweep(): Promise<void> {
      sweepChain = sweepChain.then(sweepInner, sweepInner).catch(() => undefined);
      return sweepChain;
    },
    idle(): Promise<void> {
      return sweepChain.then(() => undefined);
    },
  };
}
