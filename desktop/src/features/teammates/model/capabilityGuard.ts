import { invoke } from "@tauri-apps/api/core";
import {
  sandboxCapability,
  type AccessModeId,
} from "../../../integrations/harness/core/launchFlags";
import type { HarnessId, RuntimeMode } from "../../sessions/model/session";

export type TeammateCapabilities = {
  readonly canWriteFiles: boolean;
  readonly canRunShell: boolean;
  readonly canUseBrowser: boolean;
  readonly canGitPush: boolean;
  readonly enforcePathScope: boolean;
};

export const DEFAULT_TEAMMATE_CAPABILITIES: TeammateCapabilities = {
  canWriteFiles: true,
  canRunShell: true,
  canUseBrowser: true,
  canGitPush: false,
  enforcePathScope: false,
};

export type CapabilityCheckResult =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: string };

function globToRegex(pattern: string): RegExp {
  const clean = pattern.trim().replace(/^\/+/, "");
  const escaped = clean
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "(?:.*/)?")
    .replace(/\*\*/g, ".*")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]");
  return new RegExp(`^${escaped}$`, "i");
}

export function pathMatchesScopePatterns(
  filePath: string,
  patterns: readonly string[],
): boolean {
  if (patterns.length === 0) return true;
  const normalized = filePath.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
  return patterns.some((pattern) => {
    const clean = pattern.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
    if (!clean) return false;
    if (globToRegex(clean).test(normalized)) return true;
    if (!clean.includes("*") && (normalized === clean || normalized.startsWith(`${clean}/`))) {
      return true;
    }
    if (!clean.includes("/") && globToRegex(clean).test(normalized.split("/").pop() ?? "")) {
      return true;
    }
    return false;
  });
}

const ABSOLUTE_PATH = /^(?:[a-z]:)?\//i;

function normalizePath(path: string): string {
  const slashed = path
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/private(?=\/(?:tmp|var)\/)/, "");
  const root = ABSOLUTE_PATH.exec(slashed)?.[0] ?? "";
  const parts: string[] = [];
  for (const part of slashed.slice(root.length).split("/")) {
    if (!part || part === ".") continue;
    if (part === ".." && parts.length > 0 && parts[parts.length - 1] !== "..") {
      parts.pop();
    } else if (part !== ".." || !root) {
      parts.push(part);
    }
  }
  return root + parts.join("/");
}

function relativeToRoots(path: string, roots: readonly string[]): string {
  for (const root of roots) {
    if (path === root) return ".";
    if (path.startsWith(`${root}/`)) return path.slice(root.length + 1);
  }
  return path;
}

export function pathInTeammateScope(
  filePath: string,
  patterns: readonly string[],
  roots: readonly string[],
): boolean {
  const cleanRoots = roots.filter(Boolean).map(normalizePath);
  const path = relativeToRoots(normalizePath(filePath), cleanRoots);
  const scoped = patterns.map((p) => relativeToRoots(normalizePath(p), cleanRoots));
  if (path.startsWith("../") || path === "..") return false;
  if (ABSOLUTE_PATH.test(path)) {
    const absolute = scoped.filter((p) => ABSOLUTE_PATH.test(p));
    return absolute.length > 0 && pathMatchesScopePatterns(path, absolute);
  }
  if (scoped.includes(".")) return true;
  const relative = scoped.filter((p) => !ABSOLUTE_PATH.test(p));
  return relative.length > 0 && pathMatchesScopePatterns(path, relative);
}

const MODE_ORDER: readonly RuntimeMode[] = [
  "supervised",
  "auto-accept-edits",
  "auto",
  "full-access",
];

export function strictestGuardedMode(
  capabilities: TeammateCapabilities,
  scopePaths: readonly string[],
): RuntimeMode {
  if (
    !capabilities.canWriteFiles ||
    (capabilities.enforcePathScope && scopePaths.length > 0)
  ) {
    return "supervised";
  }
  if (!capabilities.canRunShell || !capabilities.canUseBrowser) {
    return "auto-accept-edits";
  }
  return "full-access";
}

