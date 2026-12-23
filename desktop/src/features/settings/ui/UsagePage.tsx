import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RotateCcw } from "../../../shared/ui/icons";
import {
  loadRateLimits,
  useCachedRateLimits,
} from "../../providers/model/rateLimitsCache";
import type { RateLimitProvider } from "../../providers/model/rateLimits";
import {
  accountUsageKey,
  useProviderAccountUsage,
} from "../../providers/model/accountUsage";
import {
  providerAccounts,
  subscribeProviderAccounts,
  type ProviderAccount,
} from "../../providers/model/providerAccounts";
import { useProviderAccountIdentities } from "../../providers/model/providerAccountIdentity";
import {
  saveShowRemainingUsage,
  saveUsagePopoverResetCredits,
  useShowRemainingUsage,
  useUsagePopoverResetCredits,
} from "../model/displayPrefs";
import { SecondaryButton } from "../../../shared/ui/SecondaryButton";
import {
  ProviderUsageCard,
  hasUsageData,
  type ProviderUsageCardData,
} from "../../providers/ui/ProviderUsageCard";
import { Group, Row, Toggle } from "./settingsPrimitives";

const USAGE_PAGE_REFRESH_MS = 60_000;

type PageCard = { key: string; data: ProviderUsageCardData };

export function UsagePage() {
  const showRemainingUsage = useShowRemainingUsage();
  const popoverResetCredits = useUsagePopoverResetCredits();
  const [accountsVersion, setAccountsVersion] = useState(0);
  useEffect(
    () =>
      subscribeProviderAccounts(() => setAccountsVersion((value) => value + 1)),
    [],
  );

  const accounts = useMemo(
    () =>
      providerAccounts("claude").concat(
        providerAccounts("codex"),
        providerAccounts("devin"),
      ),
    [accountsVersion],
  );
  const { usage, now } = useProviderAccountUsage(accountsVersion);
  const opencode = useCachedRateLimits("opencode");
  const identityStamp =
    Object.values(usage).reduce(
      (latest, limits) => Math.max(latest, limits.updatedAt),
      0,
    ) + opencode.updatedAt;
  const identities = useProviderAccountIdentities(accounts, identityStamp);

  const [refreshing, setRefreshing] = useState(false);
  const inflight = useRef<Promise<unknown> | null>(null);

  const refresh = useCallback(() => {
    if (inflight.current) return inflight.current;
    setRefreshing(true);
    const jobs: Promise<unknown>[] = providerAccounts("claude")
      .concat(providerAccounts("codex"), providerAccounts("devin"))
      .map((account) =>
        loadRateLimits(account.provider as RateLimitProvider, account.id, true),
      );
    jobs.push(loadRateLimits("opencode", "default", true));
    const run = Promise.allSettled(jobs).finally(() => {
      inflight.current = null;
      setRefreshing(false);
    });
    inflight.current = run;
    return run;
  }, [accountsVersion]);

  useEffect(() => {
    void loadRateLimits("opencode");
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(
      () => void refresh(),
      USAGE_PAGE_REFRESH_MS,
    );
    return () => window.clearInterval(timer);
  }, [refresh]);

  const toCard = (account: ProviderAccount): PageCard => ({
    key: accountUsageKey(account),
    data: {
      provider: account.provider,
      accountId: account.id,
      accountLabel: account.isDefault ? null : account.label,
      limits: usage[accountUsageKey(account)],
      identity: identities[accountUsageKey(account)] ?? null,
    },
  });
  const cards: PageCard[] = [
    ...providerAccounts("claude").map(toCard),
    ...providerAccounts("codex").map(toCard),
    {
      key: "opencode:default",
      data: {
        provider: "opencode",
        accountId: "default",
        accountLabel: null,
        limits: opencode,
        identity: null,
      },
    },
    ...providerAccounts("devin").map(toCard),
  ];
  const initialLoading = cards.every(
    (card) =>
      !hasUsageData(card.data.limits) &&
      (card.data.limits == null ||
        card.data.limits.status === "idle" ||
        card.data.limits.status === "fetching"),
  );

  return (
    <>
      <Group id="usage-limits" title="Usage popovers">
        <Row label="Show remaining usage">
          <Toggle
            label="Show remaining usage"
            on={showRemainingUsage}
            onChange={saveShowRemainingUsage}
          />
        </Row>
        <Row id="usage-popover-reset-credits" label="Banked resets">
          <Toggle
            label="Banked resets"
            on={popoverResetCredits}
            onChange={saveUsagePopoverResetCredits}
          />
        </Row>
      </Group>

      <Group
        layout="cards"
        title="Provider usage"
        description="Usage is fetched directly from providers using local credentials."
        action={
          <SecondaryButton
            disabled={refreshing}
            onClick={() => void refresh()}
          >
            <RotateCcw
              className={`size-3.5 ${refreshing ? "animate-spin" : ""}`}
              strokeWidth={1.75}
            />
            Refresh
          </SecondaryButton>
        }
      >
        {initialLoading ? (
          <div className="settings-surface rounded-xl border border-stroke px-3 py-3.5 text-ui leading-snug text-content-muted">
            Loading provider usage…
          </div>
        ) : (
          cards.map((card) => (
            <ProviderUsageCard key={card.key} data={card.data} now={now} />
          ))
        )}
      </Group>
    </>
  );
}
