import { readFlag, writeFlag } from "../../settings/model/storageFlags";

const CLAUDE_ARTIFACTS_KEY = "vibegrid.claudeArtifacts";

// EXTERNAL(Claude CLI): Claude Code hides /design and /slides commands unless
// CLAUDE_CODE_ARTIFACT=1 is set in its environment at launch, so setting changes apply only to
// newly started sessions.
export const CLAUDE_ARTIFACTS_DEFAULT = false;

export function loadClaudeArtifacts(): boolean {
  return readFlag(CLAUDE_ARTIFACTS_KEY) ?? CLAUDE_ARTIFACTS_DEFAULT;
}

export function saveClaudeArtifacts(value: boolean) {
  writeFlag(CLAUDE_ARTIFACTS_KEY, value);
}

export function claudeArtifactsHint(
  draft: string,
  enabled: boolean,
): string | null {
  if (enabled) return null;
  const match = /^\s*\/(design|slides)(?=\s|$)/.exec(draft);
  if (!match) return null;
  return `/${match[1]} needs Claude Artifacts. Turn it on in Settings → Providers → Advanced.`;
}
