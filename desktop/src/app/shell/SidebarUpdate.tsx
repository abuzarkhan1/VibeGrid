import { updateProgressLabel } from "../model/updateProgress";
import { ArrowDownCircle } from "../../shared/ui/icons";
import { showUpdateDialog, useUpdater, type UpdaterSnapshot } from "../model/updater";
import type { InstalledUpdate } from "../model/updateNotice";
import { UpdateRailCard } from "./UpdateRailCard";

export function isSidebarUpdateActionable(snapshot: UpdaterSnapshot): boolean {
  return snapshot.phase === "available" ||
    (snapshot.phase === "error" && !!snapshot.availableVersion);
}

export function updateIsInProgress(snapshot: UpdaterSnapshot): boolean {
  return snapshot.phase === "downloading" || snapshot.phase === "installing" ||
    snapshot.phase === "restarting";
}

export { updateProgressLabel };

const RING_RADIUS = 9;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function ProgressRing({ progress, spinning }: { progress: number | null; spinning: boolean }) {
  const pct = progress == null ? 0 : Math.max(0, Math.min(100, progress));
  return (
    <svg
      viewBox="0 0 24 24"
      role="progressbar"
      aria-label="Update download progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={progress ?? undefined}
      className={`size-5 -rotate-90 ${spinning ? "motion-safe:animate-spin" : ""}`}
    >
      <circle
        cx="12"
        cy="12"
        r={RING_RADIUS}
        fill="none"
        strokeWidth="2.6"
        className="stroke-background-base/15"
      />
      {spinning ? (
        <circle
          cx="12"
          cy="12"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeDasharray={`${RING_CIRCUMFERENCE * 0.28} ${RING_CIRCUMFERENCE}`}
          className="stroke-background-base"
        />
      ) : (
        <circle
          cx="12"
          cy="12"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeDasharray={RING_CIRCUMFERENCE}
          strokeDashoffset={RING_CIRCUMFERENCE * (1 - pct / 100)}
          className="stroke-background-base transition-[stroke-dashoffset] duration-200 motion-reduce:transition-none"
        />
      )}
    </svg>
  );
}

export function UpdateProgressPopup({
  snapshot,
  className = "",
}: {
  snapshot: UpdaterSnapshot;
  className?: string;
}) {
  if (!updateIsInProgress(snapshot)) return null;
  const label = updateProgressLabel(snapshot);
  const downloading = snapshot.phase === "downloading";
  const progress = downloading ? (snapshot.progress ?? null) : null;
  const milestone = Math.floor((progress ?? 0) / 10) * 10;
  const announcement = !downloading
    ? label
    : milestone
      ? `Downloading update ${milestone}%`
      : "Downloading update";
  return (
    <div className={`relative z-30 ${className}`}>
      <button
        type="button"
        onClick={showUpdateDialog}
        aria-label={
          snapshot.availableVersion
            ? `VibeGrid ${snapshot.availableVersion} update`
            : "Software update"
        }
        className="relative grid size-8 shrink-0 place-items-center rounded-full bg-content text-background-base shadow-[0_2px_10px_rgba(0,0,0,0.35)] ring-1 ring-black/10 transition-transform active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ProgressRing
          progress={progress}
          spinning={!downloading || progress == null}
        />
      </button>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-full top-1/2 ml-4 -translate-y-1/2 w-max max-w-[calc(100vw-6rem)] rounded-xl border border-stroke bg-background-base px-3 py-2 text-ui-sm font-medium leading-snug tabular-nums text-content shadow-lg"
      >
        {snapshot.availableVersion && <span className="block text-ui-xs text-content-muted">VibeGrid {snapshot.availableVersion}</span>}
        {label}
      </div>
      <span role="status" className="sr-only">{announcement}</span>
    </div>
  );
}

export function UpdateRailProgress({
  snapshot: provided,
  className,
}: {
  snapshot?: UpdaterSnapshot;
  className?: string;
}) {
  const { snapshot } = useUpdater();
  return (
    <UpdateProgressPopup
      snapshot={provided ?? snapshot}
      className={className}
    />
  );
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

  return (
    <div className="flex flex-col gap-1.5 p-2 pb-0">
      {card}
      {actionable ? (
        <SidebarUpdate snapshot={snapshot} />
      ) : null}
    </div>
  );
}

export function SidebarUpdate({ snapshot }: { snapshot: UpdaterSnapshot }) {
  const { phase, availableVersion, restartRequired } = snapshot;
  if (updateIsInProgress(snapshot)) return null;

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
