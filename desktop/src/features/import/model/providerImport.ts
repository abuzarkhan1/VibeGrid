import { invoke } from "@tauri-apps/api/core";

export type ImportProvider = "claude" | "codex";

export type ImportCatalogEntry = {
  provider: ImportProvider;
  providerId: string;
  title: string;
  cwd: string;
  createdAt: number;
  updatedAt: number;
  archived: boolean;
  alreadyImported: boolean;
};

export type ImportApplyResult = {
  sessionId: string;
  alreadyImported: boolean;
  attachmentsImported: number;
  attachmentsSkipped: number;
};

export const IMPORT_PROVIDERS: { id: ImportProvider; label: string }[] = [
  { id: "claude", label: "Claude Code" },
  { id: "codex", label: "Codex" },
];

/** Case-insensitive match on the conversation title and project path. */
export function filterImportCatalog(
  entries: ImportCatalogEntry[],
  query: string,
): ImportCatalogEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return entries;
  return entries.filter(
    (entry) =>
      entry.title.toLowerCase().includes(needle) ||
      entry.cwd.toLowerCase().includes(needle),
  );
}

/** Most recently active first; the input array is left untouched. */
export function sortImportCatalog(
  entries: ImportCatalogEntry[],
): ImportCatalogEntry[] {
  return [...entries].sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * One honest line for a finished import; `null` when nothing was left out.
 * Mirrors `provider_import::attachment_notice` in the shared core verbatim.
 */
export function importAttachmentNotice(result: {
  attachmentsImported: number;
  attachmentsSkipped: number;
}): string | null {
  if (result.attachmentsSkipped === 0) return null;
  const skipped =
    result.attachmentsSkipped === 1
      ? "1 attachment could not be imported."
      : `${result.attachmentsSkipped} attachments could not be imported.`;
  if (result.attachmentsImported === 0) return skipped;
  const images =
    result.attachmentsImported === 1
      ? "1 image imported."
      : `${result.attachmentsImported} images imported.`;
  return `${images} ${skipped}`;
}

export function fetchImportCatalog(
  provider: ImportProvider,
  accountId?: string,
): Promise<ImportCatalogEntry[]> {
  return invoke<ImportCatalogEntry[]>("provider_import_catalog", {
    provider,
    accountId: accountId ?? null,
  });
}

export function applyImport(
  provider: ImportProvider,
  providerId: string,
  accountId?: string,
): Promise<ImportApplyResult> {
  return invoke<ImportApplyResult>("provider_import_apply", {
    provider,
    providerId,
    accountId: accountId ?? null,
  });
}