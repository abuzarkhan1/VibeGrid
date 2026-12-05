/** Providers whose CLI exposes a documented `plugin list --json` surface. */
export const PLUGIN_PROVIDERS = ["claude", "codex"] as const;

export type PluginProvider = (typeof PLUGIN_PROVIDERS)[number];

export type ProviderPlugin = {
  id: string;
  name: string;
  description: string | null;
  marketplace: string | null;
  provider: PluginProvider;
  accountId: string;
};

export function supportsPluginDiscovery(
  provider: string,
): provider is PluginProvider {
  return (PLUGIN_PROVIDERS as readonly string[]).includes(provider);
}

export function pluginInstallCommand(provider: PluginProvider): string {
  return provider === "claude" ? "claude plugin install" : "codex plugin add";
}

/** Host rows are already normalized; this only rejects anything malformed. */
export function parseProviderPlugins(
  provider: PluginProvider,
  accountId: string,
  value: unknown,
): ProviderPlugin[] {
  if (!Array.isArray(value)) return [];
  const plugins: ProviderPlugin[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const name =
      typeof record.name === "string" && record.name.trim()
        ? record.name
        : null;
    if (!name) continue;
    const id =
      typeof record.id === "string" && record.id.trim() ? record.id : name;
    if (seen.has(id)) continue;
    seen.add(id);
    plugins.push({
      id,
      name,
      description:
        typeof record.description === "string" ? record.description : null,
      marketplace:
        typeof record.marketplace === "string" ? record.marketplace : null,
      provider,
      accountId,
    });
  }
  return plugins;
}

export function filterPlugins(
  plugins: ProviderPlugin[],
  query: string,
): ProviderPlugin[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return plugins;
  return plugins.filter((plugin) =>
    `${plugin.name} ${plugin.marketplace ?? ""} ${plugin.description ?? ""}`
      .toLowerCase()
      .includes(needle),
  );
}
