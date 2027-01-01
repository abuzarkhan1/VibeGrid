import { useEffect, useState, type ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Clock, ExternalLink, Gauge, Play, X } from "../../../shared/ui/icons";
import type { UsageLimit } from "../model/session";
import { formatUsageLimitReset } from "../model/usageLimit";

const BUTTON =
  "flex h-6 shrink-0 items-center gap-1.5 rounded-md px-1.5 hover:bg-content/10 hover:text-content";

export function UsageLimitNotice({
  limit,
  onResume,
  onResumeAtReset,
  onDismiss,
  variant = "composer",
  providerName,
  modelPicker,
  balanceUrl,
}: {
  limit: UsageLimit;
  onResume?: () => void;
  onResumeAtReset?: (enabled: boolean) => void;
  onDismiss?: () => void;
  variant?: "composer" | "mono";
  providerName?: string;
  modelPicker?: ReactNode;
  balanceUrl?: string;
}) {
  const [now, setNow] = useState(Date.now);
  const waiting = limit.resetsAt != null && limit.resetsAt > now;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [waiting]);

  const reason = limit.outOfCredits
    ? "credits used up"
    : "usage limit reached";
  const balance = balanceUrl ? (
    <button
      type="button"
      title="Open your plan and balance in the browser"
      onClick={() => void openUrl(balanceUrl).catch(() => undefined)}
      className={BUTTON}
    >
      <ExternalLink className="size-3.5" />
      Check balance
    </button>
  ) : null;

  return (
    <div
      className={
        variant === "mono"
          ? "chat-status-panel mx-1.5 mb-2 px-3 py-2.5 text-xs text-content-muted"
          : "px-2 text-content-muted"
      }
      data-usage-limit
      role="status"
    >
      <div
        className={
          variant === "mono"
            ? "flex items-center gap-2"
            : "chat-status-panel relative z-0 mb-1 flex min-h-8 flex-wrap items-center gap-2 px-3 py-1 text-xs"
        }
      >
        <Gauge className="size-3.5 shrink-0 text-warn-fg" />
        <span className="shrink-0 text-content/85">
          {providerName
            ? `${providerName} ${reason}`
            : `${reason[0].toUpperCase()}${reason.slice(1)}`}
        </span>
        {variant === "mono" ? null : (
          <span className="min-w-0 flex-1 truncate">
            {limit.resetsAt == null
              ? ""
              : waiting
                ? `Resets ${formatUsageLimitReset(limit.resetsAt, now)}`
                : "Limit has reset"}
          </span>
        )}
        {variant === "mono" ? null : modelPicker}
        {variant === "mono" ? null : balance}
        {variant === "mono" ? null : (
          <ResumeControls
            limit={limit}
            waiting={waiting}
            onResume={onResume}
            onResumeAtReset={onResumeAtReset}
          />
        )}
        {onDismiss ? (
          <button
            type="button"
            title="Dismiss"
            aria-label="Dismiss usage limit notice"
            onClick={onDismiss}
            className="ml-auto grid size-6 shrink-0 place-items-center rounded-md hover:bg-content/10 hover:text-content"
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>
      {variant === "mono" ? (
        <div className="pl-5.5">
          <p className="mt-1 leading-relaxed">
            Your conversation is saved. Choose another model or account to keep
            going.
          </p>
          {limit.resetsAt != null ? (
            <p className="mt-1 text-content/45">
              {waiting
                ? `Resets ${formatUsageLimitReset(limit.resetsAt, now)}`
                : "Limit has reset"}
            </p>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            {modelPicker}
            {balance}
            <ResumeControls
              limit={limit}
              waiting={waiting}
              onResume={onResume}
              onResumeAtReset={onResumeAtReset}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ResumeControls({
  limit,
  waiting,
  onResume,
  onResumeAtReset,
}: {
  limit: UsageLimit;
  waiting: boolean;
  onResume?: () => void;
  onResumeAtReset?: (enabled: boolean) => void;
}) {
  return (
    <>
      {!waiting ? (
        <button type="button" onClick={onResume} className={BUTTON}>
          <Play className="size-3.5" />
          Resume
        </button>
      ) : limit.resumeAtReset ? (
        <button
          type="button"
          title="Cancel the automatic resume"
          onClick={() => onResumeAtReset?.(false)}
          className={`${BUTTON} text-warn-fg`}
        >
          <Clock className="size-3.5" />
          Resuming at reset
        </button>
      ) : (
        <button
          type="button"
          title="Continue this session once the limit resets"
          onClick={() => onResumeAtReset?.(true)}
          className={BUTTON}
        >
          <Clock className="size-3.5" />
          Resume at reset
        </button>
      )}
    </>
  );
}
