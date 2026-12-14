import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  canRunHarnessTextPrompt,
  pickTextHarness,
  runHarnessTextPrompt,
} from "../../../integrations/harness";
import { gitDiffFiles, gitFileDiff } from "../../../platform/tauri/fs";
import type { HarnessId } from "./session";
import {
  GOAL_VERIFICATION_TIMEOUT_MS,
  buildGoalVerificationPrompt,
  goalDiffSummary,
  goalPatchSummary,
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
  providerAccountId?: string;
  conversationSummary?: string;
  signal?: AbortSignal;
};

const EVIDENCE_TIMEOUT_MS = Math.floor(GOAL_VERIFICATION_TIMEOUT_MS / 3);
const EVIDENCE_PATCH_FILES = 5;

/** Races a read against a deadline and the caller's abort signal. */
function withDeadline<T>(
  promise: Promise<T>,
  ms: number,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Goal verification was cancelled"));
      return;
    }
    const onAbort = () => {
      cleanup();
      reject(new Error("Goal verification was cancelled"));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Goal verification timed out"));
    }, ms);
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (error) => {
        cleanup();
        reject(error);
      },
    );
  });
}

async function collectDiffEvidence(
  cwd: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  try {
    const index = await withDeadline(
      gitDiffFiles(cwd),
      EVIDENCE_TIMEOUT_MS,
      signal,
    );
    const summary = goalDiffSummary(index);
    const changed = (index.files ?? [])
      .filter((file) => file.status !== "deleted")
      .slice(0, EVIDENCE_PATCH_FILES);
    if (changed.length === 0) return summary;
    const diffs = await withDeadline(
      Promise.allSettled(
        changed.map((file) =>
          gitFileDiff(cwd, file.relative, file.staged ? "staged" : "unstaged"),
        ),
      ),
      EVIDENCE_TIMEOUT_MS,
      signal,
    );
    const patches = diffs.flatMap((result, position) =>
      result.status === "fulfilled"
        ? [{ ...result.value, relative: changed[position]!.relative }]
        : [],
    );
    const patchSummary = goalPatchSummary(patches);
    return patchSummary ? `${summary}\n\n${patchSummary}` : summary;
  } catch {
    // Not every project is a git checkout, and evidence reads are bounded so a
    // slow repository cannot consume the verifier's whole timeout.
    return undefined;
  }
}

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
  const startedAt = Date.now();
  const diffSummary = context?.cwd
    ? await collectDiffEvidence(context.cwd, context.signal)
    : undefined;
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
  const remaining = Math.max(
    1_000,
    GOAL_VERIFICATION_TIMEOUT_MS - (Date.now() - startedAt),
  );
  try {
    const output = await runHarnessTextPrompt({
      harness,
      cwd: context?.cwd ?? ".",
      providerAccountId: context?.providerAccountId,
      // Read-only intent makes the runner deny edits (Claude plan mode, Codex
      // read-only, OpenCode plan agent) instead of trusting the prompt alone.
      intent: "plan",
      prompt,
      timeoutMs: remaining,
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
      // The server refuses the transition if the goal was replaced while the
      // verifier ran, so stale evidence can never mark a newer goal achieved.
      expectedGoal: current?.goal,
      expectedStartedAt: current?.startedAt,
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
