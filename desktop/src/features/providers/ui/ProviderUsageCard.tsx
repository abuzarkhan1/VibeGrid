import { useState } from "react";
import type { HarnessId } from "../../sessions/model/session";
import { HARNESS_TITLE } from "../../sessions/model/session";
import { HarnessIcon } from "../../sessions/ui/HarnessIcon";
import { loadRateLimits } from "../model/rateLimitsCache";
import {
  consumeCodexRateLimitResetCredit,
  type CodexRateLimitResetOutcome,
} from "../model/rateLimitsFetch";
import {
  DAILY_WINDOW_MINUTES,
  MONTHLY_WINDOW_MINUTES,
  SESSION_WINDOW_MINUTES,
  WEEKLY_WINDOW_MINUTES,
  clampUsedPercent,
  formatExtraUsageBalance,
  formatResetCountdown,
  formatWindowLabel,
  type ProviderRateLimits,
  type RateLimitResetCredit,
  type RateLimitWindow,
} from "../model/rateLimits";
import { deriveUsagePace, type UsagePaceSummary } from "../model/usagePace";
import type { ProviderAccountIdentity } from "../model/providerAccountIdentity";

export const PILL_CLASS_NAME =
  "shrink-0 rounded-full px-2 py-1 text-ui-sm font-medium leading-none";
export const OUTLINE_XS_BUTTON_CLASS_NAME =
  "flex h-6 shrink-0 items-center gap-1 rounded-sm border border-border bg-transparent px-[7px] text-ui-xs font-medium text-content transition-colors hover:bg-content/[.06] focus-visible:ring-1 focus-visible:ring-accent/60 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent [&_svg]:size-3.5";

const RESET_OUTCOME_COPY: Record<CodexRateLimitResetOutcome, string> = {
  reset: "Codex limits reset.",
  nothingToReset: "Codex limits do not need a reset right now.",
  noCredit: "No banked resets available.",
  alreadyRedeemed: "That reset was already used.",
};

function remainingToneClass(remainingPercent: number): string {
  if (remainingPercent <= 10) return "bg-red-500";
  if (remainingPercent <= 25) return "bg-amber-500";
  return "bg-emerald-500";
}

function paceToneClass(pace: UsagePaceSummary): string {
  switch (pace.status) {
    case "behind":
      return "bg-red-500";
    case "on-track":
      return "bg-amber-500";
    case "ahead":
      return "bg-emerald-500";
  }
}

function meterLabel(window: RateLimitWindow): string {
  if (window.windowMinutes === SESSION_WINDOW_MINUTES) return "5h";
  if (window.windowMinutes === DAILY_WINDOW_MINUTES) return "Daily";
  if (window.windowMinutes === WEEKLY_WINDOW_MINUTES) return "Weekly";
  if (window.windowMinutes === MONTHLY_WINDOW_MINUTES) return "Monthly";
  return formatWindowLabel(window.windowMinutes);
}

