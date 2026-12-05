export const PLUGIN_POLICY_KEY = "vibegrid.pluginPolicy.v1";
export const MAX_PLUGIN_POLICY_ENTRIES = 256;
export const PLUGIN_POLICY_CHANGE_EVENT = "vibegrid:plugin-policy-change";

const MAX_POLICY_BYTES = 128 * 1024;
const MAX_ACCOUNT_ID_LENGTH = 80;
const MAX_PLUGIN_ID_LENGTH = 200;

export type PluginTrust = "unknown" | "trusted" | "blocked";
export type PluginPolicyEntry = {
  provider: string;
  accountId: string;
  pluginId: string;
  trust: PluginTrust;
  enabled: boolean;
};
export type PluginPolicySubject = Pick<PluginPolicyEntry, "provider" | "accountId"> & {
  id: string;
};
export type PluginPolicyState = {
  entries: PluginPolicyEntry[];
  invalid: boolean;
};

function invalidState(): PluginPolicyState {
  return { entries: [], invalid: true };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validAccountId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_ACCOUNT_ID_LENGTH &&
    /^[A-Za-z0-9_-]+$/.test(value)
  );
}

function validPluginId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= MAX_PLUGIN_ID_LENGTH &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}

export function pluginPolicyKey(subject: PluginPolicySubject): string {
  return JSON.stringify([subject.provider, subject.accountId, subject.id]);
}

function normalizeEntries(value: unknown): PluginPolicyEntry[] | null {
  if (!Array.isArray(value) || value.length > MAX_PLUGIN_POLICY_ENTRIES) {
    return null;
  }
  const seen = new Set<string>();
  const entries: PluginPolicyEntry[] = [];
  for (const item of value) {
    if (!isRecord(item)) return null;
    const { provider, accountId, pluginId, trust, enabled } = item;
    if (
      (provider !== "claude" && provider !== "codex") ||
      !validAccountId(accountId) ||
      !validPluginId(pluginId) ||
      (trust !== "unknown" && trust !== "trusted" && trust !== "blocked") ||
      typeof enabled !== "boolean" ||
      (enabled && trust !== "trusted")
    ) {
      return null;
    }
    const entry: PluginPolicyEntry = {
      provider,
      accountId,
      pluginId,
      trust,
      enabled,
    };
    const key = pluginPolicyKey({
      provider,
      accountId,
      id: pluginId,
    });
    if (seen.has(key)) return null;
    seen.add(key);
    entries.push(entry);
  }
  return entries.sort((left, right) => {
    const leftKey = pluginPolicyKey({
      provider: left.provider,
      accountId: left.accountId,
      id: left.pluginId,
    });
    const rightKey = pluginPolicyKey({
      provider: right.provider,
      accountId: right.accountId,
      id: right.pluginId,
    });
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
  });
}

export function parsePluginPolicy(raw: string | null): PluginPolicyState {
  if (raw === null) return { entries: [], invalid: false };
  try {
    if (new TextEncoder().encode(raw).byteLength > MAX_POLICY_BYTES) {
      return invalidState();
    }
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value) || value.version !== 1) return invalidState();
    const entries = normalizeEntries(value.plugins);
    return entries ? { entries, invalid: false } : invalidState();
  } catch {
    return invalidState();
  }
}

export function loadPluginPolicy(): PluginPolicyState {
  try {
    return parsePluginPolicy(localStorage.getItem(PLUGIN_POLICY_KEY));
  } catch {
    return invalidState();
  }
}

export function savePluginPolicy(entries: PluginPolicyEntry[]): void {
  const normalized = normalizeEntries(entries);
  if (!normalized) throw new Error("Plugin policy is malformed or exceeds the maximum.");
  const serialized = JSON.stringify({ version: 1, plugins: normalized });
  if (new TextEncoder().encode(serialized).byteLength > MAX_POLICY_BYTES) {
    throw new Error("Plugin policy exceeds the bounded storage size.");
  }
  try {
    localStorage.setItem(PLUGIN_POLICY_KEY, serialized);
  } catch {
    throw new Error("Could not save plugin policy.");
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(PLUGIN_POLICY_CHANGE_EVENT));
  }
}

export function updatePluginPolicy(
  entries: PluginPolicyEntry[],
  subject: PluginPolicySubject,
  patch: Partial<Pick<PluginPolicyEntry, "trust" | "enabled">>,
): PluginPolicyEntry[] {
  if (
    (subject.provider !== "claude" && subject.provider !== "codex") ||
    !validAccountId(subject.accountId) ||
    !validPluginId(subject.id)
  ) {
    throw new Error("Invalid plugin policy identity.");
  }
  const normalized = normalizeEntries(entries);
  if (!normalized) throw new Error("Plugin policy is malformed or exceeds the maximum.");
  const key = pluginPolicyKey(subject);
  const current = normalized.find(
    (entry) =>
      pluginPolicyKey({
        provider: entry.provider,
        accountId: entry.accountId,
        id: entry.pluginId,
      }) === key,
  ) ?? {
    provider: subject.provider,
    accountId: subject.accountId,
    pluginId: subject.id,
    trust: "unknown" as const,
    enabled: false,
  };
  const trust = patch.trust ?? current.trust;
  const next: PluginPolicyEntry = {
    ...current,
    trust,
    enabled: trust === "trusted" && (patch.enabled ?? current.enabled),
  };
  const nextEntries = normalized.filter(
    (entry) =>
      pluginPolicyKey({
        provider: entry.provider,
        accountId: entry.accountId,
        id: entry.pluginId,
      }) !== key,
  );
  nextEntries.push(next);
  const result = normalizeEntries(nextEntries);
  if (!result) throw new Error("Plugin policy exceeds the bounded storage size.");
  return result;
}

export function pluginPolicyFor(
  entries: PluginPolicyEntry[],
  invalid: boolean,
  subject: PluginPolicySubject,
): PluginPolicyEntry {
  const fallback: PluginPolicyEntry = {
    provider: subject.provider,
    accountId: subject.accountId,
    pluginId: subject.id,
    trust: "unknown",
    enabled: false,
  };
  if (invalid) return fallback;
  const key = pluginPolicyKey(subject);
  return (
    entries.find(
      (entry) =>
        pluginPolicyKey({
          provider: entry.provider,
          accountId: entry.accountId,
          id: entry.pluginId,
        }) === key,
    ) ?? fallback
  );
}

export function subscribePluginPolicy(listener: () => void): () => void {
  const onStorage = (event: StorageEvent): void => {
    if (event.key === PLUGIN_POLICY_KEY || event.key === null) listener();
  };
  window.addEventListener(PLUGIN_POLICY_CHANGE_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(PLUGIN_POLICY_CHANGE_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}
