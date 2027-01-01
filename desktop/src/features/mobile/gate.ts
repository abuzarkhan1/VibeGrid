const CLAIM_MS = 10_000;

export function createDecisionGate(now: () => number = Date.now) {
  const claims = new Map<string, number>();
  return {
    claim(sessionId: string, decisionId: string): boolean {
      const at = now();
      for (const [key, expires] of claims) if (expires <= at) claims.delete(key);
      const key = `${sessionId}\n${decisionId}`;
      if (claims.has(key)) return false;
      claims.set(key, at + CLAIM_MS);
      return true;
    },
  };
}

export type DecisionGate = ReturnType<typeof createDecisionGate>;

export const decisionGate = createDecisionGate();
