import { remoteRequest } from "./connections";

export type RemoteDevice = {
  id: string;
  name: string;
  hasKey: boolean;
  keyId: string | null;
  keyAdded: number;
  lastUsed: number;
  current: boolean;
};

export async function listRemoteDevices(machineId: string): Promise<RemoteDevice[]> {
  const result = await remoteRequest<{ devices: RemoteDevice[] }>(machineId, "devices.list");
  return Array.isArray(result?.devices) ? result.devices : [];
}

export async function revokeRemoteDevice(
  machineId: string,
  deviceId: string,
): Promise<boolean> {
  const result = await remoteRequest<{ revoked: boolean }>(machineId, "devices.revoke", {
    deviceId,
  });
  return result?.revoked === true;
}

export function describeLastUsed(lastUsed: number, now = Date.now()): string {
  if (!lastUsed) return "Never used";
  const minutes = Math.floor((now - lastUsed) / 60_000);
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

export function revocationWarning(device: RemoteDevice): string {
  if (device.current) {
    return `${device.name} is this computer. Revoking it removes this desktop's access; connect again with a new credential to restore it.`;
  }
  return `${device.name} will lose access to this machine immediately. Its open requests fail, but the host and its sessions keep running.`;
}
