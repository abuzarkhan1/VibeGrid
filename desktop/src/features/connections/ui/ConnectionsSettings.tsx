import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { Internet, Loader, Plus, Trash2 } from "../../../shared/ui/icons";
import { trackFeatureAction } from "../../telemetry/telemetry";
import {
  loadRemoteAutoReconnect,
  saveRemoteAutoReconnect,
} from "../../settings/model/displayPrefs";
import { SecondaryButton } from "../../../shared/ui/SecondaryButton";
import { Group, Row } from "../../settings/ui/settingsPrimitives";
import { HostSettingsEditor } from "./HostSettingsEditor";
import { RemoteDevicesPanel } from "./RemoteDevicesPanel";
import {
  connectMachine,
  disconnectMachine,
  pairTunnel,
  refreshRemoteMachines,
  remoteRequest,
  useRemoteMachines,
} from "../model/connections";
import { hostUpdateHint } from "../model/remoteCapabilities";
import {
  REMOTE_PROVIDERS,
  remoteMachineRoute,
  type HostDescriptor,
  type RemoteMachine,
  type SshSetup,
} from "../model/protocol";

const input =
  "w-full rounded-md border border-stroke bg-content/[0.04] px-3 py-2 text-[13px] text-content outline-none placeholder:text-content-muted focus:border-content/30";
const button =
  "rounded-lg bg-selection px-3 py-1.5 text-[12px] font-medium text-content hover:bg-selection-hover disabled:opacity-40";

