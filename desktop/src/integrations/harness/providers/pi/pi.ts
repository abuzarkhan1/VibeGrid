import {
  bindSession,
  cancelTurn,
  compactContext,
  forgetSession,
  forkFromTurn,
  respondApproval,
  rewindLastTurn,
  sendTurn,
  setPiBinaryResolver as setFlavorBinaryResolver,
  steerTurn,
  stopSession,
} from "./piFamily";
import { PI_FLAVOR } from "./piFlavor";
import type {
  ApprovalDecision,
  CompactContextInput,
  ForkFromTurnInput,
  ForkFromTurnResult,
  RewindLastTurnInput,
  RewindLastTurnResult,
  SendTurnInput,
  SteerTurnInput,
} from "../../core/types";

export function sendPiTurn(input: SendTurnInput): Promise<void> {
  return sendTurn(PI_FLAVOR, input);
}

export function compactPiContext(input: CompactContextInput): Promise<void> {
  return compactContext(PI_FLAVOR, input);
}

export function rewindPiLastTurn(
  input: RewindLastTurnInput,
): Promise<RewindLastTurnResult> {
  return rewindLastTurn(PI_FLAVOR, input);
}

export function forkPiFromTurn(
  input: ForkFromTurnInput,
): Promise<ForkFromTurnResult> {
  return forkFromTurn(PI_FLAVOR, input);
}

export function steerPiTurn(input: SteerTurnInput): Promise<void> {
  return steerTurn(PI_FLAVOR, input);
}

export function respondPiApproval(
  sessionId: string,
  requestId: number,
  decision: ApprovalDecision,
): void {
  respondApproval(PI_FLAVOR, sessionId, requestId, decision);
}

export function cancelPiTurn(sessionId: string): Promise<void> {
  return cancelTurn(PI_FLAVOR, sessionId);
}

export function stopPiSession(sessionId: string): Promise<void> {
  return stopSession(PI_FLAVOR, sessionId);
}

export function forgetPiSession(sessionId: string): Promise<void> {
  return forgetSession(PI_FLAVOR, sessionId);
}

export function bindPiSession(
  threadId: string,
  providerSessionId: string,
  cwd: string,
): void {
  bindSession(PI_FLAVOR, threadId, providerSessionId, cwd);
}

export function setPiBinaryResolver(fn: () => Promise<{ path: string }>): void {
  setFlavorBinaryResolver(PI_FLAVOR, fn);
}
