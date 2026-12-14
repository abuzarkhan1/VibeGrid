import {
  HOOK_EVENTS,
  type HookConfigFile,
  type HookDefinition,
  type HookEventName,
  type HookFailurePolicy,
  type HookMode,
  type HookSettings,
} from "./types";

/** Workspace-scoped hook config file, relative to the workspace root. */
export const HOOK_CONFIG_RELATIVE_PATH = ".vibegrid/hooks.json";
/** App-level hook settings live in localStorage under this key. */
export const HOOK_SETTINGS_STORAGE_KEY = "vibegrid.hooks";

export const HOOK_DEFAULT_TIMEOUT_MS = 5_000;
export const HOOK_MIN_TIMEOUT_MS = 50;
export const HOOK_MAX_TIMEOUT_MS = 60_000;
export const HOOK_MAX_DEFINITIONS = 100;
export const HOOK_MAX_COMMAND_LENGTH = 8_000;

const EVENT_SET = new Set<string>(HOOK_EVENTS);

export const DEFAULT_HOOK_SETTINGS: HookSettings = {
  enabled: true,
  trustWorkspaceConfig: false,
  hooks: [],
};

export type HookConfigParseResult = {
  config: HookConfigFile;
  issues: string[];
};

export type HookDefinitionParseResult = {
  hook?: HookDefinition;
  issues: string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function clampHookTimeout(timeoutMs: unknown): number {
  if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs)) {
    return HOOK_DEFAULT_TIMEOUT_MS;
  }
  return Math.min(
    HOOK_MAX_TIMEOUT_MS,
    Math.max(HOOK_MIN_TIMEOUT_MS, Math.round(timeoutMs)),
  );
}

/**
 * Parse one hook definition. Invalid fields drop the hook and explain why
 * instead of running a half-configured command.
 */
export function parseHookDefinition(
  value: unknown,
  label = "hook",
): HookDefinitionParseResult {
  const issues: string[] = [];
  if (!isRecord(value)) {
    return { issues: [`${label} must be an object`] };
  }
  const id = typeof value.id === "string" ? value.id.trim() : "";
  if (!id) issues.push(`${label}.id must be a non-empty string`);
  else if (id.length > 100) issues.push(`${label}.id is too long`);
  const event = value.event;
  if (typeof event !== "string" || !EVENT_SET.has(event)) {
    issues.push(
      `${label}.event must be one of: ${HOOK_EVENTS.join(", ")}`,
    );
  }
  const command = typeof value.command === "string" ? value.command.trim() : "";
  if (!command) issues.push(`${label}.command must be a non-empty string`);
  else if (command.length > HOOK_MAX_COMMAND_LENGTH) {
    issues.push(`${label}.command is too long`);
  }
  let matcher: string | undefined;
  if (value.matcher !== undefined) {
    if (typeof value.matcher !== "string") {
      issues.push(`${label}.matcher must be a string`);
    } else if (value.matcher.trim()) {
      matcher = value.matcher.trim();
    }
  }
  let timeoutMs: number | undefined;
  if (value.timeoutMs !== undefined) {
    if (
      typeof value.timeoutMs !== "number" ||
      !Number.isFinite(value.timeoutMs) ||
      value.timeoutMs < HOOK_MIN_TIMEOUT_MS ||
      value.timeoutMs > HOOK_MAX_TIMEOUT_MS
    ) {
      issues.push(
        `${label}.timeoutMs must be between ${HOOK_MIN_TIMEOUT_MS} and ${HOOK_MAX_TIMEOUT_MS}`,
      );
    } else {
      timeoutMs = Math.round(value.timeoutMs);
    }
  }
  let mode: HookMode | undefined;
  if (value.mode !== undefined) {
    if (value.mode !== "observe" && value.mode !== "gate") {
      issues.push(`${label}.mode must be "observe" or "gate"`);
    } else {
      mode = value.mode;
    }
  }
  let onFailure: HookFailurePolicy | undefined;
  if (value.onFailure !== undefined) {
    if (value.onFailure !== "continue" && value.onFailure !== "block") {
      issues.push(`${label}.onFailure must be "continue" or "block"`);
    } else {
      onFailure = value.onFailure;
    }
  }
  let enabled: boolean | undefined;
  if (value.enabled !== undefined) {
    if (typeof value.enabled !== "boolean") {
      issues.push(`${label}.enabled must be a boolean`);
    } else {
      enabled = value.enabled;
    }
  }
  if (issues.length > 0) return { issues };
  return {
    hook: {
      id,
      event: event as HookEventName,
      command,
      ...(matcher !== undefined ? { matcher } : {}),
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      ...(mode !== undefined ? { mode } : {}),
      ...(onFailure !== undefined ? { onFailure } : {}),
      ...(enabled !== undefined ? { enabled } : {}),
    },
    issues: [],
  };
}

/**
 * Parse a `.vibegrid/hooks.json` document. Valid hooks survive alongside
 * reported issues so one broken entry does not hide the rest of the file.
 */
