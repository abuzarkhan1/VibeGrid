import type { HarnessEvent } from "./types";

export type AcpTurnOutcome =
  | { kind: "completed" }
  | { kind: "cancelled" }
  | { kind: "failed"; message: string };

export function acpTurnOutcome(label: string, result: unknown): AcpTurnOutcome {
  const reason =
    result && typeof result === "object"
      ? (result as { stopReason?: unknown }).stopReason
      : undefined;
  if (reason === "cancelled") return { kind: "cancelled" };
  if (reason == null || reason === "end_turn") return { kind: "completed" };
  return {
    kind: "failed",
    message: `${label} ended the turn (${String(reason)}).`,
  };
}

export function conversationLostEvent(label: string): HarnessEvent {
  return {
    type: "status",
    text: `${label} could not restore the previous conversation — starting a new session.`,
  };
}

export function modelNotAppliedEvent(label: string, model: string): HarnessEvent {
  return {
    type: "status",
    text: `${label} could not switch to ${model}. This turn may use a different model.`,
  };
}

export function isTransportFailure(error: unknown): boolean {
  const detail = error instanceof Error ? error.message : String(error);
  return /timed out|not running|exited|closed|pipe/i.test(detail);
}
