import type { Block, HarnessId } from "../../../features/sessions/model/session";

/**
 * Account-level login commands that can run without an interactive provider
 * picker. OpenCode, Pi, and omp authenticate individual upstream providers,
 * so a single generic browser button would be misleading for them.
 */
const LOGIN_ARGS: Partial<Record<HarnessId, readonly string[]>> = {
  claude: ["auth", "login"],
  codex: ["login"],
  cursor: ["login"],
  grok: ["login", "--oauth"],
  // VibeGrid uses fx through Vercel AI Gateway. Choosing it explicitly avoids
  // leaving `fx login` waiting on a TTY-only provider picker.
  fx: ["login", "vercel"],
  devin: ["auth", "login"],
};

export function supportsHarnessLogin(harness: HarnessId): boolean {
  return LOGIN_ARGS[harness] != null;
}

/** Exposed for login execution, settings copy, and regression tests. */
export function harnessLoginArgs(harness: HarnessId): readonly string[] | null {
  return LOGIN_ARGS[harness] ?? null;
}

/** True when a provider error is asking the user to authenticate again. */
export function isHarnessAuthError(message: string): boolean {
  return [
    /\bauthentication required\b/i,
    /\bnot (?:authenticated|signed in|logged in)\b/i,
    /\b(?:sign-in|login|session) (?:has )?expired\b/i,
    /\bplease (?:sign|log) in\b/i,
    /\brun [`'"]?\S+ (?:auth )?login\b/i,
  ].some((pattern) => pattern.test(message));
}

/** Whether the active turn ended on a provider authentication failure. */
export function latestTurnNeedsHarnessLogin(
  blocks: readonly Pick<Block, "role" | "text" | "notice">[],
): boolean {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (!block || block.role === "user") return false;
    if (
      block.role === "system" &&
      block.notice === "error" &&
      isHarnessAuthError(block.text)
    ) {
      return true;
    }
  }
  return false;
}

/** Servers VibeGrid starts and authenticates itself; their failures stay visible. */
const MANAGED_CODEX_MCP_SERVERS = new Set(["vibegrid_visual"]);

const USER_MCP_OAUTH_NOTICE =
  /^The (.+) MCP server requires OAuth reauthentication\. Run `codex mcp login (.+)`\.$/;

/**
 * Codex repeats this startup notice on every turn for a user-configured MCP
 * server whose OAuth token expired. The server is still listed and can be
 * reauthenticated with the command it names, so transcripts only keep the
 * notice for servers VibeGrid does not manage.
 */
export function isCodexUserMcpOAuthNotice(text: string): boolean {
  const match = USER_MCP_OAUTH_NOTICE.exec(text.trim());
  if (!match || match[1] !== match[2]) return false;
  return !MANAGED_CODEX_MCP_SERVERS.has(match[1]);
}
