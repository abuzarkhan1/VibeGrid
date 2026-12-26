export type CrewBusyMode = "queue" | "steer";

export type TeammateBusyPrefs = {
  readonly busyMode: CrewBusyMode;
  readonly quickAck: boolean;
};

const STORAGE_KEY = "vibegrid:crew-busy-prefs";

function readAll(): Record<string, TeammateBusyPrefs> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, TeammateBusyPrefs>)
      : {};
  } catch {
    return {};
  }
}

export function loadTeammateBusyPrefs(teammateId: string): TeammateBusyPrefs {
  const found = readAll()[teammateId];
  return {
    busyMode: found?.busyMode === "steer" ? "steer" : "queue",
    quickAck: Boolean(found?.quickAck),
  };
}

export function saveTeammateBusyPrefs(
  teammateId: string,
  prefs: TeammateBusyPrefs,
): void {
  const all = readAll();
  all[teammateId] = prefs;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
  }
}

export function resolveBusySubmission(
  mode: CrewBusyMode,
  sessionBusy: boolean,
): "submit-now" | "enqueue" | "steer-running" {
  if (!sessionBusy) return "submit-now";
  return mode === "steer" ? "steer-running" : "enqueue";
}

export const QUIET_WATCH_TOKENS = /^\s*(?:\[\[no-update\]\]|\[NO_UPDATE\]|\[SILENT\]|\(empty\)|\[no output\])\s*$/i;

export function isQuietWatchReply(text: string): boolean {
  const cleaned = text.replace(/[\u200B-\u200D\uFEFF]/g, "").trim();
  if (!cleaned) return false;
  return QUIET_WATCH_TOKENS.test(cleaned);
}
