import { useCallback, useEffect, useState } from "react";
import {
  describeKeyAdded,
  describeLastUsed,
  listRemoteDevices,
  revocationWarning,
  revokeRemoteDevice,
  type RemoteDevice,
} from "../model/remoteDevices";
import { HOST_CAPABILITY, hostSupports } from "../model/remoteCapabilities";
import type { HostDescriptor, RemoteMachine } from "../model/protocol";

const row =
  "flex items-center justify-between gap-3 border-b border-stroke/60 px-4 py-2.5 last:border-b-0";

export function RemoteDevicesPanel({
  machine,
  host,
}: {
  machine: RemoteMachine;
  host: HostDescriptor | undefined;
}) {
  const canManage = hostSupports(host, HOST_CAPABILITY.devicesManage);
  const [devices, setDevices] = useState<RemoteDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState<string>();
  const [revoking, setRevoking] = useState(false);
  const confirmingDevice = devices.find((device) => device.id === confirming);

  const load = useCallback(async () => {
    if (!canManage) return;
    setLoading(true);
    setError("");
    try {
      setDevices(await listRemoteDevices(machine.id));
    } catch (reason) {
      setError(String(reason));
    } finally {
      setLoading(false);
    }
  }, [canManage, machine.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const revoke = async (device: RemoteDevice) => {
    setRevoking(true);
    setError("");
    try {
      const revoked = await revokeRemoteDevice(machine.id, device.id);
      setConfirming(undefined);
      await load();
      if (!revoked) {
        setError(`${device.name} was not on this machine any more.`);
      }
    } catch (reason) {
      setError(String(reason));
    } finally {
      setRevoking(false);
    }
  };

  if (!canManage)
    return (
      <p
        className="border-t border-stroke/60 px-4 py-3 text-[12px] text-content/50"
        data-setting-id={`devices-unavailable-${machine.id}`}
      >
        {host
          ? `${machine.name} is too old to list its devices. Update the host to see and revoke them.`
          : `Reading what ${machine.name} can do…`}
      </p>
    );

  return (
    <div
      role="group"
      aria-label={`Devices allowed to reach ${machine.name}`}
      className="border-t border-stroke/60 bg-content/2"
      data-setting-id={`devices-panel-${machine.id}`}
    >
      <p className="px-4 pt-3 text-[12px] leading-relaxed text-content-muted">
        Revoking a device takes effect immediately. Sessions keep running.
      </p>
      {loading ? (
        <p className="px-4 py-3 text-[12px] text-content-muted">Reading devices…</p>
      ) : error && devices.length === 0 ? (
        <p className="px-4 py-3 text-[12px] text-danger" role="alert">
          {error}
        </p>
      ) : devices.length === 0 ? (
        <p className="px-4 py-3 text-[12px] text-content-muted">
          This machine has no other devices.
        </p>
      ) : (
        <ul className="mt-2">
          {devices.map((device) => (
            <li key={device.id} className={row}>
              <div className="min-w-0">
                <p className="truncate text-[13px] text-content">
                  {device.name}
                  {device.current ? (
                    <span className="ml-2 text-[11px] text-content-muted">
                      This computer
                    </span>
                  ) : null}
                </p>
                <p className="text-[11px] text-content-muted">
                  {describeLastUsed(device.lastUsed)}
                  {device.keyId ? ` · key ${device.keyId}` : ""}
                  {describeKeyAdded(device.keyAdded)
                    ? ` · ${describeKeyAdded(device.keyAdded)}`
                    : ""}
                </p>
              </div>
              <button
                className="shrink-0 rounded-lg px-2 py-1 text-[12px] font-medium text-danger hover:bg-danger/10 disabled:opacity-40"
                data-setting-id={`revoke-device-${device.id}`}
                disabled={revoking}
                onClick={() => {
                  setError("");
                  setConfirming(device.id);
                }}
              >
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}
      {confirmingDevice ? (
        <div
          role="group"
          aria-label={`Confirm revoking ${confirmingDevice.name}`}
          className="flex flex-col gap-2 border-t border-stroke bg-content/3 px-4 py-3 text-[12px] leading-relaxed text-content/60"
        >
          <p>{revocationWarning(confirmingDevice)}</p>
          <div className="flex flex-wrap gap-2">
            <button
              className="rounded-lg bg-danger/15 px-3 py-1.5 text-[12px] font-medium text-danger hover:bg-danger/25 disabled:opacity-40"
              data-setting-id="confirm-revoke-device"
              disabled={revoking}
              onClick={() => void revoke(confirmingDevice)}
            >
              Revoke access
            </button>
            <button
              className="px-3 py-1.5 text-[12px] text-content-muted"
              disabled={revoking}
              onClick={() => setConfirming(undefined)}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {error && devices.length > 0 ? (
        <p className="px-4 py-2 text-[12px] text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
