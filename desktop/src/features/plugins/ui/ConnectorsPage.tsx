// FILE: ConnectorsPage.tsx
// Purpose: Saved remote MCP connectors and catalog presets for Plugins, each
//   with its vendor mark, grouped under Popular / Developer / Productivity shelves.
// Layer: Plugins UI
// Exports: ConnectorsPage

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ExternalLink, LoaderCircle, Plus, RefreshCw } from "../../../shared/ui/icons";
import {
  connectConnector,
  connectorList,
  connectorPresets,
  disconnectConnector,
  onConnectorEvent,
} from "../../../platform/tauri/mcpConnectors";
import {
  connectErrorCopy,
  groupConnectors,
  statusLabel,
  type ConnectorPreset,
  type ConnectorView,
} from "../../settings/model/connectors";
import { ConnectorGlyph } from "./ConnectorGlyph";
import { trackFeatureAction } from "../../telemetry/telemetry";

const SHELF_ORDER: ConnectorPreset["category"][] = [
  "popular",
  "developer",
  "productivity",
];

const SHELF_LABELS: Record<ConnectorPreset["category"], string> = {
  popular: "Popular",
  developer: "Developer",
  productivity: "Productivity",
};

const ACTION_BUTTON_CLASS_NAME =
  "h-7 shrink-0 rounded-md border border-stroke px-2 text-xs text-content hover:bg-content/5 disabled:opacity-50";

function StatusDot({ view }: { view: ConnectorView }) {
  const attention = view.status !== "connected";
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-content-muted">
      <span
        className={`size-1.5 rounded-full ${
          attention ? "bg-state-warning" : "bg-state-success"
        }`}
      />
      {statusLabel(view.status)}
    </span>
  );
}

function Shelf(props: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-content">{props.title}</h2>
        {props.action}
      </div>
      {props.children}
    </section>
  );
}

