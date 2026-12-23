import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Copy, LoaderCircle, RefreshCw, Trash2 } from "../../../shared/ui/icons";
import { SecondaryButton } from "../../../shared/ui/SecondaryButton";
import { Group } from "./settingsPrimitives";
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
    <Group
      title="External integrations"
      description="Create scoped pairing tokens so external tools can reach selected projects."
      action={
        <div className="flex items-center gap-2">
          <SecondaryButton
            aria-label="New integration"
            disabled={busy !== null}
            onClick={() => {
              setError("");
              setFormOpen((open) => !open);
            }}
          >
            New integration
          </SecondaryButton>
          <button
            type="button"
            aria-label="Refresh external integrations"
            onClick={() => void refresh()}
            disabled={loading || busy !== null}
            className="grid size-8 place-items-center rounded-lg border border-stroke text-content-muted hover:bg-content/[.06] hover:text-content disabled:opacity-40"
          >
            <RefreshCw className="size-3.5" />
          </button>
        </div>
      }
    >
      {error ? (
        <p
          role="alert"
          className="mx-3 mt-3 rounded-md border border-state-danger/30 bg-state-danger/10 p-3 text-xs text-state-danger"
        >
          {error}
        </p>
      ) : null}
      {formOpen ? (
        <form
          onSubmit={(event) => void create(event)}
          className="space-y-3 border-b border-stroke px-3 py-3.5"
        >
          <label className="block text-xs text-content-muted">
            Name
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              aria-label="Integration name"
              spellCheck={false}
              className="mt-1 block h-8 w-full max-w-64 rounded-md border border-stroke bg-content/[0.04] px-2 text-[12px] text-content outline-none focus:border-accent"
            />
          </label>
          <fieldset>
            <legend className="text-xs text-content-muted">Projects</legend>
            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1.5">
              {projects.map((project) => (
                <label
                  key={project.id}
                  className="flex items-center gap-1.5 text-xs text-content"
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
            <legend className="text-xs text-content-muted">Permissions</legend>
            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1.5">
              {scopeOptions.map((scope) => (
                <label
                  key={scope.key}
                  className="flex items-center gap-1.5 text-xs text-content"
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
          <label className="block text-xs text-content-muted">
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
              className="mt-1 block h-8 w-24 rounded-md border border-stroke bg-content/[0.04] px-2 text-[12px] text-content outline-none focus:border-accent"
            />
          </label>
          <div className="flex items-center gap-2">
            <SecondaryButton
              type="submit"
              aria-label="Create integration"
              disabled={busy !== null}
            >
              {busy === "create" ? "Creating…" : "Create"}
            </SecondaryButton>
            <SecondaryButton onClick={resetForm}>
              Cancel
            </SecondaryButton>
          </div>
        </form>
      ) : null}
      {pairing ? (
        <div className="space-y-2 border-b border-stroke px-3 py-3.5">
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
              className="h-8 min-w-0 flex-1 rounded-md border border-stroke bg-content/[0.04] px-2 font-mono text-[11px] text-content"
            />
            <SecondaryButton
              aria-label="Copy command"
              onClick={() => void copyCommand()}
            >
              <Copy className="size-3.5" />
              {copied ? "Copied" : "Copy"}
            </SecondaryButton>
          </div>
        </div>
      ) : null}
      {loading ? (
        <p className="flex items-center gap-2 px-3 py-3.5 text-[12px] text-content-muted">
          <LoaderCircle className="size-3.5 animate-spin" />
          Checking integrations…
        </p>
      ) : views.length > 0 ? (
        <div className="divide-y divide-stroke">
          {views.map((view) => (
            <div
              key={view.id}
              className="settings-row flex flex-wrap items-center gap-3 px-3 py-3.5 transition-colors"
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
                <SecondaryButton
                  aria-label={`Pair ${view.name}`}
                  disabled={busy !== null}
                  onClick={() => void pair(view)}
                >
                  Pair
                </SecondaryButton>
              ) : null}
              {view.state !== "revoked" ? (
                <SecondaryButton
                  danger
                  aria-label={`Revoke ${view.name}`}
                  disabled={busy !== null}
                  onClick={() => void revoke(view)}
                >
                  <Trash2 className="size-3.5" />
                  Revoke
                </SecondaryButton>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <p className="px-3 py-3.5 text-[12px] text-content-muted">
          No external integrations yet.
        </p>
      )}
      {entries.length > 0 ? (
        <div className="border-t border-stroke">
          <h3 className="px-3 pt-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-content-muted">
            Recent activity
          </h3>
          <div className="divide-y divide-stroke">
            {entries.map((entry, index) => (
              <div
                key={`${entry.at}-${index}`}
                className="flex items-baseline gap-2 px-3 py-2 text-[11px]"
              >
                <span className="text-content-muted">
                  {new Date(entry.at).toLocaleTimeString()}
                </span>
                <span className="font-mono text-content">
                  {auditToolLabel(entry.tool)}
                </span>
                <span className="min-w-0 flex-1 truncate text-content-muted">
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
    </Group>
  );
}
