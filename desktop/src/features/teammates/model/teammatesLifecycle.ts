import type { ApprovalRule, TeammateProfile } from "./types";

const HIDDEN_IDS_KEY = "vibegrid:crew-hidden-ids";

export function loadHiddenTeammateIds(): Set<string> {
  try {
    const raw = localStorage.getItem(HIDDEN_IDS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((v): v is string => typeof v === "string"))
      : new Set();
  } catch {
    return new Set();
  }
}

export function setTeammateHidden(teammateId: string, hidden: boolean): Set<string> {
  const next = loadHiddenTeammateIds();
  if (hidden) next.add(teammateId);
  else next.delete(teammateId);
  try {
    localStorage.setItem(HIDDEN_IDS_KEY, JSON.stringify([...next]));
    window.dispatchEvent(new CustomEvent("vibegrid:crew-hidden-changed"));
  } catch {
  }
  return next;
}

export function buildDuplicateTeammateDraft(
  profile: TeammateProfile,
  existingNames: readonly string[] = [],
): {
  readonly name: string;
  readonly role: string;
  readonly mascot: TeammateProfile["mascot"];
  readonly instructions: string;
  readonly autonomy: TeammateProfile["autonomy"];
  readonly scope: TeammateProfile["scope"];
  readonly chatModelSelection: TeammateProfile["chatModelSelection"];
  readonly taskModelSelection: TeammateProfile["taskModelSelection"];
  readonly pinnedSkills: TeammateProfile["pinnedSkills"];
  readonly pinned: boolean;
  readonly rules: TeammateProfile["rules"];
} {
  const taken = new Set(existingNames.map((n) => n.toLowerCase()));
  let candidate = `${profile.name} Copy`.slice(0, 48);
  let suffix = 2;
  while (taken.has(candidate.toLowerCase())) {
    candidate = `${profile.name} Copy ${suffix}`.slice(0, 48);
    suffix += 1;
  }
  return {
    name: candidate,
    role: profile.role,
    mascot: { ...profile.mascot },
    instructions: profile.instructions,
    autonomy: profile.autonomy,
    scope: {
      projects: Array.isArray(profile.scope.projects) ? [...profile.scope.projects] : "all",
      paths: [...profile.scope.paths],
    },
    chatModelSelection: {
      ...profile.chatModelSelection,
      ...(profile.chatModelSelection.modelSettings
        ? { modelSettings: { ...profile.chatModelSelection.modelSettings } }
        : {}),
    },
    taskModelSelection: profile.taskModelSelection
      ? {
          ...profile.taskModelSelection,
          ...(profile.taskModelSelection.modelSettings
            ? { modelSettings: { ...profile.taskModelSelection.modelSettings } }
            : {}),
        }
      : undefined,
    pinnedSkills: profile.pinnedSkills.map((s) => ({ ...s })),
    pinned: Boolean(profile.pinned),
    rules: (profile.rules ?? []).map((r) => ({ ...r })),
  };
}

export async function copyTeammateApprovalRules(params: {
  readonly targetTeammateId: string;
  readonly targetSessionId: string;
  readonly harness: string;
  readonly rules: readonly ApprovalRule[];
  readonly registerPendingCommand: (
    sessionId: string,
    requestId: number,
    command: string,
    harness: string,
  ) => Promise<unknown>;
  readonly addRuleForRequest: (
    teammateId: string,
    requestId: number,
    sessionId: string,
  ) => Promise<unknown>;
  readonly clearPendingCommand?: (
    sessionId: string,
    requestId: number,
  ) => Promise<unknown>;
}): Promise<number> {
  const {
    targetTeammateId,
    targetSessionId,
    harness,
    rules,
    registerPendingCommand,
    addRuleForRequest,
    clearPendingCommand,
  } = params;
  if (!targetTeammateId || !targetSessionId || rules.length === 0) return 0;
  const effectiveHarness = harness.trim() || "claude";
  let copied = 0;
  for (let idx = 0; idx < rules.length; idx += 1) {
    const command = rules[idx]?.command?.trim();
    if (!command) continue;
    const syntheticRequestId = -(idx + 1);
    try {
      await registerPendingCommand(
        targetSessionId,
        syntheticRequestId,
        command,
        effectiveHarness,
      );
      await addRuleForRequest(
        targetTeammateId,
        syntheticRequestId,
        targetSessionId,
      );
      copied += 1;
    } catch {
      await clearPendingCommand?.(targetSessionId, syntheticRequestId).catch(() => {});
    }
  }
  return copied;
}

export function buildCrewDeepLink(teammateId: string, messageId?: string): string {
  const safeMate = encodeURIComponent(teammateId.trim());
  if (messageId?.trim()) {
    return `vibegrid://crew/${safeMate}?message=${encodeURIComponent(messageId.trim())}`;
  }
  return `vibegrid://crew/${safeMate}`;
}

export function parseCrewDeepLink(
  raw: string,
): { readonly teammateId: string; readonly messageId?: string } | null {
  const trimmed = raw.trim();
  const match = trimmed.match(/^vibegrid:\/\/crew\/([^?#]+)(?:\?([^#]+))?/i);
  if (!match) return null;
  let teammateId = "";
  try {
    teammateId = decodeURIComponent(match[1]!).trim();
  } catch {
    return null;
  }
  if (!teammateId) return null;
  const query = match[2] ? new URLSearchParams(match[2]) : null;
  const messageId = query?.get("message")?.trim() || undefined;
  return messageId ? { teammateId, messageId } : { teammateId };
}

export function exportTeammateTemplateJson(profile: TeammateProfile): string {
  return JSON.stringify(
    {
      format: "vibegrid-teammate-template/v1",
      name: profile.name,
      role: profile.role,
      mascot: profile.mascot,
      instructions: profile.instructions,
      autonomy: profile.autonomy,
      chatModelSelection: profile.chatModelSelection,
      pinnedSkills: profile.pinnedSkills,
    },
    null,
    2,
  );
}

export function scheduleSoftDeleteTeammate(
  onCommit: () => void,
  delayMs = 6000,
): { readonly cancel: () => void } {
  const timer = window.setTimeout(() => {
    onCommit();
  }, delayMs);
  return {
    cancel: () => window.clearTimeout(timer),
  };
}
