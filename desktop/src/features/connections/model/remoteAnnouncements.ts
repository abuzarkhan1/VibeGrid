// FILE: remoteAnnouncements.ts
// Purpose: Announce a finished turn on a connected computer, when that computer
//          asks for it. The host owns the setting (`notifyOnFinish`), the desktop
//          owns the banner, and a settled turn is only announced once even though
//          every rail row polls the same session list.
// Layer: Connections model (one host read, one pure transition rule)

import { announceSessionFinished } from "../../notifications/model/notifications";
import type { Session } from "../../sessions/model/session";
import type { HostSessionSummary } from "./protocol";
import { remoteRequest } from "./connections";

/** How long a host's answer is reused: the setting rarely changes. */
const SETTINGS_TTL_MS = 60_000;

/**
 * A settle older than this is history, not news. The first poll after the app
 * opens compares against the list cached on disk, so a turn that finished while
 * the app was closed would otherwise be announced as if it had just stopped.
 */
const MAX_SETTLE_AGE_MS = 10 * 60_000;

const settingsCache = new Map<
  string,
  { at: number; value: Promise<Record<string, string>> }
>();

/** The host's settings document, cached briefly so a poll cannot fan out. */
function hostSettingsOnce(machineId: string): Promise<Record<string, string>> {
  const cached = settingsCache.get(machineId);
  if (cached && Date.now() - cached.at < SETTINGS_TTL_MS) return cached.value;
  const value = remoteRequest<{ settings?: Record<string, string> }>(
    machineId,
    "settings.get",
    {},
  )
    .then((reply) => reply?.settings ?? {})
    .catch(() => {
      // A host too old to answer simply does not ask to be announced.
      settingsCache.delete(machineId);
      return {};
    });
  settingsCache.set(machineId, { at: Date.now(), value });
  return value;
}

/** Whether that computer asked its desktops to announce finished turns. */
export async function announcesFinishedTurns(
  machineId: string,
): Promise<boolean> {
  const settings = await hostSettingsOnce(machineId);
  return settings.notifyOnFinish?.trim().toLowerCase() === "true";
}

/** Drop the cached answer: a settings save makes the previous one wrong. */
export function forgetRemoteAnnouncementSettings(machineId?: string): void {
  if (machineId) settingsCache.delete(machineId);
  else settingsCache.clear();
}

/** Settle keys already announced, so two polls of the same turn stay one banner. */
const announced = new Set<string>();

/** Test seam: the set is module state, and a test must start from empty. */
export function forgetAnnouncedSettles(): void {
  announced.clear();
}

/**
 * Sessions that were running and are no longer running. An interrupted turn is
 * settled too: it stopped, and the person is not coming back to a live one. A
 * session that was already still in the previous list settled earlier — possibly
 * while this desktop was closed — and is not announced again.
 */
export function settledBetween(
  before: readonly HostSessionSummary[],
  after: readonly HostSessionSummary[],
): HostSessionSummary[] {
  const running = new Set(
    before
      .filter((row) => row.status === "running")
      .map((row) => row.id),
  );
  return after.filter(
    (row) => row.status !== "running" && running.has(row.id),
  );
}

/**
 * Announce every turn that settled since the last poll, when the computer asked
 * for it. `visible` is the session the person is looking at: a banner for the
 * reply already on screen is noise.
 */
export async function announceSettledTurns(input: {
  machineId: string;
  before: readonly HostSessionSummary[];
  after: readonly HostSessionSummary[];
  /** Which moment counts as "now"; a test fixes it instead of waiting. */
  now?: number;
}): Promise<void> {
  const settled = settledBetween(input.before, input.after);
  if (settled.length === 0) return;
  const now = input.now ?? Date.now();
  if (!(await announcesFinishedTurns(input.machineId))) return;
  for (const row of settled) {
    const key = `${input.machineId}:${row.id}:${row.updatedAt}`;
    if (announced.has(key)) continue;
    announced.add(key);
    if (now - row.updatedAt > MAX_SETTLE_AGE_MS) continue;
    // A focused window means the person is here; a banner for a reply they can
    // already see is noise, so that case is left to the app's own indicator.
    const focused =
      typeof document !== "undefined" && document.hasFocus
        ? document.hasFocus()
        : false;
    void announceSessionFinished(remoteSession(row), focused);
  }
}

/**
 * A host row as the notification policy reads it. The banner only needs a title,
 * a provider and a cwd, and the cwd is the rail's remote key so the project's own
 * notification rule still applies.
 */
function remoteSession(row: HostSessionSummary): Session {
  return {
    id: row.id,
    cwd: row.cwd ?? "",
    harness: row.harness,
    model: row.model ?? "",
    modelSettings: {},
    runtimeMode: row.runtimeMode ?? "supervised",
    title: row.title,
    blocks: [],
    busy: false,
  } as Session;
}
