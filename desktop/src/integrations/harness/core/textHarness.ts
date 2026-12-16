import type { HarnessId } from "../../../features/sessions/model/session";
import {
  selectedProviderAccountId,
  supportsProviderAccounts,
} from "../../../features/providers/model/providerAccounts";
import { isHarnessAvailable } from "./availability";
import type { PrContent } from "../../../features/source-control/model/gitText";
import type { DiffReview } from "../../../features/source-control/model/diffReview";
import {
  canRunHarnessTextPrompt,
  generateHarnessCommitMessage,
  generateHarnessPrContent,
  warmupHarnessText,
} from "./registry";
import { generateDiffReview } from "./diffReview";

const TEXT_HARNESSES: HarnessId[] = [
  "claude",
  "cursor",
  "codex",
  "grok",
  "opencode",
  "pi",
  "omp",
  "devin",
  "minimax",
];

/**
 * Whether any isolated text runner is live.
 *
 * VibeGrid-owned compaction summarises through a different provider when the
 * session's own harness has no text runner, so a text runner anywhere makes
 * compaction available to every provider.
 */
export function hasTextRunner(): boolean {
  return TEXT_HARNESSES.some((id) => canRunHarnessTextPrompt(id));
}

/** Pick the harness used for titles, commit messages, and PR text. */
export function pickTextHarness(preferred?: HarnessId): HarnessId {
  const ordered =
    preferred && TEXT_HARNESSES.includes(preferred)
      ? [preferred, ...TEXT_HARNESSES.filter((id) => id !== preferred)]
      : TEXT_HARNESSES;
  for (const id of ordered) {
    if (isHarnessAvailable(id)) return id;
  }
  return preferred && TEXT_HARNESSES.includes(preferred) ? preferred : "cursor";
}

export function warmupText(cwd: string, preferred?: HarnessId): Promise<void> {
  return warmupHarnessText(pickTextHarness(preferred), cwd);
}

/**
 * The provider account a background text helper should run on. A fallback
 * runner keeps its own login instead of inheriting the chat's account. An
 * unspecified account falls back to the project's selected account for the
 * chosen provider, when it names a non-default account.
 */
function resolveTextAccount(
  harness: HarnessId,
  cwd: string,
  preferred: HarnessId | undefined,
  providerAccountId: string | undefined,
): string | undefined {
  if (preferred !== undefined && preferred !== harness) return undefined;
  if (providerAccountId !== undefined) {
    return providerAccountId && providerAccountId !== "default"
      ? providerAccountId
      : undefined;
  }
  if (!supportsProviderAccounts(harness)) return undefined;
  const selected = selectedProviderAccountId(harness, cwd);
  return selected === "default" ? undefined : selected;
}

export function generateCommitMessage(
  cwd: string,
  preferred?: HarnessId,
  signal?: AbortSignal,
  paths?: readonly string[],
  providerAccountId?: string,
): Promise<string> {
  const harness = pickTextHarness(preferred);
  const account = resolveTextAccount(harness, cwd, preferred, providerAccountId);
  return account === undefined
    ? generateHarnessCommitMessage(harness, cwd, signal, paths)
    : generateHarnessCommitMessage(harness, cwd, signal, paths, account);
}

export function generatePrContent(
  cwd: string,
  preferred?: HarnessId,
  providerAccountId?: string,
): Promise<(PrContent & { base: string; head: string }) | null> {
  const harness = pickTextHarness(preferred);
  const account = resolveTextAccount(harness, cwd, preferred, providerAccountId);
  return account === undefined
    ? generateHarnessPrContent(harness, cwd)
    : generateHarnessPrContent(harness, cwd, account);
}

/** Review the working-tree diff (staged, unstaged, untracked) with an agent. */
export function reviewWorkingTreeChanges(
  cwd: string,
  preferred?: HarnessId,
  signal?: AbortSignal,
  providerAccountId?: string,
): Promise<DiffReview> {
  const harness = pickTextHarness(preferred);
  const account = resolveTextAccount(harness, cwd, preferred, providerAccountId);
  return account === undefined
    ? generateDiffReview(harness, cwd, signal)
    : generateDiffReview(harness, cwd, signal, account);
}
