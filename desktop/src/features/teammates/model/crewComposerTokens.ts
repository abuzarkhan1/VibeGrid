import type { TeammateProfile } from "./types";

export type ComposerTrigger = {
  readonly kind: "@" | "/";
  readonly query: string;
  readonly start: number;
  readonly end: number;
};

export type CrewSlashCommand = {
  readonly id: string;
  readonly command: string;
  readonly label: string;
  readonly description: string;
  readonly template?: string;
  readonly action?: "compact" | "playbook";
};

export const CREW_SLASH_COMMANDS: readonly CrewSlashCommand[] = [
  {
    id: "review",
    command: "/review",
    label: "Review changes",
    description: "Audit current diff for bugs, regressions, and edge cases",
    template: "Review the recent changes in this repository for bugs, regressions, and missing tests.",
  },
  {
    id: "test",
    command: "/test",
    label: "Run & fix tests",
    description: "Run the test suite and fix any failures",
    template: "Run the relevant test suite, report failures clearly, and fix any issues.",
  },
  {
    id: "ship",
    command: "/ship",
    label: "Prepare PR",
    description: "Verify checks and prepare a clean branch/PR summary",
    template: "Verify all checks pass on the current work and prepare a clean pull request summary.",
  },
  {
    id: "standup",
    command: "/standup",
    label: "Crew standup",
    description: "Summarize completed work, active tasks, and blockers",
    template: "Give a concise standup summary of recent completions, active work, and any blockers.",
  },
  {
    id: "compact",
    command: "/compact",
    label: "Compact context",
    description: "Summarize earlier conversation to free up context window",
    action: "compact",
  },
  {
    id: "playbook",
    command: "/playbook",
    label: "Run playbook",
    description: "Launch a multi-agent workflow pipeline",
    action: "playbook",
  },
  {
    id: "meet",
    command: "/meet",
    label: "Meeting companion",
    description: "Join a call URL with explicit consent to transcribe & summarize",
    template: "/meet https://meet.google.com/",
  },
];

export function detectComposerTrigger(
  text: string,
  caret: number,
): ComposerTrigger | null {
  const safeCaret = Math.max(0, Math.min(caret, text.length));
  const before = text.slice(0, safeCaret);

  const slashMatch = /(?:^|\n)([ \t]*)\/([a-zA-Z0-9_-]*)$/.exec(before);
  if (slashMatch) {
    const query = slashMatch[2] ?? "";
    const start = safeCaret - query.length - 1;
    return { kind: "/", query, start, end: safeCaret };
  }

  const atMatch = /(?:^|[\s([{"'])@([^\s@]*)$/.exec(before);
  if (atMatch) {
    const query = atMatch[1] ?? "";
    const start = safeCaret - query.length - 1;
    return { kind: "@", query, start, end: safeCaret };
  }

  return null;
}

export function applyComposerInsertion(
  text: string,
  trigger: ComposerTrigger,
  replacement: string,
): { readonly text: string; readonly caret: number } {
  const before = text.slice(0, trigger.start);
  const after = text.slice(trigger.end);
  const needsSpace =
    !replacement.endsWith(" ") && after.length > 0 && !/^\s/.test(after);
  const trailingSpace =
    replacement.endsWith(" ") && /^\s/.test(after) ? "" : replacement.endsWith(" ") ? " " : needsSpace ? " " : "";
  const cleanReplacement = replacement.trimEnd();
  const inserted = `${cleanReplacement}${trailingSpace}`;
  const nextText = `${before}${inserted}${after}`;
  return {
    text: nextText,
    caret: before.length + inserted.length,
  };
}

export function extractMentionedTeammates(
  text: string,
  profiles: readonly TeammateProfile[],
): TeammateProfile[] {
  const lower = text.toLowerCase();
  const matched: TeammateProfile[] = [];
  const seen = new Set<string>();
  for (const profile of profiles) {
    const token = `@${profile.name.toLowerCase()}`;
    let idx = lower.indexOf(token);
    while (idx !== -1) {
      const prev = idx > 0 ? lower[idx - 1]! : " ";
      const next = lower[idx + token.length] ?? " ";
      const validLeft = /[\s([{"']/.test(prev);
      const validRight = /[\s.,!?;:)\]}"']/.test(next);
      if (validLeft && validRight && !seen.has(profile.id)) {
        seen.add(profile.id);
        matched.push(profile);
        break;
      }
      idx = lower.indexOf(token, idx + 1);
    }
  }
  return matched;
}
