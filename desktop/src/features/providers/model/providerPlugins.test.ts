import { describe, expect, it } from "vitest";
import {
  PLUGIN_PROVIDERS,
  filterPlugins,
  parseProviderPlugins,
  pluginInstallCommand,
  supportsPluginDiscovery,
  type ProviderPlugin,
} from "./providerPlugins";

function plugin(overrides: Partial<ProviderPlugin>): ProviderPlugin {
  return {
    id: "reminders@team",
    name: "reminders",
    description: null,
    marketplace: null,
    provider: "claude",
    accountId: "default",
    ...overrides,
  };
}

describe("supportsPluginDiscovery", () => {
  it("only claims the CLIs with a documented plugin list", () => {
    expect(PLUGIN_PROVIDERS).toEqual(["claude", "codex"]);
    expect(supportsPluginDiscovery("claude")).toBe(true);
    expect(supportsPluginDiscovery("codex")).toBe(true);
    expect(supportsPluginDiscovery("cursor")).toBe(false);
    expect(supportsPluginDiscovery("devin")).toBe(false);
    expect(supportsPluginDiscovery("")).toBe(false);
  });
});

describe("parseProviderPlugins", () => {
  it("tags host rows with their provider and keeps the marketplace", () => {
    expect(
      parseProviderPlugins("claude", "account-work", [
        {
          id: "reminders@team",
          name: "reminders",
          description: "Reminder helpers",
          marketplace: "team",
        },
        { id: "bare@team", name: "bare", description: null, marketplace: "team" },
      ]),
    ).toEqual([
      plugin({
        id: "reminders@team",
        name: "reminders",
        description: "Reminder helpers",
        marketplace: "team",
        accountId: "account-work",
      }),
      plugin({
        id: "bare@team",
        name: "bare",
        marketplace: "team",
        accountId: "account-work",
      }),
    ]);
  });

  it("skips malformed rows and duplicates", () => {
    expect(
      parseProviderPlugins("codex", "account-personal", [
        { id: "a@m", name: "a" },
        { id: "a@m", name: "a", description: "second wins nothing" },
        { id: "b@m" },
        { id: "", name: "no-id" },
        "junk",
        null,
      ]),
    ).toEqual([
      plugin({
        id: "a@m",
        name: "a",
        provider: "codex",
        accountId: "account-personal",
      }),
      plugin({
        id: "no-id",
        name: "no-id",
        provider: "codex",
        accountId: "account-personal",
      }),
    ]);
  });

  it("reads anything unknown as no plugins", () => {
    expect(parseProviderPlugins("claude", "default", null)).toEqual([]);
    expect(parseProviderPlugins("claude", "default", { installed: [] })).toEqual([]);
    expect(parseProviderPlugins("claude", "default", [])).toEqual([]);
  });

  it("keeps provider and account identity when plugin ids match", () => {
    const row = { id: "shared@team", name: "shared" };
    expect(parseProviderPlugins("claude", "account-work", [row])).toEqual([
      plugin({
        id: "shared@team",
        name: "shared",
        provider: "claude",
        accountId: "account-work",
      }),
    ]);
    expect(parseProviderPlugins("codex", "account-personal", [row])).toEqual([
      plugin({
        id: "shared@team",
        name: "shared",
        provider: "codex",
        accountId: "account-personal",
      }),
    ]);
  });
});

describe("filterPlugins", () => {
  const plugins = [
    plugin({ id: "reminders@team", name: "reminders", marketplace: "team", description: "Reminder helpers" }),
    plugin({ id: "pdf@local", name: "pdf-tools", marketplace: "local", provider: "codex" }),
  ];

  it("matches name, marketplace and description case-insensitively", () => {
    expect(filterPlugins(plugins, "REMIND")).toEqual([plugins[0]]);
    expect(filterPlugins(plugins, "local")).toEqual([plugins[1]]);
    expect(filterPlugins(plugins, "helpers")).toEqual([plugins[0]]);
  });

  it("returns everything for a blank query", () => {
    expect(filterPlugins(plugins, "")).toEqual(plugins);
    expect(filterPlugins(plugins, "   ")).toEqual(plugins);
  });

  it("returns nothing when no row matches", () => {
    expect(filterPlugins(plugins, "kubernetes")).toEqual([]);
  });
});

describe("pluginInstallCommand", () => {
  it("names each provider's own install command", () => {
    expect(pluginInstallCommand("claude")).toBe("claude plugin install");
    expect(pluginInstallCommand("codex")).toBe("codex plugin add");
  });
});
