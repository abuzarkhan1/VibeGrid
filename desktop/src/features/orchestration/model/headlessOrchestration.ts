import { invoke } from "@tauri-apps/api/core";
import type { HarnessId } from "../../sessions/model/session";
import { orchestrator } from "./orchestration";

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

export async function listHeadlessRuns(
  runId?: string,
): Promise<HeadlessStatus[]> {
  const runs = await invoke<HeadlessStatus[] | undefined>(
    "control_headless_status",
    { runId: runId ?? null },
  );
  return Array.isArray(runs) ? runs : [];
}

export async function revokeHeadlessRun(
  runId: string,
): Promise<HeadlessRevoke> {
  const result = await invoke<HeadlessRevoke>("control_headless_revoke", {
    runId,
  });
  if (orchestrator.run(runId)?.headless) await orchestrator.stopRun(runId);
  return result;
}
