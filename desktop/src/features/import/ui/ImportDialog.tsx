import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Inbox, Loader, Search, X } from "../../../shared/ui/icons";
import { LAYER } from "../../../shared/lib/layers";
import { prettyCwd } from "../../../shared/lib/paths";
import { formatRelativeAgo } from "../../../shared/lib/relativeTime";
import {
  IMPORT_PROVIDERS,
  applyImport,
  fetchImportCatalog,
  filterImportCatalog,
  importAttachmentNotice,
  sortImportCatalog,
  type ImportCatalogEntry,
  type ImportProvider,
} from "../model/providerImport";

type Props = {
  onClose: () => void;
  /** Called with the desktop session id once a conversation is imported or opened. */
  onImported: (sessionId: string) => void;
  accountId?: string;
};

/**
 * Browse a provider's local conversation history and bring a chosen chat into
 * the desktop store. Discovery and parsing stay in the host; this only lists
 * what the catalog returns and applies the selection.
 */
export function ImportDialog({ onClose, onImported, accountId }: Props) {
  const [provider, setProvider] = useState<ImportProvider>("claude");
  const [entries, setEntries] = useState<ImportCatalogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [importingId, setImportingId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchImportCatalog(provider, accountId)
      .then((catalog) => {
        if (!cancelled) setEntries(catalog);
      })
      .catch((reason: unknown) => {
        if (!cancelled)
          setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [provider, accountId]);

  const runImport = async (entry: ImportCatalogEntry) => {
    if (importingId) return;
    setImportingId(entry.providerId);
    setError(null);
    try {
      const result = await applyImport(provider, entry.providerId, accountId);
      onImported(result.sessionId);
      const notice = importAttachmentNotice(result);
      if (notice) {
        setOutcome(notice);
        setImportingId(null);
      } else {
        onClose();
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setImportingId(null);
    }
  };

  const visible = sortImportCatalog(filterImportCatalog(entries, query));
  const now = Date.now();

  return createPortal(
    <div className="fixed inset-0" style={{ zIndex: LAYER.dialog }}>
      <div
        className="dialog-scrim absolute inset-0 z-0 bg-black/30"
        onMouseDown={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Import conversations"
        onMouseDown={(event) => event.stopPropagation()}
        className="modal-surface absolute z-[1] left-1/2 top-[12%] flex max-h-[76vh] w-[min(560px,calc(100vw-24px))] -translate-x-1/2 flex-col gap-3 rounded-lg border border-content/10 bg-background-base p-4 shadow-xl dark:bg-surface"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[13px] font-medium leading-tight text-content">
            <Inbox className="size-3.5 text-content/55" />
            Import conversations
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 text-content/55 hover:bg-content/8 hover:text-content"
          >
            <X className="size-3.5" />
          </button>
        </div>

        {outcome ? null : (
          <>
            <div className="flex items-center gap-1">
              {IMPORT_PROVIDERS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={provider === option.id}
                  onClick={() => setProvider(option.id)}
                  className={`rounded-md px-2.5 py-1 text-[12px] transition-colors ${
                    provider === option.id
                      ? "bg-content/10 font-medium text-content"
                      : "text-content/60 hover:bg-content/8 hover:text-content"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 rounded-md border border-content/10 bg-content/5 px-2.5 py-1.5">
              <Search className="size-3.5 shrink-0 text-content/40" />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search conversations"
                aria-label="Search conversations"
                className="w-full bg-transparent text-[12px] text-content outline-none placeholder:text-content-muted"
              />
            </div>
          </>
        )}

        {error ? (
          <p role="alert" className="text-[12px] leading-snug text-state-danger">
            {error}
          </p>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {outcome ? (
            <div className="flex flex-col items-start gap-3 px-1 py-3">
              <p
                role="status"
                className="text-[12px] leading-snug text-content/70"
              >
                {outcome}
              </p>
              <button
                type="button"
                onClick={onClose}
                className="rounded-md bg-content/10 px-2.5 py-1 text-[12px] font-medium text-content hover:bg-content/15"
              >
                Done
              </button>
            </div>
          ) : loading ? (
            <p className="flex items-center gap-2 px-1 py-3 text-[12px] text-content-muted">
              <Loader className="size-3.5 animate-spin" />
              Loading…
            </p>
          ) : visible.length === 0 ? (
            <p className="px-1 py-3 text-[12px] text-content-muted">
              No conversations found.
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {visible.map((entry) => (
                <li
                  key={entry.providerId}
                  className="flex items-center gap-3 rounded-md px-2 py-1.5 hover:bg-content/5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12px] font-medium text-content">
                      {entry.title}
                    </p>
                    <p className="truncate text-[11px] text-content-muted">
                      {prettyCwd(entry.cwd)}
                      <span className="text-content-muted"> · </span>
                      {formatRelativeAgo(entry.updatedAt, now)}
                    </p>
                  </div>
                  {entry.alreadyImported ? (
                    <span className="shrink-0 rounded bg-content/8 px-1.5 py-0.5 text-[10px] text-content-muted">
                      Imported
                    </span>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void runImport(entry)}
                    disabled={importingId != null}
                    className="shrink-0 rounded-md bg-content/10 px-2.5 py-1 text-[12px] font-medium text-content hover:bg-content/15 disabled:cursor-default disabled:opacity-40"
                  >
                    {importingId === entry.providerId
                      ? "Importing…"
                      : entry.alreadyImported
                        ? "Open"
                        : "Import"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}