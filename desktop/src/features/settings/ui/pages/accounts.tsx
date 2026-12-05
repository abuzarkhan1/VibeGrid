// FILE: pages/accounts.tsx
// Purpose: One Settings page, split out of SettingsView so the shell owns the
//          navigation, the header and search, and each page owns its own rows.
// Layer: Settings UI
// Exports: AccountsPage

import { useEffect, useState } from "react";
import {
  saveMaskEmails,
  saveShowRateLimitWarnings,
  saveShowRemainingUsage,
  useMaskEmails,
  useShowRateLimitWarnings,
  useShowRemainingUsage,
} from "../../model/displayPrefs";
import {
  normalizeMonthlyBudgetUsd,
  saveUsageBudget,
  useUsageBudget,
} from "../../model/usageBudget";
import { Group, PageHeader, Row, Toggle } from "../settingsPrimitives";
import { ProviderAccountsSettings } from "../../../providers/ui/ProviderAccountsSettings";

/** Accounts, on their own page: one group per provider, each listing its accounts. */
export function AccountsPage() {
  return (
    <>
      <PageHeader title="Accounts" />
      <ProviderAccountsSettings />
      <UsageDisplaySettings />
    </>
  );
}

function UsageDisplaySettings() {
  const showRemainingUsage = useShowRemainingUsage();
  const maskEmails = useMaskEmails();
  const showRateLimitWarnings = useShowRateLimitWarnings();
  const budget = useUsageBudget();
  return (
    <Group title="Usage and privacy">
      <Row id="show-remaining-usage" label="Show remaining usage">
        <Toggle
          label="Show remaining usage"
          on={showRemainingUsage}
          onChange={saveShowRemainingUsage}
        />
      </Row>
      <Row
        id="rate-limit-warnings"
        label="Rate limit warnings"
        description="Warn when an account approaches its limit. Reached limits are always shown."
      >
        <Toggle
          label="Rate limit warnings"
          on={showRateLimitWarnings}
          onChange={saveShowRateLimitWarnings}
        />
      </Row>
      <Row
        id="mask-emails"
        label="Mask account emails"
        description="Blur emails until clicked."
      >
        <Toggle
          label="Mask account emails"
          on={maskEmails}
          onChange={saveMaskEmails}
        />
      </Row>
      <Row
        id="usage-budget"
        label="Usage budget alert"
        description="Warn at 80% of your monthly budget. Estimates exclude providers without cost data and may differ from billed spend."
      >
        {budget.enabled ? (
          <BudgetAmountInput
            value={budget.monthlyBudgetUsd}
            onCommit={(monthlyBudgetUsd) =>
              saveUsageBudget({ ...budget, monthlyBudgetUsd })
            }
          />
        ) : null}
        <Toggle
          label="Usage budget alert"
          on={budget.enabled}
          onChange={(enabled) => saveUsageBudget({ ...budget, enabled })}
        />
      </Row>
    </Group>
  );
}

function BudgetAmountInput({
  value,
  onCommit,
}: {
  value: number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => setDraft(String(value)), [value]);

  const commit = () => {
    const amount = normalizeMonthlyBudgetUsd(Number(draft));
    if (amount == null) {
      setDraft(String(value));
      return;
    }
    setDraft(String(amount));
    if (amount !== value) onCommit(amount);
  };

  return (
    <label className="flex items-center gap-1 text-[12px] text-content-muted">
      <span aria-hidden>$</span>
      <input
        type="number"
        min="0.01"
        step="0.01"
        inputMode="decimal"
        aria-label="Monthly usage budget in US dollars"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          commit();
        }}
        className="h-7 w-24 rounded-md border border-content/10 bg-transparent px-2 text-right tabular-nums text-content/80 focus-visible:outline-2 focus-visible:outline-ring"
      />
    </label>
  );
}
