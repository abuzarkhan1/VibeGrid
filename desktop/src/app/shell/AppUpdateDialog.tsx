import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useDialogFocusScope } from "../../shared/hooks/useDialogFocusScope";
import { LAYER } from "../../shared/lib/layers";
import { ExternalLink } from "../../shared/ui/icons";
import { RevealHeight } from "../../shared/ui/RevealHeight";
import {
  downloadFraction,
  updateAnnouncement,
  updateFailureMessage,
  updateKind,
  updateNeedsRecheck,
  updateProgressLabel,
} from "../model/updateProgress";
import {
  dismissUpdateDialog,
  initializeUpdater,
  installPendingUpdate,
  packageManagerHint,
  RELEASES_URL,
  runUpdateFlow,
  snoozeUpdate,
  updateIsBusy,
  useUpdater,
  type UpdaterSnapshot,
} from "../model/updater";
import { UpdateProgressValue } from "./SidebarUpdate";
import { UpdateGlyph, type UpdateGlyphKind } from "./UpdateGlyph";
import { ReleaseMarkdown } from "./ReleaseNotesView";

export function AppUpdateDialog() {
  const { snapshot, dialogOpen } = useUpdater();
  useEffect(initializeUpdater, []);
  return (
    <>
      <span role="status" data-update-announcer="" className="sr-only">
        {dialogOpen ? "" : updateAnnouncement(snapshot)}
      </span>
      {dialogOpen ? <UpdatePanel snapshot={snapshot} /> : null}
    </>
  );
}

function dialogCopy(snapshot: UpdaterSnapshot): {
  title: string;
  description?: string;
} {
  const { phase, availableVersion, currentVersion, packageManaged, unavailable } =
    snapshot;
  switch (phase) {
    case "available":
      return snapshot.restartRequired
        ? {
            title: "Ready to restart",
            description: `VibeGrid ${availableVersion} finishes installing when you restart.`,
          }
        : {
            title: `VibeGrid ${availableVersion} is available`,
            description: `You’re on ${currentVersion}. VibeGrid restarts after installing the update.`,
          };
    case "error":
      return updateFailureMessage(snapshot);
    case "current":
      return {
        title: "You’re up to date",
        description: `VibeGrid ${currentVersion} is the latest version.`,
      };
    case "downloading":
    case "installing":
    case "restarting":
      return {
        title: availableVersion
          ? `Updating to VibeGrid ${availableVersion}`
          : "Update in progress",
        description: updateProgressLabel(snapshot),
      };
    default:
      if (packageManaged || unavailable)
        return {
          title: "Update manually",
          description: packageManaged
            ? packageManagerHint(packageManaged)
            : unavailable,
        };
      return {
        title: "Checking for updates…",
        description: `You’re on VibeGrid ${currentVersion}.`,
      };
  }
}

function glyphKind(snapshot: UpdaterSnapshot): UpdateGlyphKind {
  const kind = updateKind(snapshot);
  if (kind) return kind;
  if (snapshot.phase === "current") return "current";
  if (snapshot.phase === "error") return "failed";
  if (snapshot.packageManaged || snapshot.unavailable) return "idle";
  return "checking";
}

function UpdatePanel({ snapshot }: { snapshot: UpdaterSnapshot }) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const panel = useDialogFocusScope<HTMLDivElement>({
    initialFocus: closeButton,
    trap: true,
    inert: true,
  });
  const { phase, availableVersion, packageManaged, unavailable, restartRequired } =
    snapshot;
  const failed = phase === "error";
  const offered = phase === "available" && !restartRequired;
  const canInstall = phase === "available" || (failed && !!availableVersion);
  const recheck = failed && (!availableVersion || updateNeedsRecheck(snapshot));
  const installFailed = failed && !!availableVersion && !restartRequired;
  const { title, description } = dialogCopy(snapshot);
  const notes = failed ? undefined : snapshot.notes;
  const heldNotes = useRef(notes);
  if (notes) heldNotes.current = notes;
  const showReleases =
    !!(packageManaged || unavailable) ||
    installFailed ||
    (!!availableVersion && !snapshot.notes && !updateIsBusy(snapshot));

  return createPortal(
    <div className="fixed inset-0" style={{ zIndex: LAYER.dialog }}>
      <div
        className="dialog-scrim absolute inset-0 bg-black/30"
        onMouseDown={dismissUpdateDialog}
      />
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
        className="modal-surface update-dialog"
      >
        <div className="update-dialog-head">
          <UpdateGlyph
            kind={glyphKind(snapshot)}
            fraction={downloadFraction(snapshot)}
          />
          <div
            className="update-dialog-copy"
            aria-live={phase === "downloading" ? "off" : "polite"}
          >
            <h2 id="app-update-title" key={title} className="update-swap">
              {title}
            </h2>
            {description ? (
              <p
                id="app-update-description"
                key={phase}
                className="update-swap"
              >
                {description}
              </p>
            ) : null}
          </div>
          <UpdateProgressValue snapshot={snapshot} />
        </div>
        <RevealHeight open={!!notes}>
          <div>
            <div className="update-notes">
              <h3 id="app-update-notes">What’s new</h3>
              <div
                role="region"
                aria-labelledby="app-update-notes"
                tabIndex={0}
                className="update-notes-body"
              >
                <ReleaseMarkdown markdown={heldNotes.current} />
              </div>
            </div>
          </div>
        </RevealHeight>
        <div className="update-dialog-actions">
          {showReleases ? (
            <button
              type="button"
              data-tone="plain"
              className="update-button"
              onClick={() => void openUrl(RELEASES_URL).catch(() => undefined)}
            >
              Releases
              <ExternalLink className="size-3.5" strokeWidth={1.75} aria-hidden />
            </button>
          ) : null}
          {installFailed && !recheck ? (
            <button
              type="button"
              className="update-button"
              onClick={() => void runUpdateFlow(true)}
            >
              Check again
            </button>
          ) : null}
          <button
            ref={closeButton}
            type="button"
            className="update-button"
            onClick={offered ? snoozeUpdate : dismissUpdateDialog}
          >
            {offered ? "Later" : "Close"}
          </button>
          {canInstall || recheck ? (
            <button
              type="button"
              data-tone="primary"
              className="update-button"
              onClick={() => {
                if (recheck) {
                  void runUpdateFlow(true);
                  return;
                }
                dismissUpdateDialog();
                void installPendingUpdate();
              }}
            >
              {restartRequired
                ? "Restart"
                : failed
                  ? recheck && availableVersion
                    ? "Check again"
                    : "Try again"
                  : "Download and restart"}
            </button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
