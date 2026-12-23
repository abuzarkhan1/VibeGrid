import type { UpdaterSnapshot } from "./updater";

export function updateProgressLabel(snapshot: UpdaterSnapshot): string {
  const { phase, progress, downloadedBytes, totalBytes } = snapshot;
  if (phase === "downloading") {
    if (!downloadedBytes && !progress) return "Starting download…";
    const label = progress ? `Downloading ${progress}%` : "Downloading";
    if (downloadedBytes == null) return label;
    const mb = (bytes: number) => (bytes / 1_000_000).toFixed(1);
    if (downloadedBytes < 100_000) {
      const kb = Math.max(1, Math.round(downloadedBytes / 1000));
      return `${label} · ${kb} KB${totalBytes ? ` / ${mb(totalBytes)} MB` : ""}`;
    }
    const total = totalBytes ? ` / ${mb(totalBytes)}` : "";
    return `${label} · ${mb(downloadedBytes)}${total} MB`;
  }
  if (phase === "installing") {
    return totalBytes
      ? `Downloaded ${(totalBytes / 1_000_000).toFixed(1)} MB · Installing…`
      : "Installing update…";
  }
  return "Restarting VibeGrid…";
}

export function updateFailureMessage({
  availableVersion,
  error,
}: UpdaterSnapshot) {
  if (
    error &&
    /error decoding response body|error sending request|timed? ?out|connection (?:reset|closed)|download request failed/i.test(
      error,
    )
  ) {
    return {
      title: availableVersion
        ? "Download interrupted"
        : "Couldn’t check for updates",
      description: availableVersion
        ? `VibeGrid ${availableVersion} didn’t finish downloading. Check your connection and try again.`
        : "Check your connection and try again.",
    };
  }
  return {
    title: availableVersion
      ? "Couldn’t install the update"
      : "Couldn’t check for updates",
    description:
      error ??
      (availableVersion
        ? "Try again or download the installer from GitHub."
        : "Try again in a moment."),
  };
}
