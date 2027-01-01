import { updateSnoozeKey, type UpdaterSnapshot } from "./updater";

const NETWORK_FAILURE =
  /error decoding response body|error sending request|timed? ?out|connection (?:reset|closed)|download request failed/i;
const VERSION_CHANGED = /offered version has changed/i;

const megabytes = (bytes: number) =>
  (bytes / 1_000_000).toFixed(bytes < 100_000_000 ? 1 : 0);

export function downloadFraction({
  progress,
  downloadedBytes,
  totalBytes,
}: UpdaterSnapshot): number | undefined {
  if (totalBytes && downloadedBytes != null)
    return Math.min(1, Math.max(0, downloadedBytes / totalBytes));
  if (progress == null) return undefined;
  return Math.min(1, Math.max(0, progress / 100));
}

export function downloadPercent(
  snapshot: UpdaterSnapshot,
): number | undefined {
  if (snapshot.progress != null) return snapshot.progress;
  const fraction = downloadFraction(snapshot);
  return fraction == null ? undefined : Math.floor(fraction * 100);
}

export function downloadTransferLabel(snapshot: UpdaterSnapshot): string {
  const { progress, downloadedBytes, totalBytes } = snapshot;
  if (!downloadedBytes) return progress ? "Downloading…" : "Starting download…";
  if (downloadedBytes < 100_000) {
    const kilobytes = Math.max(1, Math.round(downloadedBytes / 1000));
    return totalBytes
      ? `${kilobytes} KB of ${megabytes(totalBytes)} MB`
      : `${kilobytes} KB downloaded`;
  }
  return totalBytes
    ? `${megabytes(downloadedBytes)} of ${megabytes(totalBytes)} MB`
    : `${megabytes(downloadedBytes)} MB downloaded`;
}

export function updateProgressLabel(snapshot: UpdaterSnapshot): string {
  if (snapshot.phase === "downloading") {
    const transfer = downloadTransferLabel(snapshot);
    const percent = downloadPercent(snapshot);
    return percent ? `${percent}% · ${transfer}` : transfer;
  }
  if (snapshot.phase === "installing") return "Installing update…";
  return "Restarting VibeGrid…";
}

export function updateNeedsRecheck({ error }: UpdaterSnapshot): boolean {
  return !!error && VERSION_CHANGED.test(error);
}

export function updateFailureMessage(snapshot: UpdaterSnapshot) {
  const { availableVersion, error, restartRequired } = snapshot;
  if (restartRequired) {
    return {
      title: "Couldn’t restart",
      status: "Couldn’t restart",
      description: error ?? "The update is ready. Try restarting again.",
    };
  }
  if (updateNeedsRecheck(snapshot)) {
    return {
      title: "A newer version is out",
      status: "Newer version out",
      description: `VibeGrid ${availableVersion} was replaced. Check again to get the latest version.`,
    };
  }
  if (error && NETWORK_FAILURE.test(error)) {
    return {
      title: availableVersion
        ? "Download interrupted"
        : "Couldn’t check for updates",
      status: "Download interrupted",
      description: availableVersion
        ? `VibeGrid ${availableVersion} didn’t finish downloading. Check your connection and try again.`
        : "Check your connection and try again.",
    };
  }
  return {
    title: availableVersion
      ? "Couldn’t install the update"
      : "Couldn’t check for updates",
    status: "Couldn’t install",
    description:
      error ??
      (availableVersion
        ? "Try again or download the installer from GitHub."
        : "Try again in a moment."),
  };
}

export type UpdateKind =
  | "available"
  | "downloading"
  | "installing"
  | "restarting"
  | "ready"
  | "failed"
  | "installed";

export type UpdateView = {
  kind: UpdateKind;
  version: string;
  title: string;
  status: string;
  quiet: boolean;
  fraction?: number;
  percent?: number;
};

export function updateKind({
  phase,
  availableVersion,
  restartRequired,
}: UpdaterSnapshot): UpdateKind | null {
  switch (phase) {
    case "downloading":
    case "installing":
    case "restarting":
      return phase;
    case "available":
      return restartRequired ? "ready" : "available";
    case "error":
      return availableVersion ? "failed" : null;
    default:
      return null;
  }
}

export function updateView(
  snapshot: UpdaterSnapshot,
  snoozed?: string,
  installedVersion?: string,
): UpdateView | null {
  const kind = updateKind(snapshot);
  if (!kind) {
    return installedVersion
      ? {
          kind: "installed",
          version: installedVersion,
          title: `Updated to ${installedVersion}`,
          status: "What’s new",
          quiet: false,
        }
      : null;
  }
  const version = snapshot.availableVersion ?? "";
  const title = version ? `VibeGrid ${version}` : "VibeGrid update";
  const base = { kind, version, title, quiet: false };
  switch (kind) {
    case "available":
    case "ready": {
      const quiet = !!snoozed && snoozed === updateSnoozeKey(snapshot);
      const ready = kind === "ready";
      return {
        ...base,
        quiet,
        title: quiet
          ? ready
            ? "Restart to update"
            : `Update to ${version}`
          : title,
        status: ready ? "Ready to restart" : "Restarts to finish",
      };
    }
    case "downloading":
      return {
        ...base,
        status: downloadTransferLabel(snapshot),
        fraction: downloadFraction(snapshot),
        percent: downloadPercent(snapshot),
      };
    case "failed":
      return { ...base, status: updateFailureMessage(snapshot).status };
    default:
      return {
        ...base,
        status: kind === "installing" ? "Installing…" : "Restarting…",
      };
  }
}

export function updateAnnouncement(snapshot: UpdaterSnapshot): string {
  const view = updateView(snapshot);
  if (!view) return "";
  switch (view.kind) {
    case "available":
      return `${view.title} is available.`;
    case "downloading": {
      const quarter = Math.floor((view.fraction ?? 0) * 4) * 25;
      return quarter
        ? `Downloading ${view.title}, ${quarter}%.`
        : `Downloading ${view.title}.`;
    }
    case "ready":
      return `${view.title} is ready. Restart to finish.`;
    case "failed": {
      const { title, description } = updateFailureMessage(snapshot);
      return `${title}. ${description}`;
    }
    default:
      return `${view.title}: ${view.status}`;
  }
}
