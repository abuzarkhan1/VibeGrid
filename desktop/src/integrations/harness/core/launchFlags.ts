import type {
  HarnessId,
  RuntimeMode,
} from "../../../features/sessions/model/session";

export type LaunchFlagMode = "flag" | "always" | "config" | "unverified";

export type HarnessLaunchFlags = {
  mode: LaunchFlagMode;
  flag?: string;
  hint?: string;
  source: string;
  verified: string;
};

export const LAUNCH_FLAGS: Record<HarnessId, HarnessLaunchFlags> = {
  claude: {
    mode: "flag",
    flag: "--dangerously-skip-permissions",
    source: "https://code.claude.com/docs",
    verified: "2026-12-14",
  },
  codex: {
    mode: "flag",
    flag: "--dangerously-bypass-approvals-and-sandbox",
    source: "https://learn.chatgpt.com/docs/agent-approvals-security",
    verified: "2026-12-14",
  },
  cursor: {
    mode: "flag",
    flag: "--force",
    source: "https://cursor.com/docs/cli/using",
    verified: "2026-12-14",
  },
  grok: {
    mode: "flag",
    flag: "--always-approve",
    source: "https://docs.grok.com/build/modes-and-commands",
    verified: "2026-12-14",
  },
  opencode: {
    mode: "config",
    hint: "OpenCode has no autonomy flag yet — allow tools in its config file.",
    source: "https://opencode.ai/docs/permissions/",
    verified: "2026-12-14",
  },
  pi: {
    mode: "always",
    hint: "Pi runs autonomously by default — there is nothing to enable.",
    source:
      "https://github.com/earendil-works/pi#permissions--containerization",
    verified: "2026-12-14",
  },
  omp: {
    mode: "unverified",
    hint: "No documented autonomy flag — omp launches without one.",
    source: "https://github.com/can1357/oh-my-pi",
    verified: "2026-12-14",
  },
  fx: {
    mode: "config",
    hint: "fx auto-approves routine actions; save allow rules with /permissions.",
    source:
      "https://www.developersdigest.tech/blog/fx-sh-setup-guide-workflows",
    verified: "2026-12-14",
  },
  hermes: {
    mode: "unverified",
    hint: "No documented autonomy flag — Hermes launches without one.",
    source: "https://hermes-agent.nousresearch.com",
    verified: "2026-12-14",
  },
  antigravity: {
    mode: "flag",
    flag: "--dangerously-skip-permissions",
    source: "https://github.com/google-antigravity/antigravity-cli",
    verified: "2026-12-14",
  },
  kimi: {
    mode: "unverified",
    hint: "Kimi launches with its configured permission mode.",
    source: "https://moonshotai.github.io/kimi-code/en/",
    verified: "2026-12-14",
  },
  commandcode: {
    mode: "unverified",
    hint: "Command Code launches with its configured permission mode.",
    source: "https://commandcode.ai/docs",
    verified: "2026-12-14",
  },
  minimax: {
    mode: "unverified",
    hint: "MiniMax Code launches with its configured permission mode.",
    source: "https://platform.minimax.io/docs",
    verified: "2026-12-14",
  },
  alysis: {
    mode: "unverified",
    hint: "Alysis Code launches with its configured permission mode.",
    source: "https://github.com/AlysisAi/AlysisCode/blob/main/docs/acp.md",
    verified: "2026-12-20",
  },
  // EXTERNAL(Step Code): `--approval-mode auto` runs routine tools unprompted but still asks
  // before dangerous commands; Full Access has no launch flag and needs an in-app opt-in.
  stepcode: {
    mode: "flag",
    flag: "--approval-mode auto",
    source: "https://platform.stepfun.ai/docs/en/step-code/reference/cli",
    verified: "2026-12-31",
  },
  // EXTERNAL(WorkBuddy Code): `--dangerously-skip-permissions` still asks before commands the CLI
  // rates high or critical risk.
  codebuddy: {
    mode: "flag",
    flag: "--dangerously-skip-permissions",
    source: "https://www.codebuddy.ai/docs/cli/cli-reference",
    verified: "2026-12-31",
  },
  devin: {
    // EXTERNAL(Devin CLI): Devin CLI's `--permission-mode` flag expects `dangerous`, unlike
    // Claude CLI's permission mode spellings.
    mode: "flag",
    flag: "--permission-mode dangerous",
    source: "https://docs.devin.ai/cli/reference/commands",
    verified: "2026-12-14",
  },
};