function formatCreditExpiry(expiresAt: number | null, now: number): string {
  if (expiresAt == null) return "No expiry listed";
  const ms = expiresAt - now;
  if (!Number.isFinite(ms) || ms <= 0) return "Expired";
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `Expires in ${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `Expires in ${hours}h ${mins % 60}m`;
  return `Expires in ${Math.floor(hours / 24)}d ${hours % 24}h`;
}

export function hasUsageData(limits: ProviderRateLimits | undefined): boolean {
  if (!limits) return false;
  return Boolean(
    limits.session ||
      limits.weekly ||
      limits.monthly ||
      (limits.resetCredits?.availableCount ?? 0) > 0 ||
      limits.extraUsageBalance != null,
  );
}

export type MeterRow = {
  key: string;
  label: string;
  remainingPercent: number;
  leftText: string;
  resetText: string | null;
  pace: UsagePaceSummary | null;
};

export function buildMeterRow(
  key: string,
  label: string,
  window: RateLimitWindow,
  now: number,
): MeterRow {
  const remainingPercent = 100 - clampUsedPercent(window.usedPercent);
  return {
    key,
    label,
    remainingPercent,
    leftText: `${Math.round(remainingPercent)}% left`,
    resetText:
      window.resetsAt != null
        ? formatResetCountdown(window.resetsAt - now)
        : null,
    pace: deriveUsagePace({
      remainingPercent,
      resetsAtMs: window.resetsAt,
      windowDurationMins: window.windowMinutes,
      nowMs: now,
    }),
  };
}

function buildMeterRows(limits: ProviderRateLimits, now: number): MeterRow[] {
  const windows: [string, RateLimitWindow][] = [];
  if (limits.session) windows.push(["session", limits.session]);
  if (limits.weekly) windows.push(["weekly", limits.weekly]);
  if (limits.monthly) windows.push(["monthly", limits.monthly]);
  // A window past its reset time is a stale reading, not current usage.
  return windows
    .filter(([, window]) => window.resetsAt == null || window.resetsAt > now)
    .map(([key, window]) => buildMeterRow(key, meterLabel(window), window, now));
}

export function UsageMeterRow({ row }: { row: MeterRow }) {
  const fillClass = remainingToneClass(row.remainingPercent);
  const markerClass = row.pace ? paceToneClass(row.pace) : fillClass;
  const markerPercent = row.pace?.expectedRemainingPercent ?? null;
  const showMarker =
    markerPercent != null &&
    row.remainingPercent > 0 &&
    row.remainingPercent < 100;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5">
        <span className="text-ui leading-snug font-medium text-content">
          {row.label}
        </span>
        <span
          className={`size-1.5 shrink-0 rounded-full ${markerClass}`}
          title={row.pace ? `Usage pace: ${row.pace.status}` : undefined}
          aria-hidden
        />
      </div>
      <div
        className="relative h-2 w-full overflow-hidden rounded-full bg-content/10"
        role="progressbar"
        aria-valuenow={Math.round(row.remainingPercent)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${row.label} remaining`}
      >
        <div
          className={`h-full rounded-full transition-[width] duration-500 ${fillClass}`}
          style={{ width: `${row.remainingPercent}%` }}
        />
        {showMarker ? (
          <div
            className="absolute inset-y-0 z-10 flex w-2 -translate-x-1/2 items-center justify-center bg-background-base"
            style={{ left: `${markerPercent}%` }}
            aria-hidden
          >
            <span
              className={`h-full w-0.5 rounded-full shadow-sm ${markerClass}`}
            />
          </div>
        ) : null}
      </div>
      <div className="flex items-center justify-between text-ui-sm tabular-nums text-content-muted">
        <span>{row.leftText}</span>
        {row.resetText ? <span>{row.resetText}</span> : null}
      </div>
      {row.pace?.amountText || row.pace?.etaText ? (
        <div className="flex items-center justify-between text-ui-sm tabular-nums text-content-muted">
          <span>{row.pace?.amountText ?? ""}</span>
          {row.pace?.etaText ? <span>{row.pace.etaText}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

type UsageLine = { label: string; value: string; subtitle: string | null };

function UsageLineList({
  lines,
  divided,
}: {
  lines: UsageLine[];
  divided: boolean;
}) {
  return (
    <div className={`space-y-1.5 ${divided ? "border-t border-content/7 pt-3" : ""}`}>
      {lines.map((line) => (
        <div key={`${line.label}:${line.value}`} className="space-y-0.5">
          <div className="flex items-center justify-between gap-2 text-ui leading-snug">
            <span className="font-medium text-content">{line.label}</span>
            <span className="text-right tabular-nums text-content-muted">
              {line.value}
            </span>
          </div>
          {line.subtitle ? (
            <div className="text-ui-sm text-content-muted">{line.subtitle}</div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function ResetCreditsBlock({
  limits,
  accountId,
  now,
}: {
  limits: ProviderRateLimits;
  accountId: string;
  now: number;
}) {
  const resetCredits = limits.resetCredits;
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  if (!resetCredits || resetCredits.availableCount <= 0) return null;

  const listed = (resetCredits.credits ?? []).filter(
    (credit) =>
      credit.status === "available" &&
      (credit.expiresAt == null || credit.expiresAt > now),
  );
  const rows: (RateLimitResetCredit | null)[] =
    listed.length > 0 ? listed : [null];

  const consume = async (creditId?: string) => {
    const rowKey = creditId ?? "next";
    setBusy(rowKey);
    try {
      const outcome = await consumeCodexRateLimitResetCredit(
        creditId,
        accountId,
      );
      await loadRateLimits("codex", accountId, true);
      setMessage(RESET_OUTCOME_COPY[outcome]);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not use Codex reset",
      );
    } finally {
      setBusy(null);
      setConfirming(null);
    }
  };

  return (
    <div className="space-y-0.5 border-t border-content/7 pt-3">
      <div className="flex items-center justify-between gap-2 text-ui leading-snug">
        <span className="font-medium text-content">Banked resets</span>
        <span className="text-right tabular-nums text-content-muted">
          {resetCredits.availableCount} available
        </span>
      </div>
      <p className="text-ui-sm text-content-muted">
        Use when your 5-hour or weekly limit has 10% or less remaining.
      </p>
      <div className="mt-1.5 space-y-1.5">
        {rows.map((credit, index) => {
          const rowKey = credit?.id ?? "next";
          const isConfirming = confirming === rowKey;
          const isBusy = busy === rowKey;
          return (
            <div key={rowKey}>
              <div className="flex items-center justify-between gap-2 text-ui leading-snug">
                <span className="font-medium text-content">
                  {credit ? `Reset ${index + 1}` : "Next available reset"}
                </span>
                {isConfirming ? (
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className="text-ui-sm text-content-muted">
                      Spend this reset now?
                    </span>
                    <button
                      type="button"
                      className={OUTLINE_XS_BUTTON_CLASS_NAME}
                      onClick={() => void consume(credit?.id)}
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      className={OUTLINE_XS_BUTTON_CLASS_NAME}
                      onClick={() => setConfirming(null)}
                    >
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className={OUTLINE_XS_BUTTON_CLASS_NAME}
                    disabled={busy != null}
                    onClick={() => setConfirming(rowKey)}
                  >
                    {isBusy ? "Applying…" : "Use reset"}
                  </button>
                )}
              </div>
              {credit ? (
                <div
                  className="text-ui-sm tabular-nums text-content-muted"
                  title={credit.expiresAt != null ? String(credit.expiresAt) : undefined}
                >
                  {formatCreditExpiry(credit.expiresAt, now)}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {message ? (
        <p className="pt-1 text-ui-sm text-content-muted">{message}</p>
      ) : null}
    </div>
  );
}

export type ProviderUsageCardData = {
  provider: HarnessId;
  accountId: string;
  accountLabel: string | null;
  limits: ProviderRateLimits | undefined;
  identity: ProviderAccountIdentity | null;
};

export function ProviderUsageCard({
  data,
  now,
  ariaLabel,
  dataQuotaAccount,
}: {
  data: ProviderUsageCardData;
  now: number;
  ariaLabel?: string;
  dataQuotaAccount?: string;
}) {
  const { provider, limits, identity, accountLabel } = data;
  const status = limits?.status ?? "idle";
  const pending =
    !limits ||
    ((status === "idle" || status === "fetching") && !hasUsageData(limits));
  const ok = status === "ok";
  const meterRows = ok && limits ? buildMeterRows(limits, now) : [];
  const lines: UsageLine[] = [];
  if (ok && limits && limits.extraUsageBalance != null) {
    lines.push({
      label: "Extra usage balance",
      value: formatExtraUsageBalance(limits.extraUsageBalance),
      subtitle: null,
    });
  }
  const showResetCredits =
    provider === "codex" &&
    ok &&
    limits != null &&
    (limits.resetCredits?.availableCount ?? 0) > 0;
  const hasUsage = meterRows.length > 0 || lines.length > 0 || showResetCredits;
  const planPill = ok && identity?.plan ? identity.plan : null;

  const detail = pending
    ? "Loading provider usage…"
    : ok
      ? "No usage data reported yet."
      : status === "error"
        ? limits?.error || "Usage is unavailable right now."
        : limits?.error || "Sign in with the provider CLI to see usage.";

  return (
    <article
      className="overflow-hidden rounded-xl border border-content/7 bg-content/3"
      aria-label={ariaLabel}
      data-quota-account={dataQuotaAccount}
    >
      <div className="space-y-3.5 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-content/7 bg-content/5">
              <HarnessIcon harness={provider} className="size-4" />
            </span>
            <div className="min-w-0 space-y-0.5">
              <span className="block truncate text-ui-lg font-semibold text-content">
                {HARNESS_TITLE[provider]}
              </span>
              {accountLabel ? (
                <p
                  className="truncate text-ui-sm text-content-muted"
                  title={accountLabel}
                >
                  {accountLabel}
                </p>
              ) : null}
            </div>
          </div>
          {planPill ? (
            <span className={`${PILL_CLASS_NAME} bg-content/8 text-content-muted`}>
              {planPill}
            </span>
          ) : status === "error" ? (
            <span
              className={`${PILL_CLASS_NAME} bg-red-500/12 text-red-600 dark:text-red-400`}
            >
              Unavailable
            </span>
          ) : status === "unavailable" ? (
            <span
              className={`${PILL_CLASS_NAME} bg-amber-500/12 text-amber-600 dark:text-amber-400`}
            >
              Not signed in
            </span>
          ) : null}
        </div>

        {ok && hasUsage ? (
          <>
            {meterRows.length > 0 ? (
              <div className="space-y-3">
                {meterRows.map((row) => (
                  <UsageMeterRow key={row.key} row={row} />
                ))}
              </div>
            ) : null}
            {showResetCredits && limits ? (
              <ResetCreditsBlock
                limits={limits}
                accountId={data.accountId}
                now={now}
              />
            ) : null}
            {lines.length > 0 ? (
              <UsageLineList
                lines={lines}
                divided={meterRows.length > 0 || showResetCredits}
              />
            ) : null}
          </>
        ) : (
          <p className="text-ui leading-relaxed text-content-muted">{detail}</p>
        )}
      </div>
    </article>
  );
}
