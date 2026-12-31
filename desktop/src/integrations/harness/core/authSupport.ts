import type { Block, HarnessId } from "../../../features/sessions/model/session";
import { CANVAS_INCLUDED } from "../../../features/canvas/model/canvasFeature";

const LOGIN_ARGS: Partial<Record<HarnessId, readonly string[]>> = {
  claude: ["auth", "login"],
  codex: ["login"],
  cursor: ["login"],
  grok: ["login", "--oauth"],
  // EXTERNAL(fx CLI): Running bare `fx login` blocks on a TTY-only provider picker; passing
  // `vercel` explicitly avoids hanging non-interactive login flows.
  fx: ["login", "vercel"],
  devin: ["auth", "login"],
  minimax: ["login"],
  alysis: ["login"],
};

export function supportsHarnessLogin(harness: HarnessId): boolean {
  return LOGIN_ARGS[harness] != null;
}

export function harnessLoginArgs(harness: HarnessId): readonly string[] | null {
  return LOGIN_ARGS[harness] ?? null;
}

// EXTERNAL(Kimi CLI): Kimi CLI has no CLI sign-in subcommand and only supports `/login` inside
// its interactive TUI, requiring an empty argument list in TERMINAL_LOGIN_ARGS.
// EXTERNAL(WorkBuddy Code): `codebuddy` also signs in only through `/login` inside its TUI.
// EXTERNAL(Step Code): `step login` exits with an error unless it runs in a terminal, so it is
// offered only as a terminal sign-in and never as a background one.
const TERMINAL_LOGIN_ARGS: Partial<Record<HarnessId, readonly string[]>> = {
  claude: ["auth", "login"],
  codex: ["login"],
  grok: ["login", "--oauth"],
  opencode: ["auth", "login"],
  minimax: ["login"],
  kimi: [],
  alysis: ["login"],
  stepcode: ["login"],
  codebuddy: [],
};

export function harnessTerminalLoginArgs(
  harness: HarnessId,
): readonly string[] | null {
  return (
    TERMINAL_LOGIN_ARGS[harness] ?? LOGIN_ARGS[harness] ?? null
  );
}

export function harnessTerminalLoginUsesTui(harness: HarnessId): boolean {
  const args = harnessTerminalLoginArgs(harness);
  return args != null && args.length === 0;
}

export function isHarnessAuthError(message: string): boolean {
  return [
    /\bauthentication required\b/i,
    /\bnot (?:authenticated|signed in|logged in)\b/i,
    /\b(?:sign-in|login|session) (?:has )?expired\b/i,
    /\bplease (?:sign|log) in\b/i,
    /\brun [`'"]?\S+ (?:auth )?login\b/i,
  ].some((pattern) => pattern.test(message));
}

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

const MANAGED_CODEX_MCP_SERVERS = new Set([
  "vibegrid_visual",
  ...(CANVAS_INCLUDED ? ["vibegrid_canvas"] : []),
]);

const USER_MCP_OAUTH_NOTICE =
  /^The (.+) MCP server requires OAuth reauthentication\. Run `codex mcp login (.+)`\.$/;

export function isCodexUserMcpOAuthNotice(text: string): boolean {
  const match = USER_MCP_OAUTH_NOTICE.exec(text.trim());
  if (!match || match[1] !== match[2]) return false;
  return !MANAGED_CODEX_MCP_SERVERS.has(match[1]);
}
