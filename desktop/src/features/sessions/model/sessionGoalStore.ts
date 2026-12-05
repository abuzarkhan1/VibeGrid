import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { resetGoalContinuations, type SessionGoal } from "./sessionGoal";

const known = new Map<string, SessionGoal | null>();
const pending = new Map<string, Promise<SessionGoal | null>>();
const listeners = new Set<() => void>();

function publish(sessionId: string, goal: SessionGoal | null): void {
  known.set(sessionId, goal);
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

export async function signalSessionGoal(
  sessionId: string,
  outcome: "achieved" | "blocked",
): Promise<SessionGoal | null> {
  const goal = await invoke<SessionGoal | null>("session_goal_signal", {
    sessionId,
    outcome,
  });
  if (goal?.outcome === "achieved") resetGoalContinuations(sessionId);
  publish(sessionId, goal ?? null);
  return goal;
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
