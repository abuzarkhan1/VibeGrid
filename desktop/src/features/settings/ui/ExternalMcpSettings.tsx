import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Copy, LoaderCircle, RefreshCw, Trash2 } from "../../../shared/ui/icons";
import { projectName } from "../../../shared/lib/paths";
import {
  externalAudit,
  externalCreate,
  externalIntegrations,
  externalPairing,
  externalRevoke,
  onExternalChange,
} from "../../../platform/tauri/externalAccess";
import {
  auditToolLabel,
  scopeOptions,
  sortIntegrations,
  validateCreate,
  type ExternalAuditEntry,
  type ExternalIntegration,
  type ExternalState,
} from "../model/externalIntegrations";

type Project = { id: string; name: string };

type Pairing = { integrationId: string; code: string; command: string };

const CHIP_CLASSES: Record<ExternalState, string> = {
  waiting: "bg-state-warning/10 text-state-warning ring-state-warning/25",
  paired: "bg-state-success/10 text-state-success ring-state-success/25",
  expired: "bg-state-warning/10 text-state-warning ring-state-warning/25",
  revoked: "bg-state-danger/10 text-state-danger ring-state-danger/25",
};

function StateChip({ view }: { view: ExternalIntegration }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] ring-1 ring-inset ${CHIP_CLASSES[view.state]}`}
    >
      {view.stateLabel}
    </span>
  );
}

function day(at: number): string {
  return new Date(at).toLocaleDateString();
}

export function ExternalMcpSettings({ projects }: { projects: Project[] }) {
  const [views, setViews] = useState<ExternalIntegration[]>([]);
  const [entries, setEntries] = useState<ExternalAuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState("");
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [scopes, setScopes] = useState<string[]>([]);
  const [expiryDays, setExpiryDays] = useState(30);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [copied, setCopied] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [next, audit] = await Promise.all([
        externalIntegrations(),
        externalAudit(20),
      ]);
      setViews(sortIntegrations(next));
      setEntries(audit.slice(-10).reverse());
      setError("");
    } catch (cause) {
      setError(String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => onExternalChange(() => void refresh()), [refresh]);

  function resetForm() {
    setName("");
    setProjectIds([]);
    setScopes([]);
    setExpiryDays(30);
    setFormOpen(false);
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const draft = {
      name: name.trim(),
      projectIds,
      scopes,
      expiryDays,
    };
    const invalid = validateCreate(draft);
    if (invalid) {
      setError(invalid);
      return;
    }
    setBusy("create");
    setError("");
    try {
      const result = await externalCreate(draft);
      setPairing({
        integrationId: result.id,
        code: result.pairingCode,
        command: result.command,
      });
      setCopied(false);
      resetForm();
      await refresh();
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(null);
    }
  }

  async function pair(view: ExternalIntegration) {
    setBusy(view.id);
    setError("");
    try {
      const result = await externalPairing(view.id);
      setPairing({
        integrationId: view.id,
        code: result.pairingCode,
        command: result.command,
      });
      setCopied(false);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(null);
    }
  }

  async function revoke(view: ExternalIntegration) {
    setBusy(view.id);
    setError("");
    try {
      await externalRevoke(view.id);
      setViews((current) => current.filter((entry) => entry.id !== view.id));
      if (pairing?.integrationId === view.id) setPairing(null);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(null);
    }
  }

  async function copyCommand() {
    if (!pairing) return;
    try {
      await navigator.clipboard.writeText(pairing.command);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  function labelFor(id: string): string {
    return projects.find((project) => project.id === id)?.name ?? projectName(id);
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">External integrations</h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="New integration"
            disabled={busy !== null}
            onClick={() => {
              setError("");
              setFormOpen((open) => !open);
            }}
            className="h-7 rounded-md border border-stroke px-2 text-xs hover:bg-content/5 disabled:opacity-50"
          >
            New integration
          </button>
          <button
            type="button"
            aria-label="Refresh external integrations"
            onClick={() => void refresh()}
            disabled={loading || busy !== null}
            className="grid size-7 place-items-center rounded-md border border-stroke text-content/55 hover:bg-content/5 disabled:opacity-50"
          >
            <RefreshCw className="size-3.5" />
          </button>
        </div>
      </div>
      {error ? (
        <p
          role="alert"
          className="rounded-md border border-state-danger/30 bg-state-danger/10 p-3 text-xs text-state-danger"
        >
          {error}
        </p>
      ) : null}
      {formOpen ? (
        <form
          onSubmit={(event) => void create(event)}
          className="space-y-3 rounded-lg border border-content/10 bg-content/3 p-3"
        >
          <label className="block text-xs text-content/65">
            Name
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              aria-label="Integration name"
              spellCheck={false}
              className="mt-1 block h-7 w-full max-w-64 rounded-md border border-stroke bg-background-base px-2 text-[12px] text-content"
            />
          </label>
          <fieldset>
            <legend className="text-xs text-content/65">Projects</legend>
            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1.5">
              {projects.map((project) => (
                <label
                  key={project.id}
                  className="flex items-center gap-1.5 text-xs text-content/75"
                >
                  <input
                    type="checkbox"
                    aria-label={`Use project ${project.name}`}
                    checked={projectIds.includes(project.id)}
                    onChange={(event) =>
                      setProjectIds((current) =>
                        event.target.checked
                          ? [...current, project.id]
                          : current.filter((id) => id !== project.id),
                      )
                    }
                  />
                  {project.name}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="text-xs text-content/65">Permissions</legend>
            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1.5">
              {scopeOptions.map((scope) => (
                <label
                  key={scope.key}
                  className="flex items-center gap-1.5 text-xs text-content/75"
                >
                  <input
                    type="checkbox"
                    aria-label={`Use scope ${scope.label}`}
                    checked={scopes.includes(scope.key)}
                    onChange={(event) =>
                      setScopes((current) =>
                        event.target.checked
                          ? [...current, scope.key]
                          : current.filter((key) => key !== scope.key),
                      )
                    }
                  />
                  {scope.label}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block text-xs text-content/65">
            Expiry days
            <input
              type="number"
              min={1}
              max={365}
              value={expiryDays}
              aria-label="Expiry days"
              onChange={(event) =>
                setExpiryDays(Number(event.target.value) || 0)
              }
              className="mt-1 block h-7 w-24 rounded-md border border-stroke bg-background-base px-2 text-[12px] text-content"
            />
          </label>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              aria-label="Create integration"
              disabled={busy !== null}
              className="h-7 rounded-md border border-stroke px-3 text-xs hover:bg-content/5 disabled:opacity-50"
            >
              {busy === "create" ? "Creating…" : "Create"}
            </button>
            <button
              type="button"
              onClick={resetForm}
              className="h-7 rounded-md border border-stroke px-3 text-xs hover:bg-content/5"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}
      {pairing ? (
        <div className="space-y-2 rounded-lg border border-content/10 bg-content/3 p-3">
          <div className="flex items-center justify-between gap-3">
            <span className="font-mono text-base font-semibold tracking-wider text-content">
              {pairing.code}
            </span>
            <span className="text-[11px] text-content-muted">Valid for 9 minutes</span>
          </div>
          <div className="flex items-center gap-2">
            <input
              readOnly
              value={pairing.command}
              aria-label="Pairing command"
              spellCheck={false}
              className="h-7 min-w-0 flex-1 rounded-md border border-stroke bg-background-base px-2 font-mono text-[11px] text-content/75"
            />
            <button
              type="button"
              aria-label="Copy command"
              onClick={() => void copyCommand()}
              className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-stroke px-2 text-xs hover:bg-content/5"
            >
              <Copy className="size-3" />
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      ) : null}
      {loading ? (
        <p className="flex items-center gap-2 text-sm text-content-muted">
          <LoaderCircle className="size-3.5 animate-spin" />
          Checking integrations…
        </p>
      ) : views.length > 0 ? (
        <div className="overflow-hidden rounded-xl border border-content/10 bg-content/3">
          {views.map((view) => (
            <div
              key={view.id}
              className="flex flex-wrap items-center gap-3 border-b border-content/5 px-4 py-3 last:border-b-0"
            >
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-content">
                  {view.name}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-content-muted">
                  {view.projectIds.map(labelFor).join(", ")}
                  {" · "}
                  {view.scopes.join(", ")}
                </div>
                <div className="mt-0.5 text-[11px] text-content-muted">
                  Expires {day(view.expiresAt)}
                  {view.lastUsedAt !== null
                    ? ` · Last used ${day(view.lastUsedAt)}`
                    : ""}
                </div>
              </div>
              <StateChip view={view} />
              {view.state === "waiting" ? (
                <button
                  type="button"
                  aria-label={`Pair ${view.name}`}
                  disabled={busy !== null}
                  onClick={() => void pair(view)}
                  className="rounded-md border border-stroke px-2 py-1 text-xs hover:bg-content/5 disabled:opacity-50"
                >
                  Pair
                </button>
              ) : null}
              {view.state !== "revoked" ? (
                <button
                  type="button"
                  aria-label={`Revoke ${view.name}`}
                  disabled={busy !== null}
                  onClick={() => void revoke(view)}
                  className="flex items-center gap-1 rounded-md border border-stroke px-2 py-1 text-xs hover:bg-content/5 disabled:opacity-50"
                >
                  <Trash2 className="size-3" />
                  Revoke
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-content-muted">No external integrations yet.</p>
      )}
      {entries.length > 0 ? (
        <div className="space-y-1.5">
          <h3 className="text-xs font-semibold text-content/65">
            Recent activity
          </h3>
          <div className="overflow-hidden rounded-lg border border-content/10 bg-content/3">
            {entries.map((entry, index) => (
              <div
                key={`${entry.at}-${index}`}
                className="flex items-baseline gap-2 border-b border-content/5 px-3 py-1.5 text-[11px] last:border-b-0"
              >
                <span className="text-content-muted">
                  {new Date(entry.at).toLocaleTimeString()}
                </span>
                <span className="font-mono text-content/75">
                  {auditToolLabel(entry.tool)}
                </span>
                <span className="min-w-0 flex-1 truncate text-content/45">
                  {entry.project ? projectName(entry.project) : ""}
                </span>
                <span
                  className={
                    entry.result === "ok"
                      ? "text-state-success"
                      : entry.result === "replayed"
                        ? "text-content-muted"
                        : "text-state-danger"
                  }
                >
                  {entry.result}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
