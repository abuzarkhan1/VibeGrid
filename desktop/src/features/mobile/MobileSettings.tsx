import { useCallback, useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { projectName } from "../../shared/lib/paths";
import { SecondaryButton } from "../../shared/ui/SecondaryButton";
import {
  mobileAcceptOrigin,
  mobileApprovePreview,
  mobileEnable,
  mobileKeepAwake,
  mobileLoginItem,
  mobilePreviewPanes,
  mobileRemovePreview,
  mobileRetry,
  mobileSetLoginItem,
  type MobilePane,
} from "../../platform/tauri/mobile";
import { Group, Row, Toggle } from "../settings/ui/settingsPrimitives";
import { problemText, remaining, signalText } from "./access";
import { DeviceList } from "./DeviceList";
import { PairDialog } from "./PairDialog";
import { localProjects } from "./projects";
import { useMobileStatus, useNow } from "./useMobileStatus";

const TAILSCALE = "https://tailscale.com/download";
const TAILSCALE_DNS = "https://login.tailscale.com/admin/dns";
const SELECT =
  "h-8 rounded-md border border-stroke bg-content/[0.04] px-2 text-ui text-content outline-none focus:border-accent";

export function MobileSettings() {
  const { status, error: loadError, refresh } = useMobileStatus();
  const [error, setError] = useState("");
  const [consent, setConsent] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [login, setLogin] = useState<boolean | null>(null);
  const [panes, setPanes] = useState<MobilePane[]>([]);
  const [project, setProject] = useState(() => localProjects()[0] ?? "");
  const now = useNow(!!status?.keepAwakeUntil);

  const run = useCallback(
    async (work: () => Promise<unknown>) => {
      setError("");
      try {
        await work();
      } catch (cause) {
        setError(String(cause));
      }
      await refresh();
    },
    [refresh],
  );

  useEffect(() => {
    void mobileLoginItem()
      .then(setLogin)
      .catch(() => setLogin(null));
  }, []);

  useEffect(() => {
    if (!status?.enabled) return;
    void mobilePreviewPanes()
      .then(setPanes)
      .catch(() => setPanes([]));
  }, [status]);

  const closePairing = useCallback(() => setPairing(false), []);

  if (!status)
    return (
      <p className="mt-6 text-ui text-content-muted" role="status">
        {loadError || "Checking phone access"}
      </p>
    );

  const problem = status.problem ? problemText(status.problem.code) : null;
  const warnings = signalText(status.signals);
  const awake =
    status.keepAwakeUntil && status.keepAwakeUntil > now
      ? status.keepAwakeUntil
      : null;
  const moved = status.problem?.code === "origin_changed";

  return (
    <>
      {error || loadError ? (
        <p
          role="alert"
          className="mt-6 rounded-md border border-danger-fg/30 bg-danger-fg/10 p-3 text-ui text-danger-fg"
        >
          {error || loadError}
        </p>
      ) : null}
      <Group
        id="mobile-access"
        title="Phone access"
        description="Use your sessions from the VibeGrid Android app. Traffic stays on your private Tailscale network."
      >
        <Row
          label="Allow phones"
          description="Off by default. Phones see only the projects you choose."
        >
          <Toggle
            label="Allow phones"
            on={status.enabled || consent}
            onChange={(on) => {
              if (on) setConsent(true);
              else {
                setConsent(false);
                if (status.enabled)
                  void run(() => mobileEnable(false, status.port));
              }
            }}
          />
        </Row>
        {consent && !status.enabled ? (
          <div className="space-y-3 px-3 py-3.5">
            <p className="text-ui leading-relaxed text-content">
              VibeGrid will open a private HTTPS address on your Tailscale
              network. Paired phones can read the projects you pick, including
              conversations and code. Nothing is published to the internet, and
              no copy goes to a VibeGrid server. Your computer's Tailscale name
              appears in public certificate logs.
            </p>
            <div className="flex flex-wrap gap-2">
              <SecondaryButton
                onClick={() =>
                  void run(async () => {
                    await mobileEnable(true, status.port);
                    setConsent(false);
                  })
                }
              >
                Turn on phone access
              </SecondaryButton>
              <SecondaryButton onClick={() => setConsent(false)}>
                Cancel
              </SecondaryButton>
              <SecondaryButton onClick={() => void openUrl(TAILSCALE)}>
                Get Tailscale
              </SecondaryButton>
            </div>
          </div>
        ) : null}
        {status.enabled ? (
          <>
            <Row
              label={
                status.state === "ready"
                  ? "Ready"
                  : status.state === "checking"
                    ? "Checking Tailscale"
                    : (problem?.title ?? "Needs attention")
              }
              description={
                status.state === "ready"
                  ? (status.origin ?? undefined)
                  : problem?.fix
              }
            >
              {status.state === "ready" ? (
                <SecondaryButton onClick={() => setPairing(true)}>
                  Pair a phone
                </SecondaryButton>
              ) : (
                <>
                  {status.problem?.code === "tailscale_missing" ? (
                    <SecondaryButton onClick={() => void openUrl(TAILSCALE)}>
                      Get Tailscale
                    </SecondaryButton>
                  ) : null}
                  {status.problem?.code === "https_disabled" ? (
                    <SecondaryButton
                      onClick={() => void openUrl(TAILSCALE_DNS)}
                    >
                      Open Tailscale DNS
                    </SecondaryButton>
                  ) : null}
                  {moved && status.problem?.detail ? (
                    <SecondaryButton
                      onClick={() =>
                        void run(() =>
                          mobileAcceptOrigin(status.problem?.detail ?? ""),
                        )
                      }
                    >
                      Use {status.problem.detail}
                    </SecondaryButton>
                  ) : null}
                  <SecondaryButton
                    disabled={status.state === "checking"}
                    onClick={() => void run(mobileRetry)}
                  >
                    Check again
                  </SecondaryButton>
                </>
              )}
            </Row>
            <Row
              label="Port"
              description="Change this only if another service already uses it. Paired phones must pair again after a change."
            >
              <select
                aria-label="Port"
                value={status.port}
                className={SELECT}
                onChange={(event) =>
                  void run(() =>
                    mobileEnable(true, Number(event.target.value)),
                  )
                }
              >
                {status.ports.map((port) => (
                  <option key={port} value={port}>
                    {port}
                  </option>
                ))}
              </select>
            </Row>
          </>
        ) : null}
        {warnings.length > 0 ? (
          <Row
            label="Unusual activity"
            description={`${warnings.join(", ")} recently. If this wasn't you, turn off phone access or remove phones you don't recognize.`}
          />
        ) : null}
      </Group>
      <Group
        title="Availability"
        description="Your phone can only reach VibeGrid while this computer is awake and VibeGrid is open."
      >
        {status.enabled ? (
          <Row
            id="mobile-awake"
            label="Keep this computer awake"
            description={
              awake
                ? `Awake for another ${remaining(awake, now)}`
                : "Runs even when no agent is working."
            }
          >
            {awake ? (
              <SecondaryButton onClick={() => void run(() => mobileKeepAwake(0))}>
                Stop
              </SecondaryButton>
            ) : (
              [60, 240, 480].map((minutes) => (
                <SecondaryButton
                  key={minutes}
                  onClick={() => void run(() => mobileKeepAwake(minutes))}
                >
                  {minutes / 60} {minutes === 60 ? "hour" : "hours"}
                </SecondaryButton>
              ))
            )}
          </Row>
        ) : null}
        <Row
          id="mobile-login"
          label="Open VibeGrid at login"
          description="Phone access returns after you sign in to this computer."
        >
          <Toggle
            label="Open VibeGrid at login"
            on={login === true}
            disabled={login === null}
            onChange={(on) =>
              void run(async () => setLogin(await mobileSetLoginItem(on)))
            }
          />
        </Row>
      </Group>
      {status.enabled ? (
        <Group
          id="mobile-previews"
          title="Shared previews"
          description="Share pictures of a local dev server open in the browser pane. Sharing stops when the pane leaves that address."
        >
          {status.previews.map((preview) => (
            <Row
              key={preview.id}
              label={preview.origin}
              description={`Shared with phones that can view previews in ${projectName(preview.project)}`}
            >
              <SecondaryButton
                onClick={() => void run(() => mobileRemovePreview(preview.id))}
              >
                Stop sharing
              </SecondaryButton>
            </Row>
          ))}
          {panes
            .filter(
              (pane) =>
                !status.previews.some((entry) => entry.origin === pane.origin),
            )
            .map((pane) => (
              <Row key={pane.id} label={pane.origin}>
                <select
                  aria-label={`Project for ${pane.origin}`}
                  value={project}
                  className={SELECT}
                  onChange={(event) => setProject(event.target.value)}
                >
                  {localProjects().map((path) => (
                    <option key={path} value={path}>
                      {projectName(path)}
                    </option>
                  ))}
                </select>
                <SecondaryButton
                  disabled={!project}
                  onClick={() =>
                    void run(() => mobileApprovePreview(pane.id, project))
                  }
                >
                  Share
                </SecondaryButton>
              </Row>
            ))}
          {status.previews.length + panes.length === 0 ? (
            <p className="px-3 py-3.5 text-ui text-content-muted">
              Open a local dev server in the browser pane to share it.
            </p>
          ) : null}
        </Group>
      ) : null}
      {status.enabled || status.devices.length > 0 ? (
        <DeviceList status={status} run={run} />
      ) : null}
      {!status.enabled && status.devices.length > 0 ? (
        <p className="mt-4 text-ui-sm text-content-muted">
          Phone access is off. These phones stay paired and reconnect when you
          turn it on again.
        </p>
      ) : null}
      {pairing ? (
        <PairDialog answered={!!status.pending} onClose={closePairing} />
      ) : null}
    </>
  );
}
