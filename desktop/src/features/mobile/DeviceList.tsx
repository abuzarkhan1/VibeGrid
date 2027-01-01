import { useState } from "react";
import { projectName } from "../../shared/lib/paths";
import { SecondaryButton } from "../../shared/ui/SecondaryButton";
import {
  mobileCloseShell,
  mobileForgetAll,
  mobileGrantShell,
  mobileRenameDevice,
  mobileRevoke,
  mobileSetGrants,
  type MobileDevice,
  type MobileStatus,
} from "../../platform/tauri/mobile";
import { Group } from "../settings/ui/settingsPrimitives";
import { AccessPicker } from "./AccessPicker";
import { operationText, remaining, sameGrants } from "./access";
import { localProjects } from "./projects";
import { useNow } from "./useMobileStatus";

const ACTIVE_MS = 60_000;
const DONE = new Set(["applied", "approved", "changed", "granted"]);

function seenText(seen: number, now: number): string {
  if (!seen) return "Not connected yet";
  if (now - seen < ACTIVE_MS) return "Connected now";
  return `Last seen ${new Date(seen).toLocaleString()}`;
}

function DeviceRow({
  device,
  status,
  now,
  run,
}: {
  device: MobileDevice;
  status: MobileStatus;
  now: number;
  run: (work: () => Promise<unknown>) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [label, setLabel] = useState(device.label);
  const [draft, setDraft] = useState(device.grants);
  const shells = Object.entries(device.grants).filter(([, access]) =>
    access.includes("shell"),
  );
  const leases = status.leases.filter((lease) => lease.device === device.id);
  return (
    <div className="space-y-3 border-b border-stroke px-3 py-3.5 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-ui font-medium text-content">
            {device.label}
          </div>
          <div className="text-ui-sm text-content-muted">
            {seenText(device.seen, now)}
            {" · "}
            {Object.keys(device.grants).map(projectName).join(", ") ||
              "No projects"}
          </div>
        </div>
        <SecondaryButton
          aria-expanded={open}
          onClick={() => {
            setLabel(device.label);
            setDraft(device.grants);
            setOpen((value) => !value);
          }}
        >
          {open ? "Close" : "Change access"}
        </SecondaryButton>
        {removing ? (
          <>
            <SecondaryButton onClick={() => setRemoving(false)}>
              Keep phone
            </SecondaryButton>
            <SecondaryButton
              danger
              onClick={() => void run(() => mobileRevoke(device.id))}
            >
              Remove {device.label}
            </SecondaryButton>
          </>
        ) : (
          <SecondaryButton danger onClick={() => setRemoving(true)}>
            Remove
          </SecondaryButton>
        )}
      </div>
      {removing ? (
        <p className="text-ui-sm text-content-muted">
          The phone loses access right away and any open terminal closes. Agents
          keep running here. Screenshots or text already on the phone stay
          there.
        </p>
      ) : null}
      {open ? (
        <div className="space-y-3">
          <label className="block text-ui-sm text-content-muted">
            Name
            <input
              value={label}
              maxLength={60}
              onChange={(event) => setLabel(event.target.value)}
              className="mt-1 block h-8 w-full max-w-64 rounded-md border border-stroke bg-content/[0.04] px-2 text-ui text-content outline-none focus:border-accent"
            />
          </label>
          <AccessPicker
            projects={[
              ...new Set([...localProjects(), ...Object.keys(device.grants)]),
            ]}
            grants={draft}
            onChange={setDraft}
          />
          <SecondaryButton
            disabled={
              !label.trim() ||
              (label.trim() === device.label && sameGrants(draft, device.grants))
            }
            onClick={() =>
              void run(async () => {
                if (label.trim() !== device.label)
                  await mobileRenameDevice(device.id, label.trim());
                if (!sameGrants(draft, device.grants))
                  await mobileSetGrants(device.id, draft);
                setOpen(false);
              })
            }
          >
            Save access
          </SecondaryButton>
        </div>
      ) : null}
      {shells.map(([project]) => {
        const lease = leases.find((entry) => entry.project === project);
        return (
          <div key={project} className="flex items-center gap-2 text-ui-sm">
            <span className="min-w-0 flex-1 text-content-muted">
              Terminal in {projectName(project)}
              {lease
                ? `, ${lease.open ? "open" : "ready"} for ${remaining(lease.expires, now)}`
                : ""}
            </span>
            {lease ? (
              <SecondaryButton
                danger
                onClick={() => void run(() => mobileCloseShell(lease.id))}
              >
                Close terminal
              </SecondaryButton>
            ) : (
              <SecondaryButton
                onClick={() =>
                  void run(() => mobileGrantShell(device.id, project))
                }
              >
                Allow a terminal
              </SecondaryButton>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function DeviceList({
  status,
  run,
}: {
  status: MobileStatus;
  run: (work: () => Promise<unknown>) => Promise<void>;
}) {
  const [clearing, setClearing] = useState(false);
  const now = useNow(true);
  return (
    <>
      <Group
        id="mobile-devices"
        title="Paired phones"
        description="Changing access takes effect right away, even on an open screen."
        action={
          status.devices.length > 1 ? (
            clearing ? (
              <div className="flex gap-2">
                <SecondaryButton onClick={() => setClearing(false)}>
                  Cancel
                </SecondaryButton>
                <SecondaryButton
                  danger
                  onClick={() =>
                    void run(async () => {
                      await mobileForgetAll();
                      setClearing(false);
                    })
                  }
                >
                  Remove all {status.devices.length} phones
                </SecondaryButton>
              </div>
            ) : (
              <SecondaryButton danger onClick={() => setClearing(true)}>
                Remove all
              </SecondaryButton>
            )
          ) : null
        }
      >
        {status.devices.length > 0 ? (
          status.devices.map((device) => (
            <DeviceRow
              key={device.id}
              device={device}
              status={status}
              now={now}
              run={run}
            />
          ))
        ) : (
          <p className="px-3 py-3.5 text-ui text-content-muted">
            No phones are paired.
          </p>
        )}
      </Group>
      {status.audit.length > 0 ? (
        <Group
          title="Recent phone activity"
          description="What phones did, without message text or file contents."
        >
          <ul className="max-h-80 divide-y divide-stroke overflow-y-auto">
            {status.audit.map((entry, index) => (
              <li
                key={`${entry.at}-${index}`}
                className="flex items-baseline gap-3 px-3 py-2 text-ui-sm"
              >
                <time className="shrink-0 tabular-nums text-content-muted">
                  {new Date(entry.at).toLocaleString()}
                </time>
                <span className="min-w-0 flex-1 truncate text-content">
                  {operationText(entry.operation)}
                  {entry.project ? ` in ${projectName(entry.project)}` : ""}
                </span>
                <span className="shrink-0 text-content-muted">
                  {entry.device}
                  {DONE.has(entry.result) ? "" : `, ${entry.result.replace(/_/g, " ")}`}
                </span>
              </li>
            ))}
          </ul>
        </Group>
      ) : null}
    </>
  );
}
