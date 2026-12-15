import type { HarnessId } from "../../../features/sessions/model/session";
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

export function generateCommitMessage(
  cwd: string,
  preferred?: HarnessId,
  signal?: AbortSignal,
  paths?: readonly string[],
): Promise<string> {
  return generateHarnessCommitMessage(pickTextHarness(preferred), cwd, signal, paths);
}

export function generatePrContent(
  cwd: string,
  preferred?: HarnessId,
): Promise<(PrContent & { base: string; head: string }) | null> {
  return generateHarnessPrContent(pickTextHarness(preferred), cwd);
}

/** Review the working-tree diff (staged, unstaged, untracked) with an agent. */
export function reviewWorkingTreeChanges(
  cwd: string,
  preferred?: HarnessId,
  signal?: AbortSignal,
): Promise<DiffReview> {
  return generateDiffReview(pickTextHarness(preferred), cwd, signal);
}
