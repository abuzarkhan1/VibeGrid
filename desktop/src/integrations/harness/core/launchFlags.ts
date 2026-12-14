import type { HarnessId } from "../../../features/sessions/model/session";

/**
 * Per-harness autonomy surface for terminal fleet launches. Every entry was
 * checked against upstream docs on `verified`; these flags drift often (Codex
 * and Devin both changed historically), so re-verify before editing one.
 *
 * Modes:
 * - "flag": the harness takes a CLI flag for full autonomy.
 * - "always": autonomous by default; no flag exists or is needed (Pi).
 * - "config": autonomy comes from the harness's own config or session rules,
 *   not a launch flag (OpenCode, fx).
 * - "unverified": no documented flag found — launch plain rather than guess
 *   a dangerous flag (omp, Hermes).
 */
export type LaunchFlagMode = "flag" | "always" | "config" | "unverified";

export type HarnessLaunchFlags = {
  mode: LaunchFlagMode;
  /** The verified autonomy flag, for mode "flag". */
  flag?: string;
  /** Launcher hint when the toggle cannot grant full autonomy. */
  hint?: string;
  source: string;
  /** Date the flag was last verified against upstream docs (YYYY-MM-DD). */
  verified: string;
};

export const LAUNCH_FLAGS: Record<HarnessId, HarnessLaunchFlags> = {
  claude: {
    mode: "flag",
    flag: "--dangerously-skip-permissions",
    source: "https://code.claude.com/docs",
    verified: "2026-11-01",
  },
  codex: {
    mode: "flag",
    // `--yolo` is a documented alias; this is the canonical spelling.
    flag: "--dangerously-bypass-approvals-and-sandbox",
    source: "https://learn.chatgpt.com/docs/agent-approvals-security",
    verified: "2026-11-01",
  },
  cursor: {
    // `--yolo` is a documented alias; `--force` is the canonical spelling.
    mode: "flag",
    flag: "--force",
    source: "https://cursor.com/docs/cli/using",
    verified: "2026-11-01",
  },
  grok: {
    mode: "flag",
    flag: "--permission-mode bypassPermissions",
    source: "https://getagenttools.com/blog/dangerously-skip-permissions",
    verified: "2026-11-01",
  },
  opencode: {
    mode: "config",
    hint: "OpenCode has no autonomy flag yet — allow tools in its config file.",
    source: "https://github.com/anomalyco/opencode/issues/8463",
    verified: "2026-11-01",
  },
  pi: {
    mode: "always",
    hint: "Pi runs autonomously by default — there is nothing to enable.",
    source: "https://github.com/earendil-works/pi/discussions/3169",
    verified: "2026-11-01",
  },
  omp: {
    mode: "unverified",
    hint: "No documented autonomy flag — omp launches without one.",
    source: "https://github.com/can1357/oh-my-pi",
    verified: "2026-11-01",
  },
  fx: {
    mode: "config",
    hint: "fx auto-approves routine actions; save allow rules with /permissions.",
    source:
      "https://www.developersdigest.tech/blog/fx-sh-setup-guide-workflows",
    verified: "2026-11-01",
  },
  hermes: {
    mode: "unverified",
    hint: "No documented autonomy flag — Hermes launches without one.",
    source: "https://hermes-agent.nousresearch.com",
    verified: "2026-11-01",
  },
  antigravity: {
    mode: "flag",
    flag: "--dangerously-skip-permissions",
    source: "https://github.com/google-antigravity/antigravity-cli",
    verified: "2026-11-01",
  },
  kimi: { mode: "unverified", hint: "Kimi launches with its configured permission mode.", source: "https://moonshotai.github.io/kimi-code/en/", verified: "2026-12-01" },
  commandcode: { mode: "unverified", hint: "Command Code launches with its configured permission mode.", source: "https://commandcode.ai/docs", verified: "2026-12-01" },
  minimax: {
    mode: "unverified",
    hint: "MiniMax Code launches with its configured permission mode.",
    source: "https://platform.minimax.io/docs",
    verified: "2026-12-15",
  },
  devin: {
    // `dangerous` is Devin's documented mode name, not Claude's spelling.
    mode: "flag",
    flag: "--permission-mode dangerous",
    source: "https://docs.devin.ai/cli/reference/commands",
    verified: "2026-11-01",
  },
};

/** True when the launcher can enable autonomy with a launch flag. */
export function supportsAutonomousFlag(id: HarnessId): boolean {
  return LAUNCH_FLAGS[id].mode === "flag";
}

/** Hint for a harness whose autonomy cannot be enabled by a flag. */
export function harnessAutonomyHint(id: HarnessId): string | undefined {
  return LAUNCH_FLAGS[id].hint;
}

/**
 * Autonomy arguments for one pane launch. Empty unless the harness takes a
 * flag and autonomy is requested — "always" harnesses need nothing, and
 * config/unverified harnesses never get a guessed flag.
 */
export function autonomyArgs(id: HarnessId, autonomous: boolean): string {
  const flags = LAUNCH_FLAGS[id];
  if (!autonomous || flags.mode !== "flag") return "";
  return flags.flag ?? "";
}

/**
 * The autonomy posture a launch will actually take: "always" harnesses are
 * autonomous no matter the switch, config/unverified harnesses never are,
 * and flag harnesses follow the switch.
 */
export function effectiveAutonomy(id: HarnessId, autonomous: boolean): boolean {
  const mode = LAUNCH_FLAGS[id].mode;
  if (mode === "always") return true;
  if (mode === "flag") return autonomous;
  return false;
}
