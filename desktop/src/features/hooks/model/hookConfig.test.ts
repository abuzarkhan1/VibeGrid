import { describe, expect, it } from "vitest";
import {
  HOOK_DEFAULT_TIMEOUT_MS,
  HOOK_MAX_TIMEOUT_MS,
  HOOK_MIN_TIMEOUT_MS,
  clampHookTimeout,
  effectiveHookDefinitions,
  hookMatcherMatches,
  parseHookConfig,
  parseHookDefinition,
  parseHookSettings,
  selectMatchingHooks,
  serializeHookConfig,
} from "./hookConfig";
import type { HookDefinition, HookSettings } from "./types";

const validHook = {
  id: "lint-after-turn",
  event: "turn.after",
  command: "npm run lint",
  matcher: "edit|write",
  timeoutMs: 2500,
  mode: "observe",
  onFailure: "continue",
  enabled: true,
};

describe("parseHookDefinition", () => {
  it("accepts a complete hook", () => {
    const result = parseHookDefinition(validHook);
    expect(result.issues).toEqual([]);
    expect(result.hook).toEqual(validHook);
  });

  it("fills nothing when optional fields are omitted", () => {
    const result = parseHookDefinition({
      id: "notify",
      event: "session.start",
      command: "echo hi",
    });
    expect(result.hook).toEqual({
      id: "notify",
      event: "session.start",
      command: "echo hi",
    });
  });

  it("rejects every malformed field", () => {
    expect(parseHookDefinition(null).issues).toContain("hook must be an object");
    expect(
      parseHookDefinition({ ...validHook, id: " " }).issues.join(" "),
    ).toContain("id must be a non-empty string");
    expect(
      parseHookDefinition({ ...validHook, event: "turn.during" }).issues.join(" "),
    ).toContain("event must be one of");
    expect(
      parseHookDefinition({ ...validHook, command: "  " }).issues.join(" "),
    ).toContain("command must be a non-empty string");
    expect(
      parseHookDefinition({ ...validHook, matcher: 42 }).issues.join(" "),
    ).toContain("matcher must be a string");
    expect(
      parseHookDefinition({ ...validHook, timeoutMs: 10 }).issues.join(" "),
    ).toContain("timeoutMs must be between");
    expect(
      parseHookDefinition({ ...validHook, timeoutMs: "500" }).issues.join(" "),
    ).toContain("timeoutMs must be between");
    expect(
      parseHookDefinition({ ...validHook, mode: "block" }).issues.join(" "),
    ).toContain('mode must be "observe" or "gate"');
    expect(
      parseHookDefinition({ ...validHook, onFailure: "retry" }).issues.join(" "),
    ).toContain('onFailure must be "continue" or "block"');
    expect(
      parseHookDefinition({ ...validHook, enabled: "yes" }).issues.join(" "),
    ).toContain("enabled must be a boolean");
  });
});

describe("parseHookConfig", () => {
  it("parses a workspace document and preserves order", () => {
    const raw = JSON.stringify({
      version: 1,
      hooks: [validHook, { id: "b", event: "session.end", command: "true" }],
    });
    const { config, issues } = parseHookConfig(raw);
    expect(issues).toEqual([]);
    expect(config.hooks.map((hook) => hook.id)).toEqual([
      "lint-after-turn",
      "b",
    ]);
  });

  it("reports invalid JSON and wrong roots", () => {
    expect(parseHookConfig("{").issues[0]).toContain("not valid JSON");
    expect(parseHookConfig("[]").issues[0]).toContain("JSON object");
    expect(parseHookConfig({ version: 2, hooks: [] }).issues[0]).toContain(
      "version must be 1",
    );
    expect(parseHookConfig({ version: 1 }).issues[0]).toContain("hooks");
    expect(parseHookConfig({ version: 1, hooks: {} }).issues[0]).toContain(
      "hooks",
    );
  });

  it("keeps valid hooks beside invalid and duplicate entries", () => {
    const { config, issues } = parseHookConfig({
      version: 1,
      hooks: [
        validHook,
        { id: "broken", event: "turn.after", command: "" },
        { id: "lint-after-turn", event: "session.end", command: "true" },
        { id: "second", event: "session.end", command: "true" },
      ],
    });
    expect(config.hooks.map((hook) => hook.id)).toEqual([
      "lint-after-turn",
      "second",
    ]);
    expect(issues).toEqual(
      expect.arrayContaining([
        expect.stringContaining("hooks[1].command"),
        expect.stringContaining("Duplicate hook id"),
      ]),
    );
  });

  it("serializes back to a versioned document", () => {
    const parsed = parseHookConfig({ version: 1, hooks: [validHook] });
    expect(JSON.parse(serializeHookConfig(parsed.config))).toEqual({
      version: 1,
      hooks: [validHook],
    });
  });
});

