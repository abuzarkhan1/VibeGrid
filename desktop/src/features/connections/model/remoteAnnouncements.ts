import { announceSessionFinished } from "../../notifications/model/notifications";
import type { Session } from "../../sessions/model/session";
import type { HostSessionSummary } from "./protocol";
import { remoteRequest } from "./connections";

const SETTINGS_TTL_MS = 60_000;

const MAX_SETTLE_AGE_MS = 10 * 60_000;

const settingsCache = new Map<
  string,
  { at: number; value: Promise<Record<string, string>> }
>();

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
      settingsCache.delete(machineId);
      return {};
    });
  settingsCache.set(machineId, { at: Date.now(), value });
  return value;
}

export async function announcesFinishedTurns(
  machineId: string,
): Promise<boolean> {
  const settings = await hostSettingsOnce(machineId);
  return settings.notifyOnFinish?.trim().toLowerCase() === "true";
}

export function forgetRemoteAnnouncementSettings(machineId?: string): void {
  if (machineId) settingsCache.delete(machineId);
  else settingsCache.clear();
}

const announced = new Set<string>();

export function forgetAnnouncedSettles(): void {
  announced.clear();
}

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

export async function announceSettledTurns(input: {
  machineId: string;
  before: readonly HostSessionSummary[];
  after: readonly HostSessionSummary[];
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
    const focused =
      typeof document !== "undefined" && document.hasFocus
        ? document.hasFocus()
        : false;
    void announceSessionFinished(remoteSession(row), focused);
  }
}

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
