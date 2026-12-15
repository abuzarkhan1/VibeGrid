import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useDialogFocusScope } from "../../shared/hooks/useDialogFocusScope";
import { LAYER } from "../../shared/lib/layers";
import { updateProgressLabel } from "./SidebarUpdate";
import { SecondaryButton } from "../../shared/ui/SecondaryButton";
import {
  dismissUpdateDialog,
  initializeUpdater,
  installPendingUpdate,
  packageManagerHint,
  RELEASES_URL,
  runUpdateFlow,
  useUpdater,
  type UpdaterSnapshot,
} from "../model/updater";

export function AppUpdateDialog() {
  const { snapshot, dialogOpen } = useUpdater();
  useEffect(initializeUpdater, []);
  return dialogOpen ? <UpdatePanel snapshot={snapshot} /> : null;
}

function UpdatePanel({ snapshot }: { snapshot: UpdaterSnapshot }) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const panel = useDialogFocusScope<HTMLDivElement>({ initialFocus: closeButton, trap: true, inert: true });
  const { phase, availableVersion, currentVersion, notes, packageManaged, unavailable, restartRequired } = snapshot;
  const canInstall = phase === "available" || (phase === "error" && !!availableVersion);
  const failed = phase === "error";
  const inProgress = phase === "downloading" || phase === "installing" || phase === "restarting";

  let title = "Checking for updates…";
  let description: string | undefined;
  if (restartRequired) {
    title = "Restart VibeGrid to finish";
    description = failed ? "The update is installed. Try restarting again." : undefined;
  } else if (phase === "available") {
    title = `VibeGrid ${availableVersion} is available`;
    description = `You’re on ${currentVersion}. VibeGrid restarts after installing the update.`;
  } else if (failed) {
    title = availableVersion ? "Couldn’t install the update" : "Couldn’t check for updates";
    description = snapshot.error ?? (availableVersion ? "Try again or download the installer from GitHub." : "Try again in a moment.");
  } else if (phase === "current") {
    title = "You’re up to date";
    description = `VibeGrid ${currentVersion}`;
  } else if (packageManaged || unavailable) {
    title = "Update manually";
    description = packageManaged ? packageManagerHint(packageManaged) : unavailable;
  } else if (inProgress) {
    title = "Update in progress";
    description = updateProgressLabel(snapshot);
  }

  return createPortal(
    <div className="fixed inset-0" style={{ zIndex: LAYER.dialog }}>
      <div className="dialog-scrim absolute inset-0 bg-black/30" onMouseDown={dismissUpdateDialog} />
      <div
        ref={panel}
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-labelledby="app-update-title"
        aria-describedby={description ? "app-update-description" : undefined}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            dismissUpdateDialog();
          }
        }}
        className="modal-surface absolute left-1/2 top-[22%] flex w-[min(440px,calc(100vw-24px))] -translate-x-1/2 flex-col gap-3 rounded-lg border border-content/10 bg-background-base p-4 shadow-xl dark:bg-surface"
      >
        <div className="flex flex-col gap-1" aria-live="polite">
          <h2 id="app-update-title" className="text-[13px] font-medium leading-tight text-content">{title}</h2>
          {description && (
            <p id="app-update-description" className="whitespace-pre-line break-words text-[12px] leading-snug text-content-muted">
              {description}
            </p>
          )}
        </div>
        {phase === "available" && notes && (
          <p className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md border border-stroke p-2 text-[12px] text-content/80">
            {notes}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {(packageManaged || unavailable || (failed && availableVersion && !restartRequired)) && (
            <SecondaryButton onClick={() => void openUrl(RELEASES_URL).catch(() => undefined)}>
              Releases
            </SecondaryButton>
          )}
          {failed && availableVersion && !restartRequired && (
            <SecondaryButton onClick={() => void runUpdateFlow(true)}>Check again</SecondaryButton>
          )}
          <SecondaryButton ref={closeButton} onClick={dismissUpdateDialog}>{phase === "available" && !restartRequired ? "Later" : "Close"}</SecondaryButton>
          {(canInstall || failed) && (
            <button
              type="button"
              className="rounded-md bg-accent/15 px-3 py-1.5 text-[12px] font-medium text-content hover:bg-accent/25"
              onClick={() => {
                if (canInstall) {
                  // Hand progress over to the floating rail popup so the
                  // download continues behind the app instead of a modal.
                  dismissUpdateDialog();
                  void installPendingUpdate();
                } else {
                  void runUpdateFlow(true);
                }
              }}
            >
              {restartRequired ? "Restart" : failed ? "Try again" : "Download and restart"}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
