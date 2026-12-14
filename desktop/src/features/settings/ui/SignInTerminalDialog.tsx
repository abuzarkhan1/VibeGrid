import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LAYER } from "../../../shared/lib/layers";
import { homeDir } from "../../../platform/tauri/fs";
import {
  harnessLoginArgs,
  harnessTerminalLoginArgs,
  harnessTerminalLoginUsesTui,
} from "../../../integrations/harness/core/authSupport";
import { HARNESS_TITLE, type HarnessId } from "../../sessions/model/session";
import { TerminalView } from "../../terminal/ui/TerminalView";
import {
  PROVIDER_AUTH_TIMEOUT_MS,
  supportsAuthStatus,
  watchProviderAuthStatus,
} from "../../providers/model/providerAuthStatus";
import { trackProviderAuth } from "../../telemetry/telemetry";

type Props = {
  provider: HarnessId;
  accountId: string;
  label: string;
  /** The profile command the shim directory exposes for this account. */
  command: string;
  onCancel: () => void;
  onSignedIn: () => void;
  /** Test hooks; production uses the watcher's own limits. */
  pollIntervalMs?: number;
  timeoutMs?: number;
};

/**
 * Runs the provider's own login inside an embedded terminal, under the
 * account's profile command. Providers whose CLI exposes a sign-in status
 * close on their own once it confirms the session; the others ask the user to
 * confirm once the terminal shows they are signed in.
 */
export function SignInTerminalDialog({
  provider,
  accountId,
  label,
  command,
  onCancel,
  onSignedIn,
  pollIntervalMs,
  timeoutMs,
}: Props) {
  const [home, setHome] = useState<string | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const onSignedInRef = useRef(onSignedIn);
  const opened = useRef(false);
  onSignedInRef.current = onSignedIn;
  const loginArgs =
    harnessTerminalLoginArgs(provider) ?? harnessLoginArgs(provider) ?? ["login"];
  // An empty argument list means the CLI signs in from its own TUI (Kimi's
  // `/login`), so the profile command alone is typed into the terminal.
  const usesTui = harnessTerminalLoginUsesTui(provider);
  const initialInput =
    loginArgs.length > 0
      ? `${command} ${loginArgs.join(" ")}\r`
      : `${command}\r`;
  const autoConfirms = supportsAuthStatus(provider);
  const terminalId = `signin-${provider}-${accountId}`;

  useEffect(() => {
    let cancelled = false;
    void homeDir()
      .then((dir) => {
        if (!cancelled) setHome(typeof dir === "string" && dir ? dir : "~");
      })
      .catch(() => {
        if (!cancelled) setHome("~");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!opened.current) {
      opened.current = true;
      trackProviderAuth(provider, "provider_sign_in_opened");
    }
    if (autoConfirms) {
      const stop = watchProviderAuthStatus(
        provider,
        accountId,
        {
          onSignedIn: () => { trackProviderAuth(provider, "provider_sign_in_confirmed"); onSignedInRef.current(); },
          onTimeout: () => { trackProviderAuth(provider, "provider_sign_in_timed_out"); setTimedOut(true); },
        },
        { intervalMs: pollIntervalMs, timeoutMs },
      );
      return stop;
    }
    // Providers without a status probe rely on the user's confirmation, but
    // the dialog still expires so an abandoned sign-in cannot linger forever.
    const timer = window.setTimeout(() => {
      trackProviderAuth(provider, "provider_sign_in_timed_out");
      setTimedOut(true);
    }, timeoutMs ?? PROVIDER_AUTH_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [provider, accountId, pollIntervalMs, timeoutMs, autoConfirms]);

  const confirmSignedIn = () => {
    if (timedOut) return;
    trackProviderAuth(provider, "provider_sign_in_confirmed");
    onSignedInRef.current();
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onCancel]);

  return createPortal(
    <div className="fixed inset-0" style={{ zIndex: LAYER.dialog }}>
      <div
        className="dialog-scrim absolute inset-0 z-0 bg-black/30"
        onMouseDown={onCancel}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Sign in to ${HARNESS_TITLE[provider]}`}
        onMouseDown={(event) => event.stopPropagation()}
        className="modal-surface absolute z-[1] left-1/2 top-[12%] flex w-[min(560px,calc(100vw-24px))] -translate-x-1/2 flex-col gap-3 rounded-lg border border-content/10 bg-background-base p-4 shadow-xl dark:bg-surface"
      >
        <div className="flex flex-col gap-1">
          <h2 className="text-[13px] font-medium leading-tight text-content">
            Sign in to {HARNESS_TITLE[provider]}
          </h2>
          <p className="text-[12px] leading-snug text-content-muted">
            {autoConfirms ? (
              <>
                Finish the sign-in for “{label}” in the terminal below. This
                window closes on its own once the provider confirms the session.
              </>
            ) : usesTui ? (
              <>
                The {HARNESS_TITLE[provider]} terminal opens below. Type{" "}
                <code>/login</code> there and finish signing in for “{label}”,
                then confirm once the terminal shows you are signed in.
              </>
            ) : (
              <>
                Finish the sign-in for “{label}” in the terminal below. VibeGrid
                cannot check this provider&apos;s sign-in automatically, so
                confirm once the terminal shows you are signed in.
              </>
            )}
          </p>
        </div>
        <div className="h-64 overflow-hidden rounded-md border border-content/10 bg-background-base">
          {home != null ? (
            <TerminalView
              id={terminalId}
              cwd={home}
              active
              initialInput={initialInput}
            />
          ) : null}
        </div>
        {timedOut ? (
          <p className="text-[11px] leading-4 text-state-danger" role="alert">
            Sign-in timed out. Close this window and try again.
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md px-3 py-1.5 text-[12px] text-content/70 transition-[background-color,color] duration-150 hover:bg-content/10 hover:text-content active:scale-[0.97]"
          >
            Close
          </button>
          {!autoConfirms ? (
            <button
              type="button"
              disabled={timedOut}
              onClick={confirmSignedIn}
              className="rounded-md bg-content px-3 py-1.5 text-[12px] font-medium text-background-base transition-[background-color,transform] duration-150 hover:bg-content/85 active:scale-[0.97] disabled:opacity-50"
            >
              I&apos;ve finished signing in
            </button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
