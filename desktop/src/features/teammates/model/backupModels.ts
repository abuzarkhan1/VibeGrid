import type { HarnessId } from "../../sessions/model/session";

export type BackupModelEntry = {
  readonly harness: HarnessId;
  readonly model: string;
  readonly modelSettings?: Record<string, string>;
};

const STORAGE_KEY = "vibegrid:crew-backup-models";
const RATE_LIMIT_PATTERN =
  /429|503|rate[ _-]?limit|quota[ _-]?exceeded|too many requests|overloaded|capacity|service unavailable|temporarily unavailable/i;

function readAll(): Record<string, BackupModelEntry[]> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, BackupModelEntry[]>)
      : {};
  } catch {
    return {};
  }
}

export function loadBackupModels(teammateId: string): BackupModelEntry[] {
  return readAll()[teammateId] ?? [];
}

export function saveBackupModels(
  teammateId: string,
  chain: readonly BackupModelEntry[],
): void {
  const all = readAll();
  const clean = chain.filter((e) => e.model.trim().length > 0).slice(0, 4);
  if (clean.length === 0) delete all[teammateId];
  else all[teammateId] = clean;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
  }
}

export function backupModelKey(entry: Pick<BackupModelEntry, "harness" | "model">): string {
  return `${entry.harness}:${entry.model}`;
}

export function selectFallbackModel(
  chain: readonly BackupModelEntry[],
  failedKeys: ReadonlySet<string>,
  errorText: string,
): BackupModelEntry | null {
  if (!RATE_LIMIT_PATTERN.test(errorText)) return null;
  for (const entry of chain) {
    if (!failedKeys.has(backupModelKey(entry))) {
      return entry;
    }
  }
  return null;
}
