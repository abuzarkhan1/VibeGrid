// FILE: features/orchestration/model/headlessOrchestration.ts
// Purpose: App-side entry points for headless (CI/automation) orchestration
//          runs: create/attach a scoped credential, bind it to an
//          orchestration run in this window, list status and revoke it.
// Layer: Orchestration model
// Exports: types, action presets, create/attach/list/revoke helpers

import { invoke } from "@tauri-apps/api/core";
import type { HarnessId } from "../../sessions/model/session";
import { orchestrator } from "./orchestration";

/** Mirrors `control_cli::ACTIONS` in the Rust control host. */
export const HEADLESS_ACTIONS = [
  "list",
  "delegate",
  "get",
  "steer",
  "message",
  "retry",
  "cancel",
  "wait",
  "review",
  "finish",
  "respond",
  "answer",
] as const;

/** Read-only inspection preset for CI status polling. */
export const HEADLESS_READ_ONLY_ACTIONS = ["list", "get", "wait"] as const;

export type HeadlessGrantInfo = {
  runId: string;
  namespace: string;
  endpoint: string;
  token: string;
  workspaceRoot: string;
  additionalRoots: string[];
  actions: string[];
  timeoutSeconds: number;
  expiresInSeconds: number;
  attached: boolean;
};

export type HeadlessStatus = {
  runId: string;
  workspaceRoot: string;
  additionalRoots: string[];
  actions: string[];
  attached: boolean;
  workers: string[];
  remainingSeconds: number;
};

export type HeadlessRevoke = {
  runId: string;
  revoked: boolean;
  releasedSessions: string[];
};

export type CreateHeadlessRunOptions = {
  cwd: string;
  allowedHarnesses: HarnessId[];
  maxWorkers: number;
  runId?: string;
  additionalRoots?: string[];
  actions?: string[];
  timeoutSeconds?: number;
};

/**
 * Create a scoped headless credential in the Rust control host and bind it to
 * a new orchestration run in this window. The credential's host window is the
 * window that calls this function, so worker creation and replies stay bound
 * to the same app window.
 */
export async function createHeadlessRun(
  options: CreateHeadlessRunOptions,
): Promise<HeadlessGrantInfo> {
  const info = await invoke<HeadlessGrantInfo>("control_headless_create", {
    cwd: options.cwd,
    runId: options.runId ?? null,
    additionalRoots: options.additionalRoots?.length
      ? options.additionalRoots
      : null,
    actions: options.actions ?? null,
    timeoutSeconds: options.timeoutSeconds ?? null,
  });
  try {
    await orchestrator.startHeadless(
      info.runId,
      info.workspaceRoot,
      options.allowedHarnesses,
      options.maxWorkers,
    );
  } catch (error) {
    await invoke("control_headless_revoke", { runId: info.runId }).catch(
      () => undefined,
    );
    throw error;
  }
  return info;
}

/**
 * Attach a scoped headless credential to an existing window-bound lead run.
 * The lead keeps its normal control token; the headless token is scoped to the
 * run's workspace and the requested action subset.
 */
export async function attachHeadlessRun(
  leadId: string,
  options: { actions?: string[]; timeoutSeconds?: number } = {},
): Promise<HeadlessGrantInfo> {
  return invoke<HeadlessGrantInfo>("control_headless_attach", {
    leadId,
    actions: options.actions ?? null,
    timeoutSeconds: options.timeoutSeconds ?? null,
  });
}

/** List active headless grants without tokens. */
export async function listHeadlessRuns(
  runId?: string,
): Promise<HeadlessStatus[]> {
  const runs = await invoke<HeadlessStatus[] | undefined>(
    "control_headless_status",
    { runId: runId ?? null },
  );
  return Array.isArray(runs) ? runs : [];
}

/** Revoke a headless credential, stop its run and release its workers. */
export async function revokeHeadlessRun(
  runId: string,
): Promise<HeadlessRevoke> {
  const result = await invoke<HeadlessRevoke>("control_headless_revoke", {
    runId,
  });
  if (orchestrator.run(runId)?.headless) await orchestrator.stopRun(runId);
  return result;
}
