import { readFlag, writeFlag } from "../../settings/model/storageFlags";

const CLAUDE_ARTIFACTS_KEY = "vibegrid.claudeArtifacts";

/**
 * Claude Code publishes /design and /slides artifacts to claude.ai. The CLI
 * hides those commands unless CLAUDE_CODE_ARTIFACT=1, which its process reads
 * at launch, so a change applies to sessions started afterwards.
 */
export const CLAUDE_ARTIFACTS_DEFAULT = false;

export function loadClaudeArtifacts(): boolean {
  return readFlag(CLAUDE_ARTIFACTS_KEY) ?? CLAUDE_ARTIFACTS_DEFAULT;
}

export function saveClaudeArtifacts(value: boolean) {
  writeFlag(CLAUDE_ARTIFACTS_KEY, value);
}

/**
 * The hint under a Claude composer whose draft leads with an artifacts
 * command while the opt-in is off; null on every other draft.
 */
export function claudeArtifactsHint(
  draft: string,
  enabled: boolean,
): string | null {
  if (enabled) return null;
  const match = /^\s*\/(design|slides)(?=\s|$)/.exec(draft);
  if (!match) return null;
  return `/${match[1]} needs Claude Artifacts. Turn it on in Settings → Providers → Advanced.`;
}
