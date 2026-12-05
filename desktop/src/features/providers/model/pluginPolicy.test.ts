// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_PLUGIN_POLICY_ENTRIES,
  PLUGIN_POLICY_KEY,
  loadPluginPolicy,
  parsePluginPolicy,
  pluginPolicyFor,
  savePluginPolicy,
  subscribePluginPolicy,
  updatePluginPolicy,
  type PluginPolicyEntry,
  type PluginPolicySubject,
} from "./pluginPolicy";

const claudeWork: PluginPolicySubject = {
  provider: "claude",
  accountId: "account-work",
  id: "shared@team",
};
const codexPersonal: PluginPolicySubject = {
  provider: "codex",
  accountId: "account-personal",
  id: "shared@team",
};

function entry(
  subject: PluginPolicySubject,
  overrides: Partial<PluginPolicyEntry> = {},
): PluginPolicyEntry {
  return {
    provider: subject.provider,
    accountId: subject.accountId,
    pluginId: subject.id,
    trust: "trusted",
    enabled: true,
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("plugin policy", () => {
  it("defaults a new discovery to unknown and disabled", () => {
    expect(pluginPolicyFor([], false, claudeWork)).toEqual({
      provider: "claude",
      accountId: "account-work",
      pluginId: "shared@team",
      trust: "unknown",
      enabled: false,
    });
  });

  it("keeps provider, account, and plugin identity distinct", () => {
    const entries = [entry(claudeWork)];
    expect(pluginPolicyFor(entries, false, claudeWork).enabled).toBe(true);
    expect(pluginPolicyFor(entries, false, codexPersonal)).toEqual({
      provider: "codex",
      accountId: "account-personal",
      pluginId: "shared@team",
      trust: "unknown",
      enabled: false,
    });
    expect(
      pluginPolicyFor(entries, false, { ...claudeWork, accountId: "default" })
        .enabled,
    ).toBe(false);
    expect(
      pluginPolicyFor(entries, false, { ...claudeWork, id: "other@team" })
        .enabled,
    ).toBe(false);
  });

  it("revoking trust to unknown or blocked always disables", () => {
    const trusted = [entry(claudeWork)];
    expect(
      updatePluginPolicy(trusted, claudeWork, { trust: "unknown" }),
    ).toEqual([entry(claudeWork, { trust: "unknown", enabled: false })]);
    expect(
      updatePluginPolicy(trusted, claudeWork, { trust: "blocked" }),
    ).toEqual([entry(claudeWork, { trust: "blocked", enabled: false })]);
  });

  it("does not enable an unknown or blocked plugin", () => {
    expect(
      updatePluginPolicy([], claudeWork, { trust: "unknown", enabled: true }),
    ).toEqual([entry(claudeWork, { trust: "unknown", enabled: false })]);
    expect(
      updatePluginPolicy([], claudeWork, { trust: "blocked", enabled: true }),
    ).toEqual([entry(claudeWork, { trust: "blocked", enabled: false })]);
  });

  it("persists a bounded policy and reloads it", () => {
    savePluginPolicy([entry(claudeWork), entry(codexPersonal)]);
    expect(localStorage.getItem(PLUGIN_POLICY_KEY)).not.toBeNull();
    expect(loadPluginPolicy()).toEqual({
      entries: [entry(claudeWork), entry(codexPersonal)],
      invalid: false,
    });
  });

  it.each([
    "not json",
    "null",
    "[]",
    JSON.stringify({ version: 2, plugins: [] }),
    JSON.stringify({ version: 1, plugins: {} }),
    JSON.stringify({
      version: 1,
      plugins: [entry(claudeWork, { trust: "verified" as never })],
    }),
    JSON.stringify({
      version: 1,
      plugins: [{ ...entry(claudeWork), pluginId: "" }],
    }),
  ])("fails closed without throwing for malformed storage: %s", (raw) => {
    localStorage.setItem(PLUGIN_POLICY_KEY, raw);
    expect(loadPluginPolicy()).toEqual({ entries: [], invalid: true });
    expect(pluginPolicyFor([], true, claudeWork).enabled).toBe(false);
  });

  it("rejects duplicate identities and oversized policies", () => {
    expect(parsePluginPolicy(JSON.stringify({
      version: 1,
      plugins: [entry(claudeWork), entry(claudeWork)],
    }))).toEqual({ entries: [], invalid: true });
    const tooMany = Array.from({ length: MAX_PLUGIN_POLICY_ENTRIES + 1 }, (_, index) =>
      entry({ ...claudeWork, id: `plugin-${index}@team` }),
    );
    expect(() => savePluginPolicy(tooMany)).toThrow(/bounded|maximum|too many/i);
  });

  it("keeps the previous policy when storage cannot be written", () => {
    savePluginPolicy([entry(claudeWork)]);
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(() => savePluginPolicy([])).toThrow(/save/i);
    expect(loadPluginPolicy().entries).toEqual([entry(claudeWork)]);
  });

  it("notifies policy subscribers after a successful save", () => {
    const listener = vi.fn();
    const unsubscribe = subscribePluginPolicy(listener);
    savePluginPolicy([entry(claudeWork)]);
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
    savePluginPolicy([]);
    expect(listener).toHaveBeenCalledOnce();
  });
});
