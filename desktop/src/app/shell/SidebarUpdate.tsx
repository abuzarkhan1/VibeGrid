import { ArrowDownCircle, Loader } from "../../shared/ui/icons";
import { showUpdateDialog, useUpdater, type UpdaterSnapshot } from "../model/updater";
import type { InstalledUpdate } from "../model/updateNotice";
import { UpdateRailCard } from "./UpdateRailCard";

export function isSidebarUpdateActionable(snapshot: UpdaterSnapshot): boolean {
  return snapshot.phase === "available" || snapshot.phase === "downloading" ||
    snapshot.phase === "installing" || snapshot.phase === "restarting" ||
    (snapshot.phase === "error" && !!snapshot.availableVersion);
}

export function SidebarUpdateFooter({
  update,
  onOpenWhatsNew,
  onDismissUpdate,
}: {
  update?: InstalledUpdate | null;
  onOpenWhatsNew?: (version: string) => void;
  onDismissUpdate?: () => void;
}) {
  const { snapshot } = useUpdater();

  const card =
    update && onOpenWhatsNew && onDismissUpdate ? (
      <UpdateRailCard
        update={update}
        onOpen={onOpenWhatsNew}
        onDismiss={onDismissUpdate}
      />
    ) : null;
  const actionable = isSidebarUpdateActionable(snapshot);

  if (!card && !actionable) return null;

  // The gap down to the Settings block belongs to that block's own padding, so
  // the footer can disappear without leaving the sidebar's bottom row flush
  // against the scrolling list above it.
  return (
    <div className="flex flex-col gap-1.5 p-2 pb-0">
      {card}
      {actionable ? (
        <SidebarUpdate snapshot={snapshot} />
      ) : null}
    </div>
  );
}

export function UpdateProgress({ snapshot }: { snapshot: UpdaterSnapshot }) {
  const { phase, progress, downloadedBytes } = snapshot;
  const downloading = phase === "downloading";
  const label = downloading ? "Downloading update" : phase === "installing" ? "Installing update…" : "Restarting VibeGrid…";
  return (
    <div className="flex flex-col gap-1.5 rounded-lg bg-content/5 px-2 py-2 text-[12px]">
      <div className="flex items-center gap-2 text-content/75">
        <Loader className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden />
        <span role="status" className="min-w-0 flex-1 truncate">{label}</span>
        {downloading && (
          <span className="tabular-nums text-content-muted">
            {progress != null ? `${progress}%` : downloadedBytes ? `${(downloadedBytes / 1_000_000).toFixed(1)} MB` : null}
          </span>
        )}
      </div>
      {downloading && (
        <div
          role="progressbar"
          aria-label="Update download progress"
          aria-valuenow={progress}
          className="h-1 overflow-hidden rounded-full bg-content/10"
        >
          <div
            className={`h-full rounded-full bg-accent ${progress == null ? "w-1/3 opacity-60 motion-safe:animate-pulse" : ""}`}
            style={progress != null ? { width: `${progress}%` } : undefined}
          />
        </div>
      )}
    </div>
  );
}

export function SidebarUpdate({ snapshot }: { snapshot: UpdaterSnapshot }) {
  const { phase, availableVersion, restartRequired } = snapshot;
  if (phase === "downloading" || phase === "installing" || phase === "restarting") {
    return <UpdateProgress snapshot={snapshot} />;
  }

  return (
    <button
      type="button"
      onClick={showUpdateDialog}
      className="flex w-full items-center gap-2 rounded-lg bg-accent/15 px-2 py-2 text-left text-[12px] font-medium text-content hover:bg-accent/20"
    >
      <ArrowDownCircle className="size-4 shrink-0 text-accent" aria-hidden />
      <span className="truncate">
        {restartRequired ? "Restart to finish update" : phase === "error" ? "Update failed · Try again" : `Update to ${availableVersion}`}
      </span>
    </button>
  );
}
