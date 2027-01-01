import { invoke, isTauri } from "@tauri-apps/api/core";

export type McpEnforcementMode = "native" | "isolated-config" | "blocked";

export type McpEnforcementInfo = {
  readonly provider: string;
  readonly mode: McpEnforcementMode;
  readonly mechanism: string;
};

export const FALLBACK_MCP_ENFORCEMENT_INFO: readonly McpEnforcementInfo[] = [
  {
    provider: "claude",
    mode: "native",
    mechanism: "--disallowedTools mcp__<server>__*",
  },
  {
    provider: "codex",
    mode: "native",
    mechanism: '-c mcp_servers={"<server>"={enabled=false}}',
  },
  {
    provider: "opencode",
    mode: "native",
    mechanism: "OPENCODE_CONFIG_CONTENT JSON override (mcp.<server>.enabled=false)",
  },
  {
    provider: "devin",
    mode: "isolated-config",
    mechanism: "--config <isolated-config.json> (filtered mcpServers + permissions.deny)",
  },
  {
    provider: "cursor",
    mode: "isolated-config",
    mechanism: "CURSOR_CONFIG_DIR isolated copy with filtered mcp.json",
  },
  {
    provider: "grok",
    mode: "isolated-config",
    mechanism: "GROK_HOME isolated copy with filtered config.toml",
  },
  {
    provider: "kimi",
    mode: "isolated-config",
    mechanism: "KIMI_CODE_HOME isolated copy with filtered mcp.json",
  },
  {
    provider: "minimax",
    mode: "isolated-config",
    mechanism: "MINIMAX_DATA_DIR/MAVIS_DATA_DIR isolated copy with filtered mcp.json",
  },
  {
    provider: "fx",
    mode: "isolated-config",
    mechanism: "FX_HOME isolated copy with filtered mcp.json",
  },
  {
    provider: "pi",
    mode: "isolated-config",
    mechanism: "PI_CODING_AGENT_DIR isolated copy with filtered mcp.json",
  },
  {
    provider: "omp",
    mode: "blocked",
    mechanism: "Fail-closed: omp auto-imports MCP configs outside PI_CODING_AGENT_DIR",
  },
  {
    provider: "hermes",
    mode: "blocked",
    mechanism: "Fail-closed: hermes acp has no MCP deny flag and uses YAML runtime config",
  },
  {
    provider: "antigravity",
    mode: "blocked",
    mechanism: "Fail-closed: agy acp lacks per-session MCP server deny flags",
  },
  {
    provider: "commandcode",
    mode: "blocked",
    mechanism: "Fail-closed: commandcode acp has no MCP config override flags",
  },
  {
    provider: "alysis",
    mode: "blocked",
    mechanism: "Fail-closed: alysis acp has no MCP config override flags",
  },
  {
    provider: "stepcode",
    mode: "blocked",
    mechanism: "Fail-closed: step --mode acp has no MCP config override flags",
  },
  {
    provider: "codebuddy",
    mode: "blocked",
    mechanism: "Fail-closed: codebuddy --acp has no verified per-server MCP deny flags",
  },
];

function isValidMode(mode: unknown): mode is McpEnforcementMode {
  return mode === "native" || mode === "isolated-config" || mode === "blocked";
}

export async function loadMcpEnforcementInfo(): Promise<readonly McpEnforcementInfo[]> {
  if (!isTauri()) {
    return FALLBACK_MCP_ENFORCEMENT_INFO;
  }
  try {
    const rows = await invoke<McpEnforcementInfo[]>("teammates_mcp_enforcement_info");
    if (Array.isArray(rows) && rows.length > 0) {
      const valid = rows.filter(
        (row) =>
          row &&
          typeof row.provider === "string" &&
          isValidMode(row.mode) &&
          typeof row.mechanism === "string",
      );
      if (valid.length > 0) return valid;
    }
  } catch {
  }
  return FALLBACK_MCP_ENFORCEMENT_INFO;
}

export function getMcpEnforcementForHarness(
  list: readonly McpEnforcementInfo[],
  harness: string,
): McpEnforcementInfo {
  const normalized = harness.trim().toLowerCase();
  const match = list.find((item) => item.provider.toLowerCase() === normalized);
  if (match) return match;
  return {
    provider: normalized || "unknown",
    mode: "blocked",
    mechanism: "Fail-closed: unrecognized harness provider",
  };
}

export function isHarnessMcpEnforceable(mode: McpEnforcementMode): boolean {
  return mode === "native" || mode === "isolated-config";
}

export function formatEnforceableHarnesses(list: readonly McpEnforcementInfo[]): string {
  return list
    .filter((item) => isHarnessMcpEnforceable(item.mode))
    .map((item) => item.provider)
    .join(", ");
}

export function enforcementBadgeClassName(mode: McpEnforcementMode): string {
  if (mode === "native") {
    return "inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30";
  }
  if (mode === "isolated-config") {
    return "inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium bg-sky-500/15 text-sky-300 border border-sky-500/30";
  }
  return "inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium bg-amber-500/15 text-amber-300 border border-amber-500/35";
}
