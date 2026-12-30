import type { Block, Session } from "../../sessions/model/session";
import { isHumanRootedTeammateTurn } from "./teammateContextBuilder";
import type { TeammateDelegation } from "./types";

export interface TeammateTurnAuthority {
  readonly sessionId: string;
  readonly turnId: string;
  readonly prompt: string;
  readonly humanRooted: boolean;
  readonly startedAt: number;
  readonly depth: number;
  readonly chain: readonly string[];
  readonly delegationId?: string;
  readonly rootId?: string;
  readonly userMessageId?: string;
  readonly sourceMessageId?: string;
  readonly isReportTurn: boolean;
}

function isAutomationUserText(text: string): boolean {
  const trimmed = text.trimStart();
  return (
    trimmed.startsWith("teammates:checkin:") ||
    trimmed.startsWith("teammates:report:") ||
    trimmed.startsWith("Automation:") ||
    trimmed.startsWith("[Heartbeat]") ||
    trimmed.startsWith("<habit_run")
  );
}

export function lastHumanUserBlock(session: Session | undefined): Block | undefined {
  if (!session) return undefined;
  for (let i = session.blocks.length - 1; i >= 0; i -= 1) {
    const block = session.blocks[i]!;
    if (block.role !== "user" || block.draft || block.internal || block.monoHabit) continue;
    if (isAutomationUserText(block.text)) continue;
    if (!block.text.trim()) continue;
    return block;
  }
  return undefined;
}

export function computeTurnAuthority(input: {
  readonly sessionId: string;
  readonly prompt: string;
  readonly session?: Session | null;
  readonly delegations: readonly TeammateDelegation[];
  readonly now?: number;
  readonly turnId?: string;
}): TeammateTurnAuthority {
  const trimmed = input.prompt.trimStart();
  const startedAt = input.now ?? Date.now();
  const humanBlock = lastHumanUserBlock(input.session ?? undefined);
  const isReportTurn =
    trimmed.startsWith("teammates:report:") ||
    trimmed.startsWith("teammates:checkin:") ||
    trimmed.startsWith("Automation:") ||
    trimmed.startsWith("[Heartbeat]") ||
    trimmed.startsWith("<habit_run");

  const delegationMatch = /^Crew delegation\s+(\S+)\s+from\s/u.exec(trimmed);
  if (delegationMatch) {
    const delegationId = delegationMatch[1]!;
    const delegation = input.delegations.find((d) => d.delegationId === delegationId);
    return {
      sessionId: input.sessionId,
      turnId: input.turnId ?? `turn-${startedAt}-${Math.random().toString(36).slice(2, 10)}`,
      prompt: input.prompt,
      humanRooted: delegation ? delegation.humanRooted : false,
      startedAt,
      depth: delegation?.depth ?? 0,
      chain: delegation?.chain ?? [],
      delegationId,
      ...(delegation ? { rootId: delegation.rootId } : {}),
      ...(humanBlock ? { userMessageId: humanBlock.id } : {}),
      sourceMessageId: `delegation:${delegationId}`,
      isReportTurn: false,
    };
  }

  const userMessageId = humanBlock?.id;
  return {
    sessionId: input.sessionId,
    turnId: input.turnId ?? `turn-${startedAt}-${Math.random().toString(36).slice(2, 10)}`,
    prompt: input.prompt,
    humanRooted: trimmed.length > 0 && !isReportTurn && isHumanRootedTeammateTurn(trimmed),
    startedAt,
    depth: 0,
    chain: [],
    ...(userMessageId ? { userMessageId } : {}),
    ...(!isReportTurn && userMessageId ? { sourceMessageId: userMessageId } : {}),
    isReportTurn,
  };
}

export function teammateTurnGetsFullAppAccess(input: {
  readonly prompt: string;
  readonly operatorRequested: boolean;
  readonly operatorEnabledInThread: boolean;
  readonly automated: boolean;
}): boolean {
  if (input.automated) return false;
  if (!input.operatorRequested && !input.operatorEnabledInThread) return false;
  const prompt = input.prompt.trimStart();
  return isHumanRootedTeammateTurn(prompt) && !/^Crew delegation\s/u.test(prompt);
}

const authorities = new Map<string, TeammateTurnAuthority>();

export function recordTurnAuthority(authority: TeammateTurnAuthority): TeammateTurnAuthority {
  authorities.set(authority.sessionId, authority);
  return authority;
}

export function getTurnAuthority(
  sessionId: string,
  session?: Session | null,
  delegations: readonly TeammateDelegation[] = [],
): TeammateTurnAuthority {
  const recorded = authorities.get(sessionId);
  if (recorded) return recorded;
  const lastUser = lastHumanUserBlock(session ?? undefined);
  if (!lastUser) {
    return {
      sessionId,
      turnId: `turn-fallback-${sessionId}`,
      prompt: "",
      humanRooted: false,
      startedAt: 0,
      depth: 0,
      chain: [],
      isReportTurn: false,
    };
  }
  return computeTurnAuthority({
    sessionId,
    prompt: lastUser.text,
    session,
    delegations,
    now: lastUser.sentAt ?? lastUser.startedAt ?? 0,
    turnId: `turn-fallback-${sessionId}-${lastUser.id}`,
  });
}

export function clearTurnAuthorityForTests(): void {
  authorities.clear();
}
