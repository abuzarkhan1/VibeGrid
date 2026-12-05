import { useCallback, useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  computerUseKill,
  computerUseRequestRearm,
  computerUseRevoke,
  computerUseStatus,
  type ComputerUseStatus,
} from "../../../platform/tauri/computerUse";
import {
  appsnapOpenPermissionSettings,
  appsnapRequestScreenRecording,
} from "../../../platform/tauri/appsnap";

function ControlButton({
  label,
  text = label,
  onClick,
}: {
  label: string;
  text?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="rounded-md border border-content/10 px-2 py-1 text-content/70 hover:bg-content/10 hover:text-content"
    >
      {text}
    </button>
  );
}

/// The system chord the native side claims for the kill switch. It is a label,
/// not a binding: the host owns the registration and shows this so the user can
/// find it without opening the docs.
const KILL_SHORTCUT = navigator.userAgent.includes("Mac") ? "⌘⇧Esc" : "Ctrl+Shift+Esc";

/// Emitted by the native host when the system chord engages the kill switch, so
/// the panel shows the switch as engaged without polling for it.
const KILL_EVENT = "vibegrid://computer-use-kill";

export function ComputerUseSettings() {
  const [status, setStatus] = useState<ComputerUseStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setStatus(await computerUseStatus());
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    void computerUseStatus()
      .then((next) => {
        if (active) setStatus(next);
      })
      .catch((reason) => {
        if (active) setError(String(reason));
      });
    return () => {
      active = false;
    };
  }, []);

  // The chord works from any app, including while this panel is open, so the
  // status it shows has to follow the native state rather than assume it.
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void listen(KILL_EVENT, () => {
      void computerUseStatus()
        .then((next) => {
          if (!disposed) setStatus(next);
        })
        .catch((reason) => {
          if (!disposed) setError(String(reason));
        });
    })
      .then((stop) => {
        if (disposed) {
          stop();
          return;
        }
        unlisten = stop;
      })
      // A host without the event channel still renders the panel; it simply
      // will not live-update when the chord fires.
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const allowScreenRecording = async () => {
    setError(null);
    try {
      await appsnapRequestScreenRecording();
      await refresh();
    } catch (reason) {
      setError(String(reason));
    }
  };

  const openPermissionSettings = async (pane: "screen-recording" | "accessibility") => {
    setError(null);
    try {
      await appsnapOpenPermissionSettings(pane);
    } catch (reason) {
      setError(String(reason));
    }
  };

  const kill = async () => {
    setError(null);
    try {
      const authorization = await computerUseKill();
      setStatus((current) =>
        current ? { ...current, authorization } : current,
      );
    } catch (reason) {
      setError(String(reason));
    }
  };

  const rearm = async () => {
    setError(null);
    try {
      const authorization = await computerUseRequestRearm();
      setStatus((current) =>
        current ? { ...current, authorization } : current,
      );
    } catch (reason) {
      setError(String(reason));
    }
  };

  const revoke = async (grantId: string) => {
    setError(null);
    try {
      await computerUseRevoke(grantId);
      await refresh();
    } catch (reason) {
      setError(String(reason));
    }
  };

  const stateLabel = !isTauri()
    ? "Desktop only"
    : !status
      ? "Checking…"
      : !status.supported
        ? `Unsupported on ${status.platform}`
        : status.authorization.killed
          ? "Killed"
          : !status.permissionGranted
            ? "Permission required"
            : !status.accessibilityPermissionGranted
              ? "Accessibility required"
              : "Ready";

  return (
    <div
      id="setting-computer-use"
      data-setting-id="computer-use"
      className="settings-row flex items-start gap-6 border-b border-content/5 px-4 py-3.5"
    >
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium text-content">Computer Use</div>
        <div role="status" aria-live="polite" className="mt-1 text-[12px] text-content-muted">
          {stateLabel}
        </div>
        {status?.supported ? (
          <div className="mt-1 text-[12px] text-content-muted">
            {status.killShortcutRegistered
              ? `Press ${KILL_SHORTCUT} from any app to stop computer control, or use the kill switch here.`
              : "Global shortcut unavailable. Use the kill switch here."}
          </div>
        ) : null}
        {(status?.authorization.grants.length ?? 0) > 0 ? (
          <div className="mt-2 text-[12px] text-content-muted">
            A chat agent holds these approvals. Revoking one ends its next action, and the kill
            switch ends every one of them now.
          </div>
        ) : null}
        {status?.authorization.grants.map((grant) => (
          <div
            key={grant.id}
            className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-content-muted"
          >
            <span className="font-mono">{grant.target.bundleId}</span>
            <span>
              {grant.remainingActions}/{grant.actionBudget} actions
            </span>
            <ControlButton
              label={`Revoke ${grant.target.bundleId} for ${grant.sessionId}`}
              text="Revoke"
              onClick={() => void revoke(grant.id)}
            />
          </div>
        ))}
        {error ? (
          <div role="alert" className="mt-1 text-[12px] text-content-muted">
            {error}
          </div>
        ) : null}
      </div>
      <div className="settings-row-control flex shrink-0 flex-wrap items-center justify-end gap-2">
        {status?.supported && !status.permissionGranted ? (
          <>
            <ControlButton
              label="Allow screen recording"
              onClick={() => void allowScreenRecording()}
            />
            <ControlButton
              label="Open Screen Recording settings"
              onClick={() => void openPermissionSettings("screen-recording")}
            />
          </>
        ) : null}
        {status?.supported && status.permissionGranted && !status.accessibilityPermissionGranted ? (
          <ControlButton
            label="Open Accessibility settings"
            onClick={() => void openPermissionSettings("accessibility")}
          />
        ) : null}
        {status?.supported ? (
          status.authorization.killed ? (
            <ControlButton label="Re-arm" onClick={() => void rearm()} />
          ) : (
            <ControlButton label="Kill switch" onClick={() => void kill()} />
          )
        ) : null}
      </div>
    </div>
  );
}
