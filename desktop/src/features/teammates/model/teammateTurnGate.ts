import type { HarnessId, RuntimeMode } from "../../sessions/model/session";
import {
  guardedRuntimeMode,
  harnessCanEnforceGuardrails,
  loadTeammateCapabilities,
  strictestGuardedMode,
} from "./capabilityGuard";
import { getTeammatesState } from "./teammatesStore";
import { setTeammateStatus } from "./teammatesActions";
import { syncTeammateOwnerForSession } from "./approvalRulesRuntime";
import {
  evaluateBudgetStatus,
  formatUsd,
  loadTeammateUsageSummaries,
} from "./teammateSpend";

export type TeammateBudgetCheck = {
  readonly blocked: boolean;
  readonly reason?: string;
};

export async function checkTeammateBudget(
  teammateId: string,
): Promise<TeammateBudgetCheck> {
  const row = (await loadTeammateUsageSummaries(teammateId))[0];
  if (!row || !row.autoPause || !row.dailyLimitUsd) return { blocked: false };
  if (evaluateBudgetStatus(row.spentTodayUsd, row.dailyLimitUsd).status !== "exceeded") {
    return { blocked: false };
  }
  return {
    blocked: true,
    reason: `Daily spend cap reached (${formatUsd(row.spentTodayUsd)} / ${formatUsd(row.dailyLimitUsd)}). Raise the cap in Edit and resume, or continue tomorrow.`,
  };
}

export type TeammateTurnGate = {
  readonly refused?: string;
  readonly overBudget?: boolean;
  readonly runtimeMode: RuntimeMode;
};

export async function gateTeammateTurn(session: {
  readonly id: string;
  readonly harness: HarnessId;
  readonly runtimeMode: RuntimeMode;
}): Promise<TeammateTurnGate> {
  const teammateId = syncTeammateOwnerForSession(session.id);
  if (!teammateId) return { runtimeMode: session.runtimeMode };
  const profile = getTeammatesState().profiles.find((p) => p.id === teammateId);
  const [budget, capabilities] = await Promise.all([
    checkTeammateBudget(teammateId),
    loadTeammateCapabilities(teammateId),
  ]);
  if (budget.blocked) {
    if (profile && profile.status !== "paused") {
      await setTeammateStatus(teammateId, "paused").catch(() => undefined);
    }
    return {
      refused: budget.reason ?? "Daily spend cap reached.",
      overBudget: true,
      runtimeMode: session.runtimeMode,
    };
  }
  const ceiling = strictestGuardedMode(capabilities, profile?.scope.paths ?? []);
  if (!harnessCanEnforceGuardrails(session.harness, ceiling)) {
    return {
      refused: `${session.harness} never asks before it acts, so it cannot enforce ${profile?.name ?? "this teammate"}'s guardrails. Pick another provider or relax the guardrails in Edit.`,
      runtimeMode: session.runtimeMode,
    };
  }
  return { runtimeMode: guardedRuntimeMode(session.runtimeMode, ceiling) };
}