describe("parseHookSettings", () => {
  it("defaults to hooks enabled but workspace config untrusted", () => {
    expect(parseHookSettings(null)).toEqual({
      enabled: true,
      trustWorkspaceConfig: false,
      hooks: [],
    });
    expect(parseHookSettings("not json")).toEqual({
      enabled: true,
      trustWorkspaceConfig: false,
      hooks: [],
    });
  });

  it("keeps valid app hooks and ignores malformed ones", () => {
    const parsed = parseHookSettings(
      JSON.stringify({
        enabled: false,
        trustWorkspaceConfig: true,
        hooks: [validHook, { id: "bad", event: "nope", command: "x" }],
      }),
    );
    expect(parsed.enabled).toBe(false);
    expect(parsed.trustWorkspaceConfig).toBe(true);
    expect(parsed.hooks).toEqual([validHook]);
  });
});

describe("hookMatcherMatches", () => {
  it("matches everything when omitted or wildcard", () => {
    expect(hookMatcherMatches(undefined, ["Bash"])).toBe(true);
    expect(hookMatcherMatches("*", [])).toBe(true);
    expect(hookMatcherMatches("  ", ["Bash"])).toBe(true);
  });

  it("supports globs, alternatives, and case-insensitive matching", () => {
    expect(hookMatcherMatches("edit|write", ["Write"])).toBe(true);
    expect(hookMatcherMatches("edit|write", ["Read"])).toBe(false);
    expect(hookMatcherMatches("src/*.ts", ["/repo/src/app.ts"])).toBe(false);
    expect(hookMatcherMatches("src/*.ts", ["src/app.ts"])).toBe(true);
    expect(hookMatcherMatches("bash", ["BASH"])).toBe(true);
    expect(hookMatcherMatches("?ash", ["bash"])).toBe(true);
    expect(hookMatcherMatches("edit", [])).toBe(false);
  });
});

describe("selectMatchingHooks and effectiveHookDefinitions", () => {
  const workspaceHook: HookDefinition = {
    id: "workspace-lint",
    event: "tool.request",
    command: "echo workspace",
    matcher: "edit|write",
  };
  const appHook: HookDefinition = {
    id: "app-lint",
    event: "tool.request",
    command: "echo app",
    matcher: "write",
  };
  const disabledHook: HookDefinition = {
    id: "disabled",
    event: "tool.request",
    command: "echo off",
    enabled: false,
  };
  const settings: HookSettings = {
    enabled: true,
    trustWorkspaceConfig: true,
    hooks: [appHook, disabledHook],
  };

  it("selects enabled matching hooks in declaration order", () => {
    const selected = selectMatchingHooks(
      [workspaceHook, appHook, disabledHook],
      "tool.request",
      ["write", "src/a.ts"],
    );
    expect(selected.map((hook) => hook.id)).toEqual([
      "workspace-lint",
      "app-lint",
    ]);
    expect(
      selectMatchingHooks([workspaceHook, appHook], "tool.request", ["read"]),
    ).toEqual([]);
  });

  it("merges trusted workspace hooks before app hooks and lets workspace ids shadow", () => {
    const shadow: HookDefinition = {
      id: "app-lint",
      event: "tool.request",
      command: "echo workspace shadow",
    };
    expect(
      effectiveHookDefinitions([shadow, workspaceHook], settings).map(
        (hook) => [hook.id, hook.command],
      ),
    ).toEqual([
      ["app-lint", "echo workspace shadow"],
      ["workspace-lint", "echo workspace"],
    ]);
  });

  it("excludes workspace hooks when untrusted and everything when disabled", () => {
    expect(
      effectiveHookDefinitions([workspaceHook], {
        ...settings,
        trustWorkspaceConfig: false,
      }).map((hook) => hook.id),
    ).toEqual(["app-lint"]);
    expect(
      effectiveHookDefinitions([workspaceHook], {
        ...settings,
        enabled: false,
      }),
    ).toEqual([]);
  });

  it("clamps timeouts", () => {
    expect(clampHookTimeout(undefined)).toBe(HOOK_DEFAULT_TIMEOUT_MS);
    expect(clampHookTimeout(Number.NaN)).toBe(HOOK_DEFAULT_TIMEOUT_MS);
    expect(clampHookTimeout(1)).toBe(HOOK_MIN_TIMEOUT_MS);
    expect(clampHookTimeout(999_999)).toBe(HOOK_MAX_TIMEOUT_MS);
    expect(clampHookTimeout(1234.6)).toBe(1235);
  });
});
