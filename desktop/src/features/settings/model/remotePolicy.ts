import { invoke } from "@tauri-apps/api/core";

export type RemotePolicy = {
  version: number;
  revision: number;
  issuedAt: number;
  expiresAt: number;
  disabledFeatures: string[];
  disabledProviders: string[];
  minimumVersion: string;
};

export async function loadRemotePolicy(): Promise<RemotePolicy | null> {
  try {
    return await invoke<RemotePolicy | null>("remote_policy_status");
  } catch {
    return null;
  }
}

export async function refreshRemotePolicy(): Promise<RemotePolicy | null> {
  try {
    return await invoke<RemotePolicy | null>("remote_policy_fetch");
  } catch {
    return null;
  }
}

export function remotePolicySummary(policy: RemotePolicy | null): string {
  if (!policy) return "No operator policy applies to this build.";
  const paused = [...policy.disabledFeatures, ...policy.disabledProviders];
  const until = new Date(policy.expiresAt * 1000);
  const expires = Number.isNaN(until.getTime())
    ? "an unknown date"
    : until.toISOString().slice(0, 10);
  if (paused.length === 0)
    return `Revision ${policy.revision}, nothing paused, valid until ${expires}.`;
  return `Revision ${policy.revision}: ${paused.join(", ")} paused until ${expires}.`;
}