export function supportsAutonomousFlag(id: HarnessId): boolean {
  return LAUNCH_FLAGS[id].mode === "flag";
}

export function harnessAutonomyHint(id: HarnessId): string | undefined {
  return LAUNCH_FLAGS[id].hint;
}

export function autonomyArgs(id: HarnessId, autonomous: boolean): string {
  const flags = LAUNCH_FLAGS[id];
  if (!autonomous || flags.mode !== "flag") return "";
  return flags.flag ?? "";
}

export function effectiveAutonomy(id: HarnessId, autonomous: boolean): boolean {
  const mode = LAUNCH_FLAGS[id].mode;
  if (mode === "always") return true;
  if (mode === "flag") return autonomous;
  return false;
}

export type AccessModeId = RuntimeMode | "read-only";

export const ACCESS_MODE_IDS: readonly AccessModeId[] = [
  "read-only",
  "supervised",
  "auto-accept-edits",
  "auto",
  "full-access",
];

export type SandboxCapabilityMode =
  | "flag"
  | "rpc"
  | "client"
  | "config"
  | "always"
  | "unverified";

export type SandboxCapability = {
  mode: SandboxCapabilityMode;
  flag?: string;
  hint?: string;
  source: string;
  verified: string;
};

export type HarnessSandboxCapabilities = Record<
  AccessModeId,
  SandboxCapability
>;

const VERIFIED = "2026-12-14";

function cap(
  mode: SandboxCapabilityMode,
  source: string,
  flag?: string,
  hint?: string,
  verified = VERIFIED,
): SandboxCapability {
  return {
    mode,
    source,
    verified,
    ...(flag ? { flag } : {}),
    ...(hint ? { hint } : {}),
  };
}

export const SANDBOX_CAPABILITIES: Record<
  HarnessId,
  HarnessSandboxCapabilities
