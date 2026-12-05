import { useEffect, useState } from "react";
import { Gauge, X } from "../../../shared/ui/icons";
import type { RateLimitWarning } from "../model/session";
import { rateLimitWarningText } from "../model/rateLimitWarning";
import { formatUsageLimitReset } from "../model/usageLimit";

/** A dismissible tip above the composer while the account nears its limit. */
export function RateLimitWarningNotice({
  warning,
  onDismiss,
}: {
  warning: RateLimitWarning;
  onDismiss?: () => void;
}) {
  const [now, setNow] = useState(Date.now);
  const waiting = warning.resetsAt != null && warning.resetsAt > now;
  // Tick the countdown while it runs; a passed reset drops the time entirely.
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [waiting]);

  return (
    <div className="px-2 text-content-muted" data-rate-limit-warning role="status">
      <div className="relative z-0 flex h-8 items-center gap-2 rounded-t-[10px] border border-b-0 border-content/10 bg-content/5 px-2 text-[12px]">
        <Gauge className="size-3.5 shrink-0 text-warn-fg" />
        <span className="shrink-0 text-content/85">
          {rateLimitWarningText(warning)}
        </span>
        {waiting ? (
          <span className="min-w-0 flex-1 truncate">
            Resets {formatUsageLimitReset(warning.resetsAt!, now)}
          </span>
        ) : (
          <span className="min-w-0 flex-1" />
        )}
        {onDismiss ? (
          <button
            type="button"
            title="Dismiss"
            aria-label="Dismiss rate limit warning"
            onClick={onDismiss}
            className="ml-auto grid size-6 shrink-0 place-items-center rounded-md hover:bg-content/10 hover:text-content"
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