export function ConnectionsSettings() {
  const { machines, loaded } = useRemoteMachines();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [port, setPort] = useState("");
  const [jobId, setJobId] = useState<string>();
  const [job, setJob] = useState<SshSetup>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [manualError, setManualError] = useState("");
  const [manualNotice, setManualNotice] = useState("");
  const [answer, setAnswer] = useState("");
  const [answering, setAnswering] = useState(false);
  const [status, setStatus] = useState<Record<string, string>>({});
  const [link, setLink] = useState<
    Record<string, { state: string; attempt?: number; lastError?: string }>
  >({});
  const [autoReconnect, setAutoReconnect] = useState(loadRemoteAutoReconnect);
  const [reconnectSaving, setReconnectSaving] = useState(false);
  const [needsUpdate, setNeedsUpdate] = useState<Record<string, boolean>>({});
  const [hosts, setHosts] = useState<Record<string, HostDescriptor>>({});
  const [updatingMachine, setUpdatingMachine] = useState<string>();
  const [removing, setRemoving] = useState<string>();
  const [settingsFor, setSettingsFor] = useState<string | null>(null);
  const [devicesFor, setDevicesFor] = useState<string | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [url, setUrl] = useState("http://127.0.0.1:3774");
  const [token, setToken] = useState("");
  const [hostname, setHostname] = useState("");
  const [code, setCode] = useState("");
  const [pairing, setPairing] = useState(false);
  const alive = useRef(true);
  const currentJob = useRef<string | undefined>(undefined);
  const submitting = useRef(false);
  const progress = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void invoke("remote_set_auto_reconnect", {
      on: loadRemoteAutoReconnect(),
    }).catch((reason) => {
      if (alive.current)
        setError(`Could not apply reconnect preference: ${String(reason)}`);
    });
    alive.current = true;
    return () => {
      alive.current = false;
      if (currentJob.current)
        void invoke("remote_ssh_cancel", { jobId: currentJob.current }).catch(
          () => {},
        );
    };
  }, []);
  useEffect(() => {
    if (!jobId) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await invoke<SshSetup>("remote_ssh_poll", { jobId });
        if (disposed) return;
        setJob(next);
        if (next.done) {
          currentJob.current = undefined;
          submitting.current = false;
          setBusy(false);
          setJobId(undefined);
          setAnswer("");
          if (next.error) {
            trackFeatureAction("remote", "remote_ssh_setup_failed");
            setError(next.error);
          }
          else if (next.machine) {
            trackFeatureAction("remote", "remote_ssh_setup_completed");
            setAdding(false);
            setTarget("");
            setName("");
            setPort("");
            setNotice(
              updatingMachine
                ? `${next.machine.name} was updated and reconnected.`
                : `${next.machine.name} is connected. To work on it, click + next to Projects in the project rail and choose Open folder on a machine.`,
            );
            setUpdatingMachine(undefined);
            setStatus((current) => ({
              ...current,
              [next.machine!.id]: "Connected",
            }));
            refreshRemoteMachines();
          }
          return;
        }
      } catch (reason) {
        if (disposed) return;
        trackFeatureAction("remote", "remote_ssh_status_failed");
        setError(String(reason));
        void invoke("remote_ssh_cancel", { jobId }).catch(() => {});
        currentJob.current = undefined;
        submitting.current = false;
        setBusy(false);
        setJobId(undefined);
        return;
      }
      timer = setTimeout(() => void poll(), 350);
    };
    void poll();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [jobId, updatingMachine]);
  useEffect(() => {
    setAnswer("");
    setAnswering(false);
    if (job?.prompt)
      progress.current?.scrollIntoView?.({
        block: "nearest",
        behavior: "smooth",
      });
  }, [job?.prompt?.id]);
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      if (!busy)
        await Promise.all(
          machines.map(async (machine) => {
            let label = "Connected";
            try {
              const host = await remoteRequest<HostDescriptor>(
                machine.id,
                "environment.describe",
                { supportedProviders: REMOTE_PROVIDERS },
              );
              if (host.environmentId !== machine.environmentId)
                throw new Error("Host identity changed");
              if (!host.providers.length)
                label = "Connected · install a supported provider on the host";
              const hint = hostUpdateHint(host);
              const update = hint !== null;
              if (hint) label = hint;
              if (!disposed) {
                setNeedsUpdate((current) => ({
                  ...current,
                  [machine.id]: update,
                }));
                setHosts((current) => ({ ...current, [machine.id]: host }));
              }
            } catch (reason) {
              const message =
                reason instanceof Error ? reason.message : String(reason);
              label = message || "Offline · reconnect to check access";
            }
            if (!disposed)
              setStatus((current) => ({ ...current, [machine.id]: label }));
          }),
        );
      try {
        const rows =
          await invoke<
            {
              id: string;
              state: string;
              attempt?: number;
              lastError?: string;
            }[]
          >("remote_health");
        if (!disposed)
          setLink(Object.fromEntries(rows.map((row) => [row.id, row])));
      } catch {
      }
      if (!disposed) timer = setTimeout(() => void check(), 10_000);
    };
    void check();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [machines, busy]);
  const begin = async (machine?: RemoteMachine, upgrade = false) => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    setJob(undefined);
    setUpdatingMachine(upgrade ? machine?.id : undefined);
    trackFeatureAction("remote", "remote_ssh_setup_started");
    try {
      const id = machine
        ? await invoke<string>("remote_ssh_reconnect", {
            machineId: machine.id,
            ...(upgrade ? { upgrade: true } : {}),
          })
        : await invoke<string>("remote_ssh_begin", {
            target: target.trim(),
            name: name.trim(),
            port: port ? Number(port) : null,
          });
      if (!alive.current) {
        await invoke("remote_ssh_cancel", { jobId: id });
        return;
      }
      currentJob.current = id;
      setJobId(id);
    } catch (reason) {
      trackFeatureAction("remote", "remote_ssh_setup_failed");
      submitting.current = false;
      if (alive.current) {
        setError(String(reason));
        setBusy(false);
      }
    }
  };
  const respond = async (value: string) => {
    if (!jobId || !job?.prompt || answering) return;
    setAnswering(true);
    setError("");
    try {
      await invoke("remote_ssh_answer", {
        jobId,
        promptId: job.prompt.id,
        answer: value,
      });
      setAnswer("");
    } catch (reason) {
      setError(String(reason));
      setAnswering(false);
    }
  };
  const remove = async (machine: RemoteMachine, revoke: boolean) => {
    setError("");
    setNotice("");
    setRevoking(true);
    try {
      if (revoke) {
        try {
          await remoteRequest(machine.id, "devices.revokeSelf");
        } catch (reason) {
          throw new Error(
            `Could not revoke access, so ${machine.name} was not removed: ${String(reason)}. Reconnect and try again, or remove it from this desktop only and revoke it on the host with vibegrid-host devices and vibegrid-host revoke <device-id>.`,
          );
        }
      }
      await disconnectMachine(machine.id);
      setRemoving(undefined);
      setNotice(
        revoke
          ? `${machine.name} was removed and this desktop's access was revoked. The host and its sessions keep running.`
          : `${machine.name} was removed from this desktop. The host and its sessions keep running, and it still accepts this desktop's credential.`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (alive.current) setRevoking(false);
    }
  };
  return (
    <>
      <Group
        id="remote-machines"
        title="Your machines"
        description="Agents keep running on the host after you close VibeGrid."
        action={
          !adding ? (
            <SecondaryButton
              disabled={busy}
              onClick={() => {
                setAdding(true);
                setError("");
                setNotice("");
              }}
            >
              <Plus className="size-3.5" strokeWidth={1.75} />
              Add machine
            </SecondaryButton>
          ) : null
        }
      >
        <Row
          id="remote-auto-reconnect"
          label="Reconnect automatically"
          description="Revive dropped links to remote hosts when connectivity returns."
        >
          <label className="relative inline-flex cursor-pointer items-center">
            <input
              type="checkbox"
              aria-label="Reconnect automatically"
              className="peer sr-only"
              checked={autoReconnect}
              disabled={reconnectSaving}
              onChange={(event) => {
                const on = event.target.checked;
                setReconnectSaving(true);
                setError("");
                void invoke("remote_set_auto_reconnect", { on })
                  .then(() => {
                    saveRemoteAutoReconnect(on);
                    setAutoReconnect(on);
                  })
                  .catch((reason) =>
                    setError(`Could not update reconnect: ${String(reason)}`),
                  )
                  .finally(() => setReconnectSaving(false));
              }}
            />
            <span
              aria-hidden
              className="setting-switch relative h-5 w-8 shrink-0 rounded-full bg-content/20 motion-safe:transition-colors peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring peer-disabled:opacity-40"
            />
            <span
              aria-hidden
              className="pointer-events-none absolute left-0.5 top-0.5 size-4 rounded-full bg-white shadow-sm motion-safe:transition-transform peer-checked:translate-x-3 peer-checked:bg-accent-foreground peer-disabled:opacity-40"
            />
          </label>
        </Row>
        {machines.length > 0 ? (
          <div className="divide-y divide-stroke border-b border-stroke last:border-b-0">
            {machines.map((machine) => (
              <div key={machine.id}>
                <div className="flex items-center gap-3 px-3 py-3.5">
                <Internet className="size-5 shrink-0 text-content/45" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium">
                    {machine.name}
                  </div>
                  <div className="mt-1 truncate text-[12px] text-content-muted">
                    {remoteMachineRoute(machine)}
                  </div>
                  <div className="mt-1 break-words text-[12px] text-content-muted">
                    {link[machine.id]?.state === "reviving"
                      ? `Reconnecting… (${link[machine.id]?.attempt ?? 1} of 2)`
                      : link[machine.id]?.state === "offline"
                        ? (link[machine.id]?.lastError ??
                          "Offline · reconnect to check access")
                        : (status[machine.id] ?? "Checking connection…")}
                  </div>
                  {machine.ssh && needsUpdate[machine.id] ? (
                    <div className="mt-1 text-[11px] text-content-muted">
                      Updating restarts the host and interrupts active agent
                      turns.
                    </div>
                  ) : null}
                </div>
                {machine.ssh && (
                  <div className="flex shrink-0 items-center gap-2">
                    {needsUpdate[machine.id] ? (
                      <button
                        className={button}
                        disabled={busy}
                        title="Downloads the matching host package and restarts the host; active agent turns will be interrupted"
                        onClick={() => void begin(machine, true)}
                      >
                        Update Host
                      </button>
                    ) : null}
                    <button
                      className={button}
                      disabled={busy}
                      onClick={() => void begin(machine)}
                    >
                      Reconnect
                    </button>
                  </div>
                )}
                <button
                  disabled={busy || revoking}
                  className="rounded p-2 text-content/40 hover:bg-selection hover:text-content disabled:opacity-40"
                  aria-label={`Remove ${machine.name}`}
                  title="Remove connection…"
                  onClick={() => {
                    setError("");
                    setRemoving(machine.id);
                  }}
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stroke px-3 py-3">
                <span className="min-w-0 flex-[1_1_14rem] break-words text-[12px] text-content-muted">
                  Settings saved on {machine.name} apply to every desktop
                  connected to it.
                </span>
                <button
                  className="max-w-full truncate rounded-lg border border-stroke px-2.5 py-1.5 text-[12px] font-medium text-content hover:bg-content/10"
                  data-setting-id={`host-settings-${machine.id}`}
                  onClick={() =>
                    setSettingsFor((current) =>
                      current === machine.id ? null : machine.id,
                    )
                  }
                >
                  {settingsFor === machine.id ? "Hide" : "Edit"} {machine.name}{" "}
                  settings
                </button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stroke px-3 py-3">
                <span className="min-w-0 flex-[1_1_14rem] text-[12px] text-content-muted">
                  Every device with its own credential is listed here. Revoking
                  one takes effect on {machine.name} immediately.
                </span>
                <button
                  className="max-w-full truncate rounded-lg border border-stroke px-2.5 py-1.5 text-[12px] font-medium text-content hover:bg-content/10"
                  data-setting-id={`devices-toggle-${machine.id}`}
                  onClick={() =>
                    setDevicesFor((current) =>
                      current === machine.id ? null : machine.id,
                    )
                  }
                >
                  {devicesFor === machine.id ? "Hide" : "Show"} devices
                </button>
              </div>
              {settingsFor === machine.id ? (
                <HostSettingsEditor
                  machine={machine}
                  host={hosts[machine.id]}
                />
              ) : null}
              {devicesFor === machine.id ? (
                <RemoteDevicesPanel
                  machine={machine}
                  host={hosts[machine.id]}
                />
              ) : null}
              {removing === machine.id && (
                <div
                  role="group"
                  aria-label={`Confirm removing ${machine.name}`}
                  className="flex flex-col gap-3 border-t border-stroke bg-content/3 px-4 py-4 text-[12px] leading-relaxed text-content/60"
                >
                  <p className="text-[13px] font-medium text-content">
                    Remove {machine.name} from this desktop?
                  </p>
                  <p>
                    Disconnects this desktop. The host and its sessions keep
                    running.
                  </p>
                  <p>
                    Removing alone leaves this desktop’s credential valid on the
                    host. Revoke access to invalidate it first; the machine must
                    be reachable.
                  </p>
                  <p>
                    To stop the host and turn off its background service, run{" "}
                    <code className="rounded bg-content/10 px-1">
                      ~/.vibegrid-host/bin/vibegrid-host service uninstall
                    </code>{" "}
                    on that machine (
                    <code className="rounded bg-content/10 px-1">
                      %USERPROFILE%\.vibegrid-host\bin\vibegrid-host.cmd service
                      uninstall
                    </code>{" "}
                    on Windows). Its sessions and history are kept.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      className={button}
                      disabled={revoking}
                      onClick={() => void remove(machine, true)}
                    >
                      Revoke access and remove
                    </button>
                    <button
                      className={button}
                      disabled={revoking}
                      onClick={() => void remove(machine, false)}
                    >
                      Remove from this desktop only
                    </button>
                    <button
                      className="px-3 py-2 text-[13px] text-content-muted"
                      disabled={revoking}
                      onClick={() => setRemoving(undefined)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      ) : loaded && !adding ? (
        <div className="px-3 py-6 text-center text-[12px] text-content-muted">
          Add your always-on Windows, Mac, or Linux machine to get started.
        </div>
      ) : null}
      {adding && (
        <form
          className="flex flex-col gap-4 border-b border-stroke px-3 py-4 last:border-b-0"
          onSubmit={(event) => {
            event.preventDefault();
            void begin();
          }}
        >
          <div className="flex items-center justify-between">
            <h3 className="text-[14px] font-medium">Connect through SSH</h3>
            <span className="rounded bg-selection px-2 py-1 text-[11px] text-content/60">
              SSH
            </span>
          </div>
          <label className="flex flex-col gap-1.5 text-[12px] text-content/65">
            SSH address
            <input
              autoFocus
              required
              disabled={busy}
              className={input}
              value={target}
              onChange={(event) => setTarget(event.target.value)}
              placeholder="user@my-mac-mini or an SSH alias"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-[12px] text-content/65">
            Name <span className="sr-only">(optional)</span>
            <input
              disabled={busy}
              className={input}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Optional, e.g. Home Mac mini"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
            />
          </label>
          <details className="text-[12px] text-content-muted">
            <summary className="cursor-pointer">Advanced</summary>
            <label className="mt-3 flex max-w-40 flex-col gap-1.5">
              SSH port
              <input
                disabled={busy}
                type="number"
                min={1}
                max={65535}
                className={input}
                value={port}
                onChange={(event) => setPort(event.target.value)}
                placeholder="From SSH config"
              />
            </label>
          </details>
          <p className="text-[12px] leading-relaxed text-content-muted">
            VibeGrid installs and starts its background host, then connects
            securely. Your SSH keys and config are used automatically. Enable
            SSH on the host and sign in to Codex or Claude Code there. On
            Windows and Mac, keep the host’s desktop account signed in and the
            machine awake. Locking the desktop is fine.
          </p>
          <p className="text-[12px] leading-relaxed text-content-muted">
            On Linux, setup installs a systemd user service and turns on
            lingering for your account (
            <code className="rounded bg-content/10 px-1">
              loginctl enable-linger
            </code>
            ), so the host and your other user services keep running after you
            log out. Without systemd, as in many containers and microVMs, the
            host runs as a background process instead and is started again when
            you reconnect. The host keeps running until you stop it on that
            machine; removing it here only disconnects this desktop.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              className="px-3 py-2 text-[13px] text-content-muted"
              onClick={() => setAdding(false)}
            >
              Cancel
            </button>
            <button className={button} disabled={busy || !target.trim()}>
              {busy ? "Connecting…" : "Connect"}
            </button>
          </div>
        </form>
      )}
      {busy && jobId && (
        <div
          className="flex flex-col gap-3 border-b border-stroke px-3 py-4 last:border-b-0"
          role="status"
          ref={progress}
        >
          <div className="flex items-center gap-2 text-[13px]">
            <Loader className="size-4 animate-spin" />
            {job?.message ?? "Starting connection…"}
          </div>
          {job?.prompt && (
            <form
              className="flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                void respond(job.prompt!.confirm ? "yes" : answer);
              }}
            >
              <p className="whitespace-pre-wrap break-words text-[12px] leading-relaxed text-content/70">
                {job.prompt.message}
              </p>
              {!job.prompt.confirm && (
                <input
                  key={job.prompt.id}
                  autoFocus
                  type="password"
                  aria-label="SSH password or passphrase"
                  autoComplete="off"
                  disabled={answering}
                  className={input}
                  value={answer}
                  onChange={(event) => setAnswer(event.target.value)}
                />
              )}
              <div className="flex gap-2">
                <button className={button} disabled={answering}>
                  {job.prompt.confirm ? "Trust host and continue" : "Continue"}
                </button>
                {job.prompt.confirm && (
                  <button
                    type="button"
                    className={button}
                    disabled={answering}
                    onClick={() => void respond("no")}
                  >
                    Reject
                  </button>
                )}
              </div>
            </form>
          )}
          <button
            type="button"
            className="self-start text-[12px] text-content-muted hover:text-content"
            onClick={() => {
              if (jobId)
                void invoke("remote_ssh_cancel", { jobId }).catch((reason) =>
                  setError(String(reason)),
                );
            }}
          >
            Cancel connection
          </button>
        </div>
      )}
      {error && (
        <p
          role="alert"
          className="mx-3 my-3 whitespace-pre-wrap break-words rounded-lg bg-state-danger/10 p-3 text-[12px] leading-relaxed text-state-danger"
        >
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="px-3 py-3 text-[12px] text-state-done">
          {notice}
        </p>
      )}
      </Group>

      <Group
        title="Manual connection"
        description="Pair through a Cloudflare tunnel or connect directly to an existing host URL."
      >
        <details className="border-b border-stroke px-3 py-3.5 text-[12px] text-content-muted last:border-b-0">
          <summary className="cursor-pointer text-[13px] font-medium text-content">
            Connect through a Cloudflare tunnel
          </summary>
          <form
            className="mt-4 flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (pairing) return;
              setPairing(true);
              setManualError("");
              setManualNotice("");
              void pairTunnel("", hostname, code)
                .then((machine) => {
                  setHostname("");
                  setCode("");
                  setManualNotice(`${machine.name} is connected.`);
                })
                .catch((reason) => setManualError(String(reason)))
                .finally(() => setPairing(false));
            }}
          >
            <label>
              Tunnel hostname
              <input
                required
                disabled={pairing}
                className={`${input} mt-1`}
                value={hostname}
                onChange={(event) => setHostname(event.target.value)}
                placeholder="mac-mini.example.com"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <label>
              Pairing code
              <input
                required
                disabled={pairing}
                type="password"
                aria-label="Pairing code"
                autoComplete="off"
                spellCheck={false}
                className={`${input} mt-1`}
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
            </label>
            <button
              className={`${button} self-start`}
              disabled={pairing || !hostname.trim() || !code.trim()}
            >
              {pairing ? "Pairing…" : "Connect through tunnel"}
            </button>
            <p className="leading-relaxed">
              On the host, run{" "}
              <code className="rounded bg-content/10 px-1">
                vibegrid-host pair-code
              </code>{" "}
              and enter the code it prints. Codes are single use and expire after
              a few minutes.
            </p>
            <p className="leading-relaxed">
              Cloudflare can see traffic on this connection; this computer’s
              device credential controls access.
            </p>
          </form>
        </details>
        <details className="border-b border-stroke px-3 py-3.5 text-[12px] text-content-muted last:border-b-0">
          <summary className="cursor-pointer text-[13px] font-medium text-content">
            Connect to an existing host by URL
          </summary>
          <form
            className="mt-4 flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (busy) return;
              setBusy(true);
              setManualError("");
              setManualNotice("");
              void connectMachine("", url, token)
                .then((machine) => {
                  setToken("");
                  setManualNotice(`${machine.name} is connected.`);
                })
                .catch((reason) => setManualError(String(reason)))
                .finally(() => setBusy(false));
            }}
          >
            <label>
              Host URL
              <input
                required
                disabled={busy}
                className={`${input} mt-1`}
                value={url}
                onChange={(event) => setUrl(event.target.value)}
              />
            </label>
            <label>
              Device token
              <input
                required
                disabled={busy}
                type="password"
                autoComplete="off"
                className={`${input} mt-1`}
                value={token}
                onChange={(event) => setToken(event.target.value)}
              />
            </label>
            <button className={`${button} self-start`} disabled={busy}>
              Connect by URL
            </button>
          </form>
        </details>
        {manualError && (
          <p
            role="alert"
            className="whitespace-pre-wrap break-words border-b border-stroke px-3 py-3 text-[12px] leading-relaxed text-state-danger last:border-b-0"
          >
            {manualError}
          </p>
        )}
        {manualNotice && (
          <p
            role="status"
            className="border-b border-stroke px-3 py-3 text-[12px] text-state-done last:border-b-0"
          >
            {manualNotice}
          </p>
        )}
      </Group>
    </>
  );
}
