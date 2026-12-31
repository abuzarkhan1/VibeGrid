import { useCallback, useEffect, useState } from "react";
import { usageQueryModels, type ModelRow } from "./usageApi";
import { monthToDateRange } from "./usageBudgetAlert";

export type CreditSpend = { month: number; total: number };

function creditsOf(rows: readonly ModelRow[]): number {
  return rows.reduce((sum, row) => sum + (row.totals.credits ?? 0), 0);
}

export async function fetchCreditSpend(
  provider: string,
  now = Date.now(),
): Promise<CreditSpend> {
  const providers = [provider];
  const { from } = monthToDateRange(now);
  const [month, all] = await Promise.all([
    usageQueryModels({ providers, from }),
    usageQueryModels({ providers }),
  ]);
  return { month: creditsOf(month), total: creditsOf(all) };
}

export function useCreditSpend(provider: string) {
  const [spend, setSpend] = useState<CreditSpend | null>(null);
  const refresh = useCallback(() => {
    fetchCreditSpend(provider).then(setSpend, () => undefined);
  }, [provider]);
  useEffect(refresh, [refresh]);
  return { spend, refresh };
}
