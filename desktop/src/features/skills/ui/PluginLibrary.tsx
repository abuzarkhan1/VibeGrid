import { useEffect, useMemo, useState } from "react";
import { RefreshCw, Search } from "../../../shared/ui/icons";
import { useProviderPlugins } from "../../providers/model/useProviderPlugins";
import {
  PLUGIN_PROVIDERS,
  filterPlugins,
  pluginInstallCommand,
} from "../../providers/model/providerPlugins";
import {
  providerAccountLabel,
} from "../../providers/model/providerAccounts";
import {
  loadPluginPolicy,
  pluginPolicyFor,
  pluginPolicyKey,
  savePluginPolicy,
  subscribePluginPolicy,
  updatePluginPolicy,
  type PluginPolicyEntry,
  type PluginPolicyState,
  type PluginTrust,
} from "../../providers/model/pluginPolicy";
import { providerLabel } from "../../usage/model/providerCapabilities";

/** Installed plugins per provider, read from each CLI. Read-only by design: the
 * install and remove commands stay in the provider's own terminal. */
export function PluginLibrary({
  cwd,
  refreshToken = 0,
}: {
  cwd?: string;
  refreshToken?: number;
}) {
  const [query, setQuery] = useState("");
  const [reload, setReload] = useState(0);
  const [policy, setPolicy] = useState<PluginPolicyState>(() =>
    loadPluginPolicy(),
  );
  const [policyError, setPolicyError] = useState<string | null>(null);
  const { plugins, errors, loading } = useProviderPlugins(
    cwd,
    refreshToken + reload,
  );
  useEffect(
    () =>
      subscribePluginPolicy(() => {
        setPolicy(loadPluginPolicy());
      }),
    [],
  );
  const commitPolicy = (entries: PluginPolicyEntry[]): void => {
    try {
      savePluginPolicy(entries);
      setPolicy(loadPluginPolicy());
      setPolicyError(null);
    } catch {
      setPolicyError("Could not save the local plugin policy. Try again.");
    }
  };
  const filtered = useMemo(
    () => filterPlugins(plugins, query),
    [plugins, query],
  );
  const installHint = PLUGIN_PROVIDERS.map(
    (provider) => `${pluginInstallCommand(provider)} <plugin>@<marketplace>`,
  ).join("  ·  ");
  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 pb-3">
        <span className="shrink-0 text-[12px] text-content/40 tabular-nums">
          {loading
            ? "…"
            : `${filtered.length} ${filtered.length === 1 ? "plugin" : "plugins"}`}
        </span>
        <label className="flex h-7 w-52 min-w-0 flex-1 items-center gap-2 rounded-md border border-content/10 px-2 text-content-muted focus-within:border-content/20">
          <Search className="size-3.5 shrink-0" strokeWidth={1.75} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter"
            aria-label="Filter plugins"
            spellCheck={false}
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent text-[12px] text-content outline-none placeholder:text-content-muted"
          />
        </label>
        <button
          type="button"
          aria-label="Refresh plugins"
          title="Re-read installed plugins"
          onClick={() => setReload((value) => value + 1)}
          className="grid size-6 shrink-0 place-items-center rounded-md text-content/45 hover:bg-content/10 hover:text-content"
        >
          <RefreshCw
            className={`size-3.5 ${loading ? "animate-spin" : ""}`}
            strokeWidth={1.75}
          />
        </button>
        <span className="ml-auto min-w-0 truncate text-[11px] text-content-muted">
          Install with {installHint}
        </span>
      </div>

      {policy.invalid ? (
        <p role="alert" className="pb-2 text-[12px] text-state-danger">
          Local plugin policy is malformed. Plugin controls are disabled and
          Claude plugin skills stay hidden until the stored policy is repaired.
        </p>
      ) : null}
      {policyError ? (
        <p role="alert" className="pb-2 text-[12px] text-state-danger">
          {policyError}
        </p>
      ) : null}
      {errors.map((error) => (
        <p key={error} role="alert" className="pb-2 text-[12px] text-state-danger">
          {error}
        </p>
      ))}

      {loading && plugins.length === 0 ? (
        <p className="text-[12px] text-content-muted">Loading plugins…</p>
      ) : filtered.length === 0 ? (
        <p className="text-[12px] text-content/45">
          {plugins.length === 0 ? "No plugins installed." : "No matching plugins"}
        </p>
      ) : (
        <ul className="overflow-hidden rounded-lg border border-content/10">
          {filtered.map((plugin) => {
            const subject = {
              provider: plugin.provider,
              accountId: plugin.accountId,
              id: plugin.id,
            };
            const entry = pluginPolicyFor(policy.entries, policy.invalid, subject);
            const accountLabel = providerAccountLabel(
              plugin.provider,
              plugin.accountId,
            );
            const providerName = providerLabel(plugin.provider);
            const trustLabel = `Trust ${providerName} ${accountLabel} plugin ${plugin.id}`;
            const enabledLabel = `Enable ${providerName} ${accountLabel} plugin ${plugin.id}`;
            return (
              <li
                key={pluginPolicyKey(subject)}
                className="border-b border-content/5 px-3 py-2 last:border-b-0"
              >
                <div className="flex items-center gap-2">
                  <span className="min-w-0 truncate text-[12px] text-content">
                    {plugin.name}
                  </span>
                  <span className="shrink-0 rounded-full bg-content/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-content/60">
                    {providerName}
                  </span>
                  <span className="shrink-0 truncate text-[11px] text-content-muted">
                    {accountLabel}
                  </span>
                  {plugin.marketplace ? (
                    <span className="w-32 shrink-0 truncate text-right font-sans text-[11px] text-content-muted">
                      {plugin.marketplace}
                    </span>
                  ) : null}
                </div>
                {plugin.description ? (
                  <p
                    className="mt-0.5 truncate text-[12px] text-content-muted"
                    title={plugin.description}
                  >
                    {plugin.description}
                  </p>
                ) : null}
                <p className="mt-0.5 truncate font-sans text-[11px] text-content-muted">
                  {plugin.id}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1.5 text-[11px] text-content-muted">
                    Trust
                    <select
                      aria-label={trustLabel}
                      value={entry.trust}
                      disabled={policy.invalid}
                      onChange={(event) => {
                        commitPolicy(
                          updatePluginPolicy(policy.entries, subject, {
                            trust: event.target.value as PluginTrust,
                          }),
                        );
                      }}
                      className="h-6 rounded-md border border-content/10 bg-transparent px-1.5 text-[11px] text-content outline-none focus-visible:border-content/20 disabled:opacity-50"
                    >
                      <option value="unknown">Unknown</option>
                      <option value="trusted">Trusted locally</option>
                      <option value="blocked">Blocked</option>
                    </select>
                  </label>
                  <button
                    type="button"
                    role="switch"
                    aria-label={enabledLabel}
                    aria-checked={entry.enabled}
                    disabled={policy.invalid || entry.trust !== "trusted"}
                    onClick={() => {
                      commitPolicy(
                        updatePluginPolicy(policy.entries, subject, {
                          enabled: !entry.enabled,
                        }),
                      );
                    }}
                    className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${entry.enabled ? "bg-accent" : "bg-content/20"}`}
                  >
                    <span
                      aria-hidden="true"
                      className={`absolute top-0.5 size-4 rounded-full bg-white transition-[left] ${entry.enabled ? "left-4.5" : "left-0.5"}`}
                    />
                  </button>
                  <span className="text-[11px] text-content-muted">
                    {plugin.provider === "claude"
                      ? "VibeGrid catalog gate; Claude execution still follows provider settings."
                      : "Enabled is a provider-controlled, catalog-only preference; it does not change Codex execution."}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="pt-3 text-[12px] text-content-muted">
        Discovery reads local provider catalogs; VibeGrid does not verify
        signatures or sandbox plugins. Local controls govern VibeGrid's catalog,
        not provider execution. Install and remove plugins in the provider
        terminal.
      </p>
    </div>
  );
}
