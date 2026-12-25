import { invoke } from "@tauri-apps/api/core";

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
    // Also match directory prefix like "docs" -> "docs/readme.md"
    if (!clean.includes("*") && (normalized === clean || normalized.startsWith(`${clean}/`))) {
      return true;
    }
    // Also allow basename glob like "*.md" on nested paths
    if (!clean.includes("/") && globToRegex(clean).test(normalized.split("/").pop() ?? "")) {
      return true;
    }
    return false;
  });
}

export function evaluateTeammateCapability(input: {
  readonly capabilities: TeammateCapabilities;
  readonly action: "write-file" | "shell" | "browser" | "git-push";
  readonly targetPath?: string;
  readonly scopePaths?: readonly string[];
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
      reason: "Autonomous git push is disabled for this teammate's capability profile.",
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
      !pathMatchesScopePatterns(input.targetPath, input.scopePaths)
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
