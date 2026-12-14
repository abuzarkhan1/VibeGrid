import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  canRunHarnessTextPrompt,
  pickTextHarness,
  runHarnessTextPrompt,
} from "../../../integrations/harness";
import { gitDiffFiles } from "../../../platform/tauri/fs";
import type { HarnessId } from "./session";
import {
  GOAL_VERIFICATION_TIMEOUT_MS,
  buildGoalVerificationPrompt,
  goalDiffSummary,
  parseGoalVerification,
  resetGoalContinuations,
  type SessionGoal,
  type SessionGoalVerification,
} from "./sessionGoal";

const known = new Map<string, SessionGoal | null>();
const pending = new Map<string, Promise<SessionGoal | null>>();
const verifying = new Set<string>();
const listeners = new Set<() => void>();

function publish(sessionId: string, goal: SessionGoal | null): void {
  known.set(sessionId, goal);
  for (const listener of listeners) listener();
}

function setVerifying(sessionId: string, active: boolean): void {
  if (active) verifying.add(sessionId);
  else verifying.delete(sessionId);
  for (const listener of listeners) listener();
}

export function subscribeSessionGoals(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** `undefined` means this session's goal has not been read yet. */
export function readSessionGoal(
  sessionId: string,
): SessionGoal | null | undefined {
  return known.get(sessionId);
}

export function isSessionGoalVerifying(sessionId: string): boolean {
  return verifying.has(sessionId);
}

export function loadSessionGoal(
  sessionId: string,
): Promise<SessionGoal | null> {
  if (known.has(sessionId)) return Promise.resolve(known.get(sessionId) ?? null);
  const inFlight = pending.get(sessionId);
  if (inFlight) return inFlight;
  const request = invoke<SessionGoal | null>("session_goal_get", {
    sessionId,
  })
    .then((goal) => {
      publish(sessionId, goal ?? null);
      return goal;
    })
    // A failed read leaves the value unknown so a later send can retry it.
    .catch(() => null)
    .finally(() => {
      pending.delete(sessionId);
    });
  pending.set(sessionId, request);
  return request;
}

export async function saveSessionGoal(
  sessionId: string,
  goal: string,
): Promise<SessionGoal> {
  const saved = await invoke<SessionGoal>("session_goal_set", {
    sessionId,
    goal,
  });
  // A fresh or replaced goal starts its auto-continue budget over.
  resetGoalContinuations(sessionId);
  publish(sessionId, saved);
  return saved;
}

export async function setSessionGoalPaused(
  sessionId: string,
  paused: boolean,
): Promise<SessionGoal | null> {
  const goal = await invoke<SessionGoal | null>("session_goal_set_paused", {
    sessionId,
    paused,
  });
  // Resuming is a user decision; the loop gets a fresh budget from it.
  if (!paused) resetGoalContinuations(sessionId);
  publish(sessionId, goal ?? null);
  return goal;
}

export type SessionGoalSignalContext = {
  cwd?: string;
  harness?: HarnessId;
  conversationSummary?: string;
  signal?: AbortSignal;
};

function verificationErrorNote(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/timeout|timed out/i.test(message)) return "Goal verification timed out";
  if (/abort|cancel/i.test(message)) return "Goal verification was cancelled";
  return `Goal verification failed: ${message || "unknown error"}`;
}

/**
 * Runs an isolated, read-only text prompt to check whether the goal is really
 * complete. Any missing runner, timeout, abort, model error, or malformed
 * reply fails closed and never reports "verified".
 */
export async function verifySessionGoalCompletion(
  goal: SessionGoal,
  context?: SessionGoalSignalContext,
): Promise<SessionGoalVerification> {
  if (context?.signal?.aborted) {
    return {
      status: "error",
      note: "Goal verification was cancelled",
      evidence: [],
    };
  }
  const harness = pickTextHarness(context?.harness);
  if (!canRunHarnessTextPrompt(harness)) {
    return {
      status: "unverified",
      note: "No isolated text runner is available to verify goal completion",
      evidence: [],
    };
  }
  let diffSummary: string | undefined;
  if (context?.cwd) {
    try {
      diffSummary = goalDiffSummary(await gitDiffFiles(context.cwd));
    } catch {
      // Not every project is a git checkout; verify from the rest of the evidence.
    }
  }
  if (context?.signal?.aborted) {
    return {
      status: "error",
      note: "Goal verification was cancelled",
      evidence: [],
    };
  }
  const prompt = buildGoalVerificationPrompt({
    goal: goal.goal,
    conversation: context?.conversationSummary,
    diffSummary,
  });
  try {
    const output = await runHarnessTextPrompt({
      harness,
      cwd: context?.cwd ?? ".",
      prompt,
      timeoutMs: GOAL_VERIFICATION_TIMEOUT_MS,
      signal: context?.signal,
    });
    const parsed = parseGoalVerification(output);
    return {
      status: parsed.verified ? "verified" : "rejected",
      note: parsed.reason,
      evidence: parsed.evidence,
    };
  } catch (error) {
    return {
      status: "error",
      note: verificationErrorNote(error),
      evidence: [],
    };
  }
}

export async function signalSessionGoal(
  sessionId: string,
  outcome: "achieved" | "blocked",
  context?: SessionGoalSignalContext,
): Promise<SessionGoal | null> {
  if (outcome === "blocked") {
    const goal = await invoke<SessionGoal | null>("session_goal_signal", {
      sessionId,
      outcome,
    });
    publish(sessionId, goal ?? null);
    return goal;
  }
  setVerifying(sessionId, true);
  try {
    const current =
      known.get(sessionId) ?? (await loadSessionGoal(sessionId));
    if (current?.outcome === "achieved") return current;
    const verification: SessionGoalVerification = current
      ? await verifySessionGoalCompletion(current, context)
      : {
          status: "unverified",
          note: "No active goal to verify",
          evidence: [],
        };
    const goal = await invoke<SessionGoal | null>("session_goal_signal", {
      sessionId,
      outcome,
      verification,
    });
    if (goal?.outcome === "achieved") resetGoalContinuations(sessionId);
    publish(sessionId, goal ?? null);
    return goal;
  } finally {
    setVerifying(sessionId, false);
  }
}

export async function clearSessionGoal(sessionId: string): Promise<void> {
  await invoke<void>("session_goal_clear", { sessionId });
  resetGoalContinuations(sessionId);
  publish(sessionId, null);
}

export function useSessionGoal(sessionId: string): SessionGoal | null {
  const goal = useSyncExternalStore(
    subscribeSessionGoals,
    () => known.get(sessionId) ?? null,
    () => known.get(sessionId) ?? null,
  );
  useEffect(() => {
    void loadSessionGoal(sessionId);
  }, [sessionId]);
  return goal;
}

export function useSessionGoalVerifying(sessionId: string): boolean {
  return useSyncExternalStore(
    subscribeSessionGoals,
    () => verifying.has(sessionId),
    () => verifying.has(sessionId),
  );
}
