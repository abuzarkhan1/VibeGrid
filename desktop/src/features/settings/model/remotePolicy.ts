import { invoke } from "@tauri-apps/api/core";

/**
 * A signed, time-bounded document published by the operator. The host accepts
 * only known features and providers, one revision per document, and at most
 * thirty days of validity, so a stale copy cannot be replayed as current.
 */
export type RemotePolicy = {
  version: number;
  revision: number;
  issuedAt: number;
  expiresAt: number;
  disabledFeatures: string[];
  disabledProviders: string[];
  minimumVersion: string;
};

/** The policy in force now, re-verified against its signature and expiry. */
export async function loadRemotePolicy(): Promise<RemotePolicy | null> {
  try {
    return await invoke<RemotePolicy | null>("remote_policy_status");
  } catch {
    return null;
  }
}

/** Fetches, verifies and stores a fresh policy; null means none is published. */
export async function refreshRemotePolicy(): Promise<RemotePolicy | null> {
  try {
    return await invoke<RemotePolicy | null>("remote_policy_fetch");
  } catch {
    return null;
  }
}

/** One honest line for Settings: what is paused, and until when. */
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
