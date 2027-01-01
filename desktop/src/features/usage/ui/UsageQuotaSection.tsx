import { useEffect, type ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { SecondaryButton } from "../../../shared/ui/SecondaryButton";
import { creditBalanceUrl, formatCredits } from "../../sessions/model/credits";
import type { CreditSpend } from "../model/creditSpend";
import {
  accountUsageKey,
  type AccountUsage,
} from "../../providers/model/accountUsage";
import {
  providerAccounts,
  type ProviderAccountProvider,
} from "../../providers/model/providerAccounts";
import type { ProviderRateLimits } from "../../providers/model/rateLimits";
import {
  PILL_CLASS_NAME,
  ProviderUsageCard,
  UsageMeterRow,
  buildMeterRow,
} from "../../providers/ui/ProviderUsageCard";
import { providerLabel, providersWithoutQuota, type UsageProviderId } from "../model/providerCapabilities";
import { PI_QUOTA_AGENTS, PI_UPSTREAM_LABELS, PI_UPSTREAMS, piQuotaKey, type PiQuota } from "../model/piQuota";
import type { FxCredits, HermesQuota } from "../model/quotaSources";
import { CursorTeamCard } from "./CursorTeamCard";
import { HarnessIcon } from "../../sessions/ui/HarnessIcon";
import { SourceBadge } from "./UsagePrimitives";

const ACCOUNT_PROVIDERS: ProviderAccountProvider[] = ["claude", "codex", "devin"];
const LIVE_REFRESH_MS = 60_000;
const WORKBUDDY_BALANCE_URL = creditBalanceUrl("codebuddy")!;

export function UsageQuotaSection({ accountUsage, opencode, pi, fx, hermes, workbuddy = null, onRefresh }: {
  accountUsage: AccountUsage;
  opencode: ProviderRateLimits;
  pi: PiQuota;
  fx: FxCredits | null;
  hermes: HermesQuota | null;
  workbuddy?: CreditSpend | null;
  onRefresh?: () => void;
}) {
  const now = accountUsage.now;

  useEffect(() => {
    if (!onRefresh) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") onRefresh();
    }, LIVE_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [onRefresh]);

  return (
    <section aria-label="Quota & credits" className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[13px] font-medium">Quota &amp; credits</h2>
        <SourceBadge source="provider-api" />
      </div>
      <div className="grid items-start gap-4 md:grid-cols-2">
        {ACCOUNT_PROVIDERS.flatMap((provider) => {
          const accounts = providerAccounts(provider);
          return accounts.length ? accounts.map((account) => (
            <ProviderUsageCard
              key={accountUsageKey(account)}
              now={now}
              ariaLabel={`${providerLabel(provider)} · ${account.label}`}
              dataQuotaAccount={`${provider}:${account.label}`}
              data={{
                provider,
                accountId: account.id,
                accountLabel: account.isDefault ? null : account.label,
                limits: accountUsage.usage[accountUsageKey(account)],
                identity: null,
              }}
            />
          )) : [<QuotaCard key={provider} provider={provider}><Note>No {providerLabel(provider)} account configured.</Note></QuotaCard>];
        })}
        <ProviderUsageCard
          now={now}
          ariaLabel="OpenCode · OpenCode Go"
          dataQuotaAccount="opencode:OpenCode Go"
          data={{
            provider: "opencode",
            accountId: "default",
            accountLabel: "OpenCode Go",
            limits: opencode,
            identity: null,
          }}
        />
        {PI_QUOTA_AGENTS.flatMap((agent) => PI_UPSTREAMS.map((upstream) => {
          const label = `${PI_UPSTREAM_LABELS[upstream]} upstream`;
          return (
            <ProviderUsageCard
              key={`${agent}:${upstream}`}
              now={now}
              ariaLabel={`${providerLabel(agent)} · ${label}`}
              dataQuotaAccount={`${agent}:${label}`}
              data={{
                provider: agent,
                accountId: `${agent}:${upstream}`,
                accountLabel: label,
                limits: pi[piQuotaKey(agent, upstream)] ?? undefined,
                identity: null,
              }}
            />
          );
        }))}
        <QuotaCard provider="hermes" label={hermes?.status === "ok" ? hermes.title ?? undefined : undefined} badge={hermes?.status === "ok" ? hermes.plan : null}>
          {!hermes ? <Note>Checking Hermes usage…</Note> : hermes.status !== "ok" ? <Note>{hermes.error ?? "Hermes usage is not available."}</Note> : (() => {
            const windows = hermes.windows.filter((window) => window.resetsAt == null || window.resetsAt > now);
            return (
              <>
                {windows.length === 0 ? <Note>No quota windows reported.</Note> : null}
                {windows.map((window) => (
                  <UsageMeterRow
                    key={window.label}
                    row={buildMeterRow(window.label, window.label, { ...window, windowMinutes: 0 }, now)}
                  />
                ))}
                {hermes.details.length ? <Note>{hermes.details.join(" · ")}</Note> : null}
                <ObservedAt value={hermes.fetchedAt} />
              </>
            );
          })()}
        </QuotaCard>
        <QuotaCard provider="fx" label="Vercel AI Gateway">
          {fx?.status === "ok" && fx.balanceUsd != null ? (
            <div className="flex flex-col gap-1">
              <span className="text-[22px] font-semibold tabular-nums">${fx.balanceUsd.toFixed(2)}</span>
              <span className="text-ui-sm text-content-muted">Credit balance{fx.totalUsedUsd != null ? ` · $${fx.totalUsedUsd.toFixed(2)} used` : ""}</span>
            </div>
          ) : <Note>{fx ? fx.error ?? "Credits unavailable." : "Checking credits…"}</Note>}
        </QuotaCard>
        <QuotaCard provider="codebuddy" label="Credits spent in VibeGrid">
          <div className="flex flex-col gap-1">
            <span className="text-[22px] font-semibold tabular-nums">{workbuddy ? formatCredits(workbuddy.month) : "—"}</span>
            <span className="text-ui-sm text-content-muted">This month{workbuddy ? ` · ${formatCredits(workbuddy.total)} in total` : ""}</span>
          </div>
          <Note>WorkBuddy does not share your remaining balance with other apps. Its website shows it, including credits spent elsewhere.</Note>
          <SecondaryButton onClick={() => void openUrl(WORKBUDDY_BALANCE_URL).catch(() => undefined)}>Check balance</SecondaryButton>
        </QuotaCard>
      </div>
      <CursorTeamCard />
      <p className="text-ui-sm leading-relaxed text-content-muted">No quota is reported by {providersWithoutQuota().map((provider) => provider.label).join(", ")}. Quota is account-level; per-model quota appears only when a provider reports it itself.</p>
    </section>
  );
}

function QuotaCard({ provider, label, badge, children }: {
  provider: UsageProviderId;
  label?: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <article data-quota-account={`${provider}:${label ?? ""}`} aria-label={`${providerLabel(provider)}${label ? ` · ${label}` : ""}`} className="min-w-0 overflow-hidden rounded-xl border border-content/7 bg-content/3">
      <div className="space-y-3.5 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-content/7 bg-content/5"><HarnessIcon harness={provider} className="size-4" /></span>
            <div className="min-w-0 space-y-0.5">
              <h3 className="block truncate text-ui-lg font-semibold text-content">{providerLabel(provider)}</h3>
              {label ? <p className="truncate text-ui-sm text-content-muted" title={label}>{label}</p> : null}
            </div>
          </div>
          {badge ? <span className={`${PILL_CLASS_NAME} bg-content/8 text-content-muted`}>{badge}</span> : null}
        </div>
        {children}
      </div>
    </article>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-ui-sm leading-relaxed text-content-muted">{children}</p>;
}

function ObservedAt({ value }: { value: number }) {
  if (!Number.isFinite(value) || value <= 0) return null;
  return <time dateTime={new Date(value).toISOString()} className="text-ui-sm text-content-muted" title={new Date(value).toLocaleString()}>Observed {new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>;
}