function ConnectedCard({
  view,
  busy,
  onSignIn,
  onDisconnect,
}: {
  view: ConnectorView;
  busy: boolean;
  onSignIn: () => void;
  onDisconnect: () => void;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-content/10 bg-content/3 p-3">
      <div className="flex flex-wrap items-center gap-3">
        <ConnectorGlyph preset={view.preset} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-[13px] font-medium text-content">
              {view.label}
            </span>
            {view.preset === null ? (
              <span className="shrink-0 rounded-md border border-content/10 px-1.5 text-[10px] text-content-muted">
                Custom
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 truncate text-[11px] text-content/45">
            {view.accountLabel ?? view.url}
          </p>
        </div>
        <StatusDot view={view} />
        {view.status !== "connected" ? (
          <button
            type="button"
            aria-label={`Sign in ${view.label}`}
            disabled={busy}
            onClick={onSignIn}
            className={ACTION_BUTTON_CLASS_NAME}
          >
            Sign in
          </button>
        ) : null}
        <button
          type="button"
          aria-label={`Disconnect ${view.label}`}
          disabled={busy}
          onClick={onDisconnect}
          className={ACTION_BUTTON_CLASS_NAME}
        >
          Disconnect
        </button>
      </div>
      <details className="rounded-lg border border-content/10 bg-background-base px-3 py-2">
        <summary className="cursor-pointer select-none text-[11px] text-content-muted hover:text-content">
          Connection details
        </summary>
        <dl className="mt-2 space-y-1 text-[11px] text-content-muted">
          <div>
            <dt className="inline text-content-muted">Server </dt>
            <dd className="inline break-all">{view.url}</dd>
          </div>
          <div>
            <dt className="inline text-content-muted">Type </dt>
            <dd className="inline">
              {view.preset === null ? "Custom server" : "Catalog connector"}
            </dd>
          </div>
        </dl>
      </details>
    </div>
  );
}

function PresetRow({
  preset,
  busy,
  onConnect,
}: {
  preset: ConnectorPreset;
  busy: boolean;
  onConnect: (clientId?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [clientId, setClientId] = useState("");
  return (
    <div className="rounded-xl px-2 py-2 hover:bg-content/5">
      <div className="flex items-center gap-3">
        <ConnectorGlyph preset={preset.id} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[13px] font-medium text-content">
              {preset.label}
            </span>
            <a
              href={preset.docs}
              target="_blank"
              rel="noreferrer"
              aria-label={`${preset.label} documentation`}
              className="shrink-0 rounded p-0.5 text-content/35 hover:text-content"
            >
              <ExternalLink className="size-3" />
            </a>
          </div>
          <p className="truncate text-[12px] text-content-muted">
            {preset.description}
          </p>
        </div>
        {preset.requiresOwnApp ? (
          <button
            type="button"
            aria-label={`Set up ${preset.label}`}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="grid size-7 shrink-0 place-items-center rounded-md border border-stroke text-content/55 hover:bg-content/5"
          >
            <Plus className="size-3.5" />
          </button>
        ) : (
          <button
            type="button"
            aria-label={`Connect ${preset.label}`}
            disabled={busy}
            onClick={() => onConnect()}
            className={ACTION_BUTTON_CLASS_NAME}
          >
            {busy ? "Connecting…" : "Connect"}
          </button>
        )}
      </div>
      {preset.requiresOwnApp && open ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 pl-14">
          <input
            value={clientId}
            onChange={(event) => setClientId(event.target.value)}
            aria-label={`${preset.label} client ID`}
            placeholder="OAuth client ID"
            spellCheck={false}
            className="h-7 min-w-0 flex-1 rounded-md border border-stroke bg-background-base px-2 font-mono text-[11px] text-content"
          />
          {preset.appSetupUrl ? (
            <a
              href={preset.appSetupUrl}
              target="_blank"
              rel="noreferrer"
              className="text-[11px] text-content-muted hover:text-content"
            >
              Create an OAuth app
            </a>
          ) : null}
          <button
            type="button"
            aria-label={`Connect ${preset.label}`}
            disabled={busy || clientId.trim() === ""}
            onClick={() => onConnect(clientId.trim() || undefined)}
            className={ACTION_BUTTON_CLASS_NAME}
          >
            {busy ? "Connecting…" : "Connect"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function ConnectorsPage() {
  const [presets, setPresets] = useState<ConnectorPreset[]>([]);
  const [views, setViews] = useState<ConnectorView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [customUrl, setCustomUrl] = useState("");
  const [customClientId, setCustomClientId] = useState("");

  const refresh = useCallback(async () => {
    try {
      const [nextPresets, nextViews] = await Promise.all([
        connectorPresets(),
        connectorList(),
      ]);
      setPresets(nextPresets);
      setViews(nextViews);
      setError("");
    } catch (cause) {
      setError(connectErrorCopy(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(
    () =>
      onConnectorEvent((event) => {
        setViews((current) =>
          event.kind === "removed"
            ? current.filter((view) => view.id !== event.id)
            : [
                ...current.filter((view) => view.id !== event.connector.id),
                event.connector,
              ],
        );
      }),
    [],
  );

  function upsert(view: ConnectorView) {
    setViews((current) => [
      ...current.filter((entry) => entry.id !== view.id),
      view,
    ]);
  }

  async function connect(input: {
    preset?: string;
    url?: string;
    clientId?: string;
  }) {
    const key = input.preset ?? "custom";
    setBusy(key);
    setError("");
    trackFeatureAction("plugins", "connector_connect_requested");
    try {
      const view = await connectConnector(input);
      trackFeatureAction("plugins", view.status === "connected" ? "connector_connected" : "connector_attention_required");
      upsert(view);
      if (key === "custom") {
        setCustomUrl("");
        setCustomClientId("");
      }
    } catch (cause) {
      trackFeatureAction("plugins", "connector_connect_failed");
      setError(connectErrorCopy(cause));
    } finally {
      setBusy(null);
    }
  }

  async function disconnect(view: ConnectorView) {
    setBusy(view.id);
    setError("");
    try {
      await disconnectConnector(view.id);
      trackFeatureAction("plugins", "connector_disconnected");
      setViews((current) => current.filter((entry) => entry.id !== view.id));
    } catch (cause) {
      setError(connectErrorCopy(cause));
    } finally {
      setBusy(null);
    }
  }

  function reconnect(view: ConnectorView) {
    void connect(
      view.preset ? { preset: view.preset } : { url: view.url, clientId: undefined },
    );
  }

  function addCustom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const url = customUrl.trim();
    if (url === "") {
      setError("Enter a server URL.");
      return;
    }
    void connect({ url, clientId: customClientId.trim() || undefined });
  }

  const groups = groupConnectors(views, presets);
  const rows = [...groups.connected, ...groups.needsAttention];
  const shelves = SHELF_ORDER.map((category) => ({
    category,
    items: groups.available.filter((preset) => preset.category === category),
  })).filter((shelf) => shelf.items.length > 0);

  return (
    <div className="space-y-5">
      {error ? (
        <p
          role="alert"
          className="rounded-md border border-state-danger/30 bg-state-danger/10 p-3 text-xs text-state-danger"
        >
          {error}
        </p>
      ) : null}
      <Shelf
        title="Your connectors"
        action={
          <button
            type="button"
            aria-label="Refresh connectors"
            onClick={() => void refresh()}
            disabled={loading || busy !== null}
            className="grid size-7 place-items-center rounded-md border border-stroke text-content/55 hover:bg-content/5 disabled:opacity-50"
          >
            <RefreshCw className="size-3.5" />
          </button>
        }
      >
        {loading ? (
          <p className="flex items-center gap-2 text-sm text-content-muted">
            <LoaderCircle className="size-3.5 animate-spin" />
            Checking connectors…
          </p>
        ) : rows.length > 0 ? (
          <div className="grid gap-2 sm:grid-cols-2">
            {rows.map((view) => (
              <ConnectedCard
                key={view.id}
                view={view}
                busy={busy !== null}
                onSignIn={() => reconnect(view)}
                onDisconnect={() => void disconnect(view)}
              />
            ))}
          </div>
        ) : null}
      </Shelf>
      {shelves.map((shelf) => (
        <Shelf key={shelf.category} title={SHELF_LABELS[shelf.category]}>
          <div className="grid gap-1 sm:grid-cols-2">
            {shelf.items.map((preset) => (
              <PresetRow
                key={preset.id}
                preset={preset}
                busy={busy === preset.id}
                onConnect={(clientId) =>
                  void connect({ preset: preset.id, clientId })
                }
              />
            ))}
          </div>
        </Shelf>
      ))}
      <Shelf title="Custom server">
        <form
          onSubmit={addCustom}
          className="flex flex-wrap items-end gap-2 rounded-xl border border-content/10 bg-content/3 p-3"
        >
          <label className="min-w-48 flex-1 text-xs text-content/65">
            Custom server URL
            <input
              value={customUrl}
              onChange={(event) => setCustomUrl(event.target.value)}
              aria-label="Custom server URL"
              spellCheck={false}
              placeholder="https://mcp.example.com/mcp"
              className="mt-1 block h-7 w-full rounded-md border border-stroke bg-background-base px-2 text-[12px] text-content"
            />
          </label>
          <label className="min-w-36 flex-1 text-xs text-content/65">
            Client ID <span className="text-content-muted">(optional)</span>
            <input
              value={customClientId}
              onChange={(event) => setCustomClientId(event.target.value)}
              aria-label="Custom client ID"
              spellCheck={false}
              className="mt-1 block h-7 w-full rounded-md border border-stroke bg-background-base px-2 font-mono text-[11px] text-content"
            />
          </label>
          <button
            type="submit"
            aria-label="Connect custom server"
            disabled={busy !== null}
            className="h-7 rounded-md border border-stroke px-3 text-xs hover:bg-content/5 disabled:opacity-50"
          >
            {busy === "custom" ? "Connecting…" : "Connect"}
          </button>
        </form>
      </Shelf>
    </div>
  );
}
