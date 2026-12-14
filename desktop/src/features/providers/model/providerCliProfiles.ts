import type { HarnessId } from "../../sessions/model/session";

/**
 * Stable, shell-neutral command names for provider profiles. Mirrors
 * app/src/provider/cli_profiles.rs; the host reconciles the
 * same names into executable shims.
 */

const BINARY_BY_PROVIDER: Record<HarnessId, string> = {
  claude: "claude",
  codex: "codex",
  cursor: "cursor-agent",
  grok: "grok",
  opencode: "opencode",
  pi: "pi",
  omp: "omp",
  fx: "fx",
  hermes: "hermes",
  antigravity: "agy",
  devin: "devin",
  kimi: "kimi",
  commandcode: "commandcode",
  minimax: "mcode",
};

const RESERVED_COMMANDS = new Set<string>([
  "vibegrid",
  ...Object.entries(BINARY_BY_PROVIDER).flatMap(([id, binary]) => [
    id,
    binary,
  ]),
]);

const ALIAS_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

export function normalizeCliAlias(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const alias = value.trim();
  return ALIAS_PATTERN.test(alias) && !RESERVED_COMMANDS.has(alias)
    ? alias
    : undefined;
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
}

function profileSuffix(provider: HarnessId, value: string): string | undefined {
  let candidate = slug(value);
  if (!candidate) return undefined;
  const prefixes = [provider, BINARY_BY_PROVIDER[provider]].sort(
    (left, right) => right.length - left.length,
  );
  for (const prefix of prefixes) {
    if (candidate.startsWith(`${prefix}-`)) {
      candidate = candidate.slice(prefix.length + 1);
      break;
    }
  }
  return candidate || undefined;
}

export function providerCommandName(
  provider: HarnessId,
  label: string,
  id: string,
  alias?: string,
): string {
  const portable = normalizeCliAlias(alias);
  if (portable) return portable;
  const suffix =
    profileSuffix(provider, label) ??
    profileSuffix(provider, id) ??
    "profile";
  return `${BINARY_BY_PROVIDER[provider]}-${suffix}`.slice(0, 64).replace(/-+$/, "");
}

/** Commands for an ordered account list, keyed by account id. */
export function accountCommands(
  accounts: readonly {
    id: string;
    provider: HarnessId;
    label: string;
    cliAlias?: string;
  }[],
): Map<string, string> {
  const used = new Set<string>();
  const commands = new Map<string, string>();
  for (const account of accounts) {
    if (account.id === "default") continue;
    const base = providerCommandName(
      account.provider,
      account.label,
      account.id,
      account.cliAlias,
    );
    let command = base;
    let attempt = 2;
    while (used.has(command)) {
      command = `${base}-${attempt}`;
      attempt += 1;
    }
    used.add(command);
    commands.set(account.id, command);
  }
  return commands;
}
