import type { HarnessEvent } from "../../core/types";
import { asRecord } from "../../core/acpProtocol";

type Spawn = {
  title?: string;
  task?: string;
  parent?: string;
  agentId?: string;
  settled?: boolean;
};

// EXTERNAL(Devin CLI): Devin ACP identifies subagents via bare cognition.ai/subagent_started
// updates keyed by agentId, parentAgentId in subagent_context, and subagent_completed rather
// than the spawning run_subagent callId.
export class DevinSubagents {
  private spawns = new Map<string, Spawn>();
  private agents = new Map<string, string>();

  translate(
    params: unknown,
    events: HarnessEvent[],
  ): { params: unknown; events: HarnessEvent[] } {
    const envelope = asRecord(params);
    const update = asRecord(envelope?.update) ?? envelope;
    const meta = asRecord(update?._meta);
    if (!update || !meta) return { params, events };

    const started = asRecord(meta["cognition.ai/subagent_started"]);
    const startedId = field(started, "agentId");
    if (started && startedId) {
      const callId = this.link(startedId, started);
      const spawn = this.spawns.get(callId);
      const title = field(started, "title") ?? spawn?.title;
      return this.lifecycle(params, callId, {
        type: "tool.updated",
        callId,
        kind: "agent",
        ...(title ? { title } : {}),
        status: "in_progress",
      });
    }

    const completed = asRecord(meta["cognition.ai/subagent_completed"]);
    const completedId = field(completed, "agentId");
    if (completed && completedId) {
      const callId = this.agents.get(completedId) ?? completedId;
      const spawn = this.spawns.get(callId);
      if (spawn) spawn.settled = true;
      const failed = completed.success === false;
      const summary = field(completed, "summary");
      return this.lifecycle(params, callId, {
        type: "tool.updated",
        callId,
        kind: "agent",
        status: failed ? "failed" : "completed",
        ...(failed && summary ? { detail: summary } : {}),
      });
    }

    const context = asRecord(meta["cognition.ai/subagent_context"]);
    const parentAgentId = field(context, "parentAgentId");
    const parent = parentAgentId
      ? (this.agents.get(parentAgentId) ?? parentAgentId)
      : undefined;
    const callId = toolCallId(update);
    if (meta["cognition.ai/inferenceToolName"] === "run_subagent" && callId) {
      events = this.spawn(callId, update, parent, events);
    }
    if (!parent) return { params, events };
    return { params: withParent(params, parent), events };
  }

  private spawn(
    callId: string,
    update: Record<string, unknown>,
    parent: string | undefined,
    events: HarnessEvent[],
  ): HarnessEvent[] {
    const input = asRecord(update.rawInput) ?? asRecord(update.raw_input);
    const spawn = this.spawns.get(callId) ?? {};
    spawn.title = field(input, "title") ?? spawn.title;
    spawn.task = field(input, "task") ?? spawn.task;
    spawn.parent = parent ?? spawn.parent;
    this.spawns.set(callId, spawn);
    if (this.spawns.size > 256) {
      const oldest = this.spawns.keys().next().value!;
      this.spawns.delete(oldest);
    }
    return events.map((event) => {
      if (event.type !== "tool.updated" || event.callId !== callId) return event;
      // EXTERNAL(Devin CLI): Devin background run_subagent returns immediately while foreground
      // returns a result, so subagent completion is settled by cognition.ai/subagent_completed
      // unless an older CLI omits subagent metadata.
      const pending =
        !!spawn.agentId && !spawn.settled && event.status === "completed";
      // EXTERNAL(Devin CLI): Devin's run_subagent call output is only a receipt ("Background
      // subagent started.") rather than the child agent's work, except when the spawn itself
      // fails.
      const title = spawn.title ?? event.title;
      const status = pending ? "in_progress" : event.status;
      return {
        type: "tool.updated",
        callId,
        kind: "agent",
        ...(title ? { title } : {}),
        ...(status ? { status } : {}),
        ...(status === "failed" && event.detail ? { detail: event.detail } : {}),
      };
    });
  }

  private link(agentId: string, started: Record<string, unknown>): string {
    const known = this.agents.get(agentId);
    const title = field(started, "title");
    const task = field(started, "task");
    const free = [...this.spawns].filter(([, spawn]) => !spawn.agentId);
    const match =
      free.find(([, spawn]) => spawn.title === title && spawn.task === task) ??
      free[free.length - 1];
    // EXTERNAL(Devin CLI): Devin reuses the same agentId when a subagent is resumed via a new
    // run_subagent call.
    const callId = match?.[0] ?? known ?? agentId;
    const spawn = this.spawns.get(callId);
    if (spawn) {
      spawn.agentId = agentId;
      spawn.settled = false;
    }
    this.agents.set(agentId, callId);
    return callId;
  }

  private lifecycle(
    params: unknown,
    callId: string,
    event: HarnessEvent,
  ): { params: unknown; events: HarnessEvent[] } {
    const parent = this.spawns.get(callId)?.parent;
    return {
      params: parent ? withParent(params, parent) : params,
      events: [event],
    };
  }
}

function toolCallId(update: Record<string, unknown>): string | undefined {
  return field(update, "toolCallId") ?? field(update, "tool_call_id");
}

function withParent(params: unknown, parent: string): unknown {
  const envelope = asRecord(params);
  const update = asRecord(envelope?.update);
  if (!envelope || !update) return params;
  return {
    ...envelope,
    update: {
      ...update,
      _meta: { ...asRecord(update._meta), parentToolCallId: parent },
    },
  };
}

function field(
  rec: Record<string, unknown> | null | undefined,
  key: string,
): string | undefined {
  const value = rec?.[key];
  return typeof value === "string" && value.trim() ? value : undefined;
}
