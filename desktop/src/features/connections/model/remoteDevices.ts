// FILE: remoteDevices.ts
// Purpose: The devices allowed to reach one machine, and revoking one. The list
//          is the host's own record; nothing here is a credential, and nothing
//          is decided on this desktop.
// Layer: model

import { remoteRequest } from "./connections";

export type RemoteDevice = {
  id: string;
  name: string;
  /** Proves itself with a key, rather than its credential alone. */
  hasKey: boolean;
  /** The key's fingerprint, e.g. `4f2a9c1e…`, so a person can compare it with
   * the desktop that holds it. Null when there is no key. */
  keyId: string | null;
  /** When the key was bound, in ms. Zero when it never was. */
  keyAdded: number;
  /** Last request, in ms since the Unix epoch. Zero means never used. */
  lastUsed: number;
  /** The device this desktop is using right now. */
  current: boolean;
};

export async function listRemoteDevices(machineId: string): Promise<RemoteDevice[]> {
  const result = await remoteRequest<{ devices: RemoteDevice[] }>(machineId, "devices.list");
  return Array.isArray(result?.devices) ? result.devices : [];
}

/** Ask the host to invalidate one device. Returns whether it was found: a device
 * revoked on the host already is not an error. */
export async function revokeRemoteDevice(
  machineId: string,
  deviceId: string,
): Promise<boolean> {
  const result = await remoteRequest<{ revoked: boolean }>(machineId, "devices.revoke", {
    deviceId,
  });
  return result?.revoked === true;
}

/** When a device was last seen, in words. Resolved to the minute: the point is
 * to recognise a device, not to audit it. */
export function describeLastUsed(lastUsed: number, now = Date.now()): string {
  if (!lastUsed) return "Never used";
  const minutes = Math.floor((now - lastUsed) / 60_000);
  // A clock that is ahead of ours should not read as the future.
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
  return new Date(lastUsed).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/** When a device's key appeared. Empty when it has none: the row says nothing
 * rather than "Key added 0 minutes ago". */
export function describeKeyAdded(keyAdded: number, now = Date.now()): string {
  if (!keyAdded) return "";
  const minutes = Math.floor((now - keyAdded) / 60_000);
  if (minutes < 1) return "Key added just now";
  if (minutes < 60) return `Key added ${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Key added ${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `Key added ${days} day${days === 1 ? "" : "s"} ago`;
}

/** What a revoked device loses, in the words of the confirmation. */
export function revocationWarning(device: RemoteDevice): string {
  if (device.current) {
    return `${device.name} is this computer. Revoking it removes this desktop's access; connect again with a new credential to restore it.`;
  }
  return `${device.name} will lose access to this machine immediately. Its open requests fail, but the host and its sessions keep running.`;
}