export function guardedRuntimeMode(
  mode: RuntimeMode,
  ceiling: RuntimeMode,
): RuntimeMode {
  return MODE_ORDER.indexOf(mode) <= MODE_ORDER.indexOf(ceiling) ? mode : ceiling;
}

export function harnessCanEnforceGuardrails(
  harness: HarnessId,
  ceiling: RuntimeMode,
): boolean {
  if (ceiling === "full-access") return true;
  const { mode } = sandboxCapability(harness, ceiling as AccessModeId);
  return mode === "flag" || mode === "rpc" || mode === "client";
}

export function describeTeammateGuardrails(
  capabilities: TeammateCapabilities,
  scopePaths: readonly string[],
): string[] {
  const lines: string[] = [];
  if (!capabilities.canWriteFiles) {
    lines.push("- File edits are DISABLED (read-only mode). Do not modify files.");
  }
  if (!capabilities.canRunShell) lines.push("- Shell command execution is DISABLED.");
  if (!capabilities.canUseBrowser) lines.push("- Browser automation is DISABLED.");
  if (!capabilities.canGitPush) {
    lines.push(
      "- git push is DISABLED and refused by VibeGrid. Commit locally; publishing goes through the ship-pr consent card.",
    );
  }
  if (capabilities.enforcePathScope && scopePaths.length > 0) {
    lines.push(
      `- Hard path scope ENFORCED: only modify files matching ${scopePaths.join(", ")}.`,
    );
  }
  return lines;
}

export function evaluateTeammateCapability(input: {
  readonly capabilities: TeammateCapabilities;
  readonly action: "write-file" | "shell" | "browser" | "git-push";
  readonly targetPath?: string;
  readonly scopePaths?: readonly string[];
  readonly roots?: readonly string[];
}): CapabilityCheckResult {
  const { capabilities, action } = input;
  if (action === "shell" && !capabilities.canRunShell) {
    return {
      allowed: false,
      reason: "Shell execution is disabled for this teammate's capability profile.",
    };
  }
  if (action === "browser" && !capabilities.canUseBrowser) {
    return {
      allowed: false,
      reason: "Browser automation is disabled for this teammate's capability profile.",
    };
  }
  if (action === "git-push" && !capabilities.canGitPush) {
    return {
      allowed: false,
      reason: "git push is disabled for this teammate's capability profile. Use the Ship PR card, or allow git push in Edit.",
    };
  }
  if (action === "write-file") {
    if (!capabilities.canWriteFiles) {
      return {
        allowed: false,
        reason: "File edits are disabled (read-only capability profile).",
      };
    }
    if (
      capabilities.enforcePathScope &&
      input.targetPath &&
      input.scopePaths &&
      input.scopePaths.length > 0 &&
      !pathInTeammateScope(input.targetPath, input.scopePaths, input.roots ?? [])
    ) {
      return {
        allowed: false,
        reason: `Path "${input.targetPath}" is outside this teammate's enforced folder scope (${input.scopePaths.join(", ")}).`,
      };
    }
  }
  return { allowed: true };
}

export async function loadTeammateCapabilities(
  teammateId: string,
): Promise<TeammateCapabilities> {
  try {
    const raw = await invoke<Partial<TeammateCapabilities> | null>(
      "teammates_get_capabilities",
      { teammateId },
    );
    if (raw && typeof raw.canWriteFiles === "boolean") {
      return {
        canWriteFiles: raw.canWriteFiles,
        canRunShell: typeof raw.canRunShell === "boolean" ? raw.canRunShell : true,
        canUseBrowser: typeof raw.canUseBrowser === "boolean" ? raw.canUseBrowser : true,
        canGitPush: typeof raw.canGitPush === "boolean" ? raw.canGitPush : false,
        enforcePathScope:
          typeof raw.enforcePathScope === "boolean" ? raw.enforcePathScope : false,
      };
    }
    return { ...DEFAULT_TEAMMATE_CAPABILITIES };
  } catch {
    return { ...DEFAULT_TEAMMATE_CAPABILITIES };
  }
}

export async function saveTeammateCapabilities(
  teammateId: string,
  capabilities: TeammateCapabilities,
): Promise<TeammateCapabilities> {
  return invoke<TeammateCapabilities>("teammates_set_capabilities", {
    teammateId,
    capabilities,
  });
}