export function parseHookConfig(raw: unknown): HookConfigParseResult {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch (error) {
      return {
        config: { version: 1, hooks: [] },
        issues: [
          `Hook config is not valid JSON: ${
            error instanceof Error ? error.message : String(error)
          }`,
        ],
      };
    }
  }
  if (!isRecord(value)) {
    return {
      config: { version: 1, hooks: [] },
      issues: ["Hook config must be a JSON object"],
    };
  }
  if (value.version !== 1) {
    return {
      config: { version: 1, hooks: [] },
      issues: ['Hook config version must be 1'],
    };
  }
  if (!Array.isArray(value.hooks)) {
    return {
      config: { version: 1, hooks: [] },
      issues: ['Hook config must contain a "hooks" array'],
    };
  }
  const issues: string[] = [];
  const hooks: HookDefinition[] = [];
  const ids = new Set<string>();
  for (let index = 0; index < value.hooks.length; index++) {
    if (index >= HOOK_MAX_DEFINITIONS) {
      issues.push(
        `Hook config has more than ${HOOK_MAX_DEFINITIONS} hooks; extra entries were ignored`,
      );
      break;
    }
    const parsed = parseHookDefinition(
      value.hooks[index],
      `hooks[${index}]`,
    );
    if (!parsed.hook) {
      issues.push(...parsed.issues);
      continue;
    }
    if (ids.has(parsed.hook.id)) {
      issues.push(`Duplicate hook id: ${parsed.hook.id}`);
      continue;
    }
    ids.add(parsed.hook.id);
    hooks.push(parsed.hook);
  }
  return { config: { version: 1, hooks }, issues };
}

export function serializeHookConfig(config: HookConfigFile): string {
  return `${JSON.stringify({ version: 1, hooks: config.hooks }, null, 2)}\n`;
}

/** Parse the app-level hook settings stored in localStorage. */
export function parseHookSettings(raw: unknown): HookSettings {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return DEFAULT_HOOK_SETTINGS;
    }
  }
  if (!isRecord(value)) return DEFAULT_HOOK_SETTINGS;
  const hooks: HookDefinition[] = [];
  const ids = new Set<string>();
  if (Array.isArray(value.hooks)) {
    for (let index = 0; index < value.hooks.length; index++) {
      if (index >= HOOK_MAX_DEFINITIONS) break;
      const parsed = parseHookDefinition(value.hooks[index], `hooks[${index}]`);
      if (!parsed.hook || ids.has(parsed.hook.id)) continue;
      ids.add(parsed.hook.id);
      hooks.push(parsed.hook);
    }
  }
  return {
    enabled: typeof value.enabled === "boolean" ? value.enabled : true,
    trustWorkspaceConfig:
      typeof value.trustWorkspaceConfig === "boolean"
        ? value.trustWorkspaceConfig
        : false,
    hooks,
  };
}

function globToRegExp(pattern: string): RegExp {
  let source = "";
  for (const char of pattern) {
    if (char === "*") source += ".*";
    else if (char === "?") source += ".";
    else source += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`, "i");
}

/**
 * Match a hook's matcher against target strings. Omitted or `*` matches
 * everything; `|` separates alternatives; each alternative is a case-insensitive
 * glob where `*` matches any run of characters and `?` matches one character.
 */
export function hookMatcherMatches(
  matcher: string | undefined,
  targets: readonly string[],
): boolean {
  const pattern = matcher?.trim();
  if (!pattern || pattern === "*") return true;
  const alternatives = pattern
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean);
  if (alternatives.length === 0) return true;
  if (targets.length === 0) return false;
  return alternatives.some((alternative) => {
    const expression = globToRegExp(alternative);
    return targets.some((target) => expression.test(target));
  });
}

/** Hooks that should run for one event, in deterministic declaration order. */
export function selectMatchingHooks(
  hooks: readonly HookDefinition[],
  event: HookEventName,
  targets: readonly string[] = [event],
): HookDefinition[] {
  return hooks.filter(
    (hook) =>
      hook.enabled !== false &&
      hook.event === event &&
      hookMatcherMatches(hook.matcher, targets),
  );
}

/**
 * Merge workspace hooks and app hooks. Workspace hooks come first in file
 * order, then app hooks; a workspace hook id shadows an app hook with the same
 * id. Nothing is returned while the master switch is off, and workspace hooks
 * only participate when the user trusted the workspace config file.
 */
export function effectiveHookDefinitions(
  workspaceHooks: readonly HookDefinition[],
  settings: HookSettings,
): HookDefinition[] {
  if (!settings.enabled) return [];
  const seen = new Set<string>();
  const merged: HookDefinition[] = [];
  const push = (hook: HookDefinition) => {
    if (hook.enabled === false || seen.has(hook.id)) return;
    seen.add(hook.id);
    merged.push(hook);
  };
  if (settings.trustWorkspaceConfig) {
    for (const hook of workspaceHooks) push(hook);
  }
  for (const hook of settings.hooks) push(hook);
  return merged;
}