> = {
  claude: {
    "read-only": cap(
      "flag",
      "https://code.claude.com/docs",
      "--permission-mode plan",
    ),
    supervised: cap(
      "flag",
      "https://code.claude.com/docs",
      "--permission-mode default",
    ),
    "auto-accept-edits": cap(
      "flag",
      "https://code.claude.com/docs",
      "--permission-mode acceptEdits",
    ),
    auto: cap("flag", "https://code.claude.com/docs", "--permission-mode auto"),
    "full-access": cap(
      "flag",
      "https://code.claude.com/docs",
      "--permission-mode bypassPermissions --allow-dangerously-skip-permissions",
    ),
  },
  codex: {
    "read-only": cap(
      "rpc",
      "https://learn.chatgpt.com/docs/agent-approvals-security",
      'approvalPolicy="never" approvalsReviewer="user" sandboxPolicy={"type":"readOnly"}',
    ),
    supervised: cap(
      "rpc",
      "https://learn.chatgpt.com/docs/agent-approvals-security",
      'approvalPolicy="untrusted" approvalsReviewer="user" sandboxPolicy={"type":"readOnly"}',
    ),
    "auto-accept-edits": cap(
      "rpc",
      "https://learn.chatgpt.com/docs/agent-approvals-security",
      'approvalPolicy="on-request" approvalsReviewer="user" sandboxPolicy={"type":"workspaceWrite"}',
    ),
    auto: cap(
      "rpc",
      "https://learn.chatgpt.com/docs/agent-approvals-security",
      'approvalPolicy="on-request" approvalsReviewer="auto_review" sandboxPolicy={"type":"workspaceWrite"}',
    ),
    "full-access": cap(
      "rpc",
      "https://learn.chatgpt.com/docs/agent-approvals-security",
      'approvalPolicy="on-request" approvalsReviewer="user" sandboxPolicy={"type":"dangerFullAccess"}',
    ),
  },
  cursor: {
    "read-only": cap(
      "client",
      "https://cursor.com/docs/cli/using",
      undefined,
      "Cursor's ACP server exposes no plan mode; VibeGrid denies non-read permission requests while planning.",
    ),
    supervised: cap(
      "client",
      "https://cursor.com/docs/cli/using",
      undefined,
      "Cursor's ACP server has no permission-mode flag; VibeGrid prompts for every permission request.",
    ),
    "auto-accept-edits": cap(
      "client",
      "https://cursor.com/docs/cli/using",
      undefined,
      "VibeGrid auto-allows edit/read/search/fetch requests and still prompts for execute/other.",
    ),
    auto: cap(
      "client",
      "https://cursor.com/docs/cli/using",
      undefined,
      "Cursor has no AI reviewer; commands and edits still ask for approval.",
    ),
    "full-access": cap(
      "client",
      "https://cursor.com/docs/cli/using",
      undefined,
      "VibeGrid auto-allows every permission request; the terminal fleet launcher uses --force.",
    ),
  },
  grok: {
    "read-only": cap(
      "flag",
      "https://docs.grok.com/build/features/permissions",
      "--permission-mode plan",
    ),
    supervised: cap(
      "client",
      "https://docs.grok.com/build/features/permissions",
      undefined,
      "Grok has no ask-only launch mode here; VibeGrid prompts for every permission request.",
    ),
    "auto-accept-edits": cap(
      "client",
      "https://docs.grok.com/build/features/permissions",
      undefined,
      "VibeGrid auto-allows edits and still prompts for execute/other/fetch.",
    ),
    auto: cap(
      "rpc",
      "https://docs.grok.com/build/features/permissions",
      "session/new _meta.autoMode=true",
      "Resumed sessions and mid-session switches to Auto have no reviewer; VibeGrid prompts for every permission request.",
    ),
    "full-access": cap(
      "flag",
      "https://docs.grok.com/build/features/permissions",
      "--always-approve (session/new _meta.yoloMode=true)",
    ),
  },
  opencode: {
    "read-only": cap(
      "rpc",
      "https://opencode.ai/docs/permissions/",
      "session.permission=ask-all; agent=plan",
    ),
    supervised: cap(
      "rpc",
      "https://opencode.ai/docs/permissions/",
      "session.permission=ask-all",
    ),
    "auto-accept-edits": cap(
      "rpc",
      "https://opencode.ai/docs/permissions/",
      "session.permission=edit:allow, *:ask",
    ),
    auto: cap(
      "rpc",
      "https://opencode.ai/docs/permissions/",
      "session.permission=edit:allow, read:allow, *:ask",
    ),
    "full-access": cap(
      "rpc",
      "https://opencode.ai/docs/permissions/",
      "session.permission=*:allow",
    ),
  },
  pi: {
    "read-only": cap(
      "flag",
      "https://github.com/earendil-works/pi#permissions--containerization",
      "--tools read,grep,find,ls",
    ),
    supervised: cap(
      "always",
      "https://github.com/earendil-works/pi#permissions--containerization",
      undefined,
      "Pi has no permission system or permission-mode flag; it runs with the launching user's permissions. Use Plan (read-only tools) or containerize it.",
    ),
    "auto-accept-edits": cap(
      "always",
      "https://github.com/earendil-works/pi#permissions--containerization",
      undefined,
      "Pi has no permission-mode flag; it runs with the launching user's permissions.",
    ),
    auto: cap(
      "always",
      "https://github.com/earendil-works/pi#permissions--containerization",
      undefined,
      "Pi has no permission-mode flag; it runs with the launching user's permissions.",
    ),
    "full-access": cap(
      "always",
      "https://github.com/earendil-works/pi#permissions--containerization",
      undefined,
      "Pi has no permission-mode flag; it always runs with the launching user's permissions.",
    ),
  },
  omp: {
    "read-only": cap(
      "flag",
      "https://github.com/can1357/oh-my-pi",
      "--tools read,grep,glob,lsp",
    ),
    supervised: cap(
      "unverified",
      "https://github.com/can1357/oh-my-pi",
      undefined,
      "No documented permission-mode flag; omp runs with its configured tools and user permissions.",
    ),
    "auto-accept-edits": cap(
      "unverified",
      "https://github.com/can1357/oh-my-pi",
      undefined,
      "No documented permission-mode flag; omp runs with its configured tools and user permissions.",
    ),
    auto: cap(
      "unverified",
      "https://github.com/can1357/oh-my-pi",
      undefined,
      "No documented permission-mode flag; omp runs with its configured tools and user permissions.",
    ),
    "full-access": cap(
      "unverified",
      "https://github.com/can1357/oh-my-pi",
      undefined,
      "No documented permission-mode flag; omp launches without a guessed autonomy flag.",
    ),
  },
  fx: {
    "read-only": cap(
      "rpc",
      "https://www.developersdigest.tech/blog/fx-sh-setup-guide-workflows",
      "session/set_mode modeId=ask",
    ),
    supervised: cap(
      "config",
      "https://www.developersdigest.tech/blog/fx-sh-setup-guide-workflows",
      undefined,
      "fx runs in its code (auto) mode; manage permissions with its own allow rules.",
    ),
    "auto-accept-edits": cap(
      "config",
      "https://www.developersdigest.tech/blog/fx-sh-setup-guide-workflows",
      undefined,
      "fx runs in its code (auto) mode; manage permissions with its own allow rules.",
    ),
    auto: cap(
      "config",
      "https://www.developersdigest.tech/blog/fx-sh-setup-guide-workflows",
      undefined,
      "fx auto-approves routine actions; save allow rules with /permissions.",
    ),
    "full-access": cap(
      "config",
      "https://www.developersdigest.tech/blog/fx-sh-setup-guide-workflows",
      undefined,
      "fx auto-approves routine actions; save allow rules with /permissions.",
    ),
  },
  hermes: {
    "read-only": cap(
      "rpc",
      "https://hermes-agent.nousresearch.com",
      "session/set_mode modeId=default (+ client read-only gating)",
    ),
    supervised: cap(
      "rpc",
      "https://hermes-agent.nousresearch.com",
      "session/set_mode modeId=default",
    ),
    "auto-accept-edits": cap(
      "rpc",
      "https://hermes-agent.nousresearch.com",
      "session/set_mode modeId=accept_edits",
    ),
    auto: cap(
      "rpc",
      "https://hermes-agent.nousresearch.com",
      "session/set_mode modeId=default",
      "Hermes has no AI reviewer; commands and edits still ask for approval.",
    ),
    "full-access": cap(
      "rpc",
      "https://hermes-agent.nousresearch.com",
      "session/set_mode modeId=dont_ask",
    ),
  },
  antigravity: {
    "read-only": cap(
      "rpc",
      "https://github.com/google-antigravity/antigravity-cli",
      "session/set_mode modeId=plan",
    ),
    supervised: cap(
      "rpc",
      "https://github.com/google-antigravity/antigravity-cli",
      "session/set_mode modeId=default",
    ),
    "auto-accept-edits": cap(
      "rpc",
      "https://github.com/google-antigravity/antigravity-cli",
      "session/set_mode modeId=accept-edits",
    ),
    auto: cap(
      "client",
      "https://github.com/google-antigravity/antigravity-cli",
      undefined,
      "Antigravity advertises no server auto mode; VibeGrid prompts for each permission request.",
    ),
    "full-access": cap(
      "rpc",
      "https://github.com/google-antigravity/antigravity-cli",
      "session/set_mode modeId=yolo (when advertised)",
      "Falls back to client-side auto-allow when the server does not advertise yolo.",
    ),
  },
  devin: {
    "read-only": cap(
      "rpc",
      "https://docs.devin.ai/cli/reference/commands",
      "session/set_mode modeId=plan",
    ),
    supervised: cap(
      "rpc",
      "https://docs.devin.ai/cli/reference/commands",
      "session/set_mode modeId=accept-edits; permissions.ask=Write(**)",
    ),
    "auto-accept-edits": cap(
      "rpc",
      "https://docs.devin.ai/cli/reference/commands",
      "session/set_mode modeId=accept-edits",
    ),
    auto: cap(
      "rpc",
      "https://docs.devin.ai/cli/reference/commands",
      "session/set_mode modeId=smart",
    ),
    "full-access": cap(
      "rpc",
      "https://docs.devin.ai/cli/reference/commands",
      "session/set_mode modeId=bypass",
    ),
  },
  kimi: {
    "read-only": cap(
      "rpc",
      "https://moonshotai.github.io/kimi-code/en/",
      "session/set_mode modeId=plan (must be advertised)",
    ),
    supervised: cap(
      "rpc",
      "https://moonshotai.github.io/kimi-code/en/",
      "session/set_mode modeId=default",
    ),
    "auto-accept-edits": cap(
      "rpc",
      "https://moonshotai.github.io/kimi-code/en/",
      "session/set_mode modeId=default",
      "VibeGrid auto-allows edit requests; commands still ask for approval.",
    ),
    auto: cap(
      "rpc",
      "https://moonshotai.github.io/kimi-code/en/",
      "session/set_mode modeId=default",
      "Kimi has no verified auto mode; commands and edits still ask for approval.",
    ),
    "full-access": cap(
      "rpc",
      "https://moonshotai.github.io/kimi-code/en/",
      "session/set_mode modeId=default",
      "VibeGrid auto-allows every permission request; Kimi keeps its safe default mode.",
    ),
  },
  commandcode: {
    "read-only": cap(
      "rpc",
      "https://commandcode.ai/docs",
      "session/set_mode modeId=plan (must be advertised)",
    ),
    supervised: cap(
      "rpc",
      "https://commandcode.ai/docs",
      "session/set_mode modeId=default",
    ),
    "auto-accept-edits": cap(
      "rpc",
      "https://commandcode.ai/docs",
      "session/set_mode modeId=default",
      "VibeGrid auto-allows edit requests; commands still ask for approval.",
    ),
    auto: cap(
      "rpc",
      "https://commandcode.ai/docs",
      "session/set_mode modeId=default",
      "Command Code has no verified auto mode; commands and edits still ask for approval.",
    ),
    "full-access": cap(
      "rpc",
      "https://commandcode.ai/docs",
      "session/set_mode modeId=default",
      "VibeGrid auto-allows every permission request; Command Code keeps its safe default mode.",
    ),
  },
  stepcode: {
    "read-only": cap(
      "flag",
      "https://github.com/stepfun-ai/Step-Code/blob/main/docs/acp.md",
      "--approval-mode confirm --exclude-tools write_file,edit_file,apply_patch,run_command",
      "VibeGrid also denies every permission request while planning.",
      "2026-12-31",
    ),
    supervised: cap(
      "flag",
      "https://github.com/stepfun-ai/Step-Code/blob/main/docs/acp.md",
      "--approval-mode confirm",
      undefined,
      "2026-12-31",
    ),
    "auto-accept-edits": cap(
      "flag",
      "https://github.com/stepfun-ai/Step-Code/blob/main/docs/acp.md",
      "--approval-mode confirm",
      "VibeGrid auto-allows edit requests; commands still ask for approval.",
      "2026-12-31",
    ),
    auto: cap(
      "flag",
      "https://github.com/stepfun-ai/Step-Code/blob/main/docs/acp.md",
      "--approval-mode auto",
      "Step Code approves routine work itself and asks before dangerous commands.",
      "2026-12-31",
    ),
    "full-access": cap(
      "flag",
      "https://github.com/stepfun-ai/Step-Code/blob/main/docs/acp.md",
      "--approval-mode auto",
      "VibeGrid auto-allows the requests Step Code still raises.",
      "2026-12-31",
    ),
  },
  codebuddy: {
    "read-only": cap(
      "rpc",
      "https://www.codebuddy.ai/docs/cli/acp",
      "session/set_mode modeId=default with --disallowedTools Write Edit Bash",
      "The tools that change files or run commands are removed while planning.",
      "2026-12-31",
    ),
    supervised: cap(
      "rpc",
      "https://www.codebuddy.ai/docs/cli/acp",
      "session/set_mode modeId=default",
      undefined,
      "2026-12-31",
    ),
    "auto-accept-edits": cap(
      "rpc",
      "https://www.codebuddy.ai/docs/cli/acp",
      "session/set_mode modeId=default",
      "VibeGrid auto-allows edit requests; commands still ask for approval.",
      "2026-12-31",
    ),
    auto: cap(
      "rpc",
      "https://www.codebuddy.ai/docs/cli/acp",
      "session/set_mode modeId=default",
      "VibeGrid does not use WorkBuddy Code's own Auto reviewer; commands and edits still ask for approval.",
      "2026-12-31",
    ),
    "full-access": cap(
      "rpc",
      "https://www.codebuddy.ai/docs/cli/acp",
      "session/set_mode modeId=default",
      "VibeGrid auto-allows every permission request; WorkBuddy Code keeps its safe default mode.",
      "2026-12-31",
    ),
  },
  alysis: {
    "read-only": cap(
      "rpc",
      "https://github.com/AlysisAi/AlysisCode/blob/main/docs/acp.md",
      "session/set_mode modeId=read_only (must be advertised)",
      undefined,
      "2026-12-20",
    ),
    supervised: cap(
      "rpc",
      "https://github.com/AlysisAi/AlysisCode/blob/main/docs/acp.md",
      "session/set_mode modeId=default",
      undefined,
      "2026-12-20",
    ),
    "auto-accept-edits": cap(
      "rpc",
      "https://github.com/AlysisAi/AlysisCode/blob/main/docs/acp.md",
      "session/set_mode modeId=default",
      "VibeGrid auto-allows edit requests; commands still ask for approval.",
      "2026-12-20",
    ),
    auto: cap(
      "rpc",
      "https://github.com/AlysisAi/AlysisCode/blob/main/docs/acp.md",
      "session/set_mode modeId=default",
      "Alysis Code has no verified auto mode; commands and edits still ask for approval.",
      "2026-12-20",
    ),
    "full-access": cap(
      "rpc",
      "https://github.com/AlysisAi/AlysisCode/blob/main/docs/acp.md",
      "session/set_mode modeId=auto",
      "VibeGrid auto-allows every permission request; Alysis Code runs in its approve-for-me mode.",
      "2026-12-20",
    ),
  },
  minimax: {
    "read-only": cap(
      "rpc",
      "https://platform.minimax.io/docs",
      "session/set_mode modeId=plan (must be advertised)",
    ),
    supervised: cap(
      "rpc",
      "https://platform.minimax.io/docs",
      "session/set_mode modeId=default",
    ),
    "auto-accept-edits": cap(
      "rpc",
      "https://platform.minimax.io/docs",
      "session/set_mode modeId=default",
      "VibeGrid auto-allows edit requests; commands still ask for approval.",
    ),
    auto: cap(
      "rpc",
      "https://platform.minimax.io/docs",
      "session/set_mode modeId=default",
      "MiniMax Code has no verified auto mode; commands and edits still ask for approval.",
    ),
    "full-access": cap(
      "rpc",
      "https://platform.minimax.io/docs",
      "session/set_mode modeId=default",
      "VibeGrid auto-allows every permission request; MiniMax Code keeps its safe default mode.",
    ),
  },
};

export function sandboxCapability(
  id: HarnessId,
  mode: AccessModeId,
): SandboxCapability {
  return SANDBOX_CAPABILITIES[id][mode];
}

export function sandboxFlag(
  id: HarnessId,
  mode: AccessModeId,
): string | undefined {
  const entry = SANDBOX_CAPABILITIES[id][mode];
  return entry.mode === "flag" || entry.mode === "rpc" ? entry.flag : undefined;
}
