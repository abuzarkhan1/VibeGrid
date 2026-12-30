import type { ReactNode } from "react";
import type { HarnessId } from "../../features/sessions/model/session";
import { HarnessIcon } from "../../features/sessions/ui/HarnessIcon";
import { Check, CircleAlert, CircleDashed } from "../../shared/ui/icons";
import type { SessionSummary } from "../../features/sessions/data/sessionStore";

export const RAIL_ROW_CLASS = "rail-row group relative flex items-stretch rounded-md";

export const RAIL_ACTION_CLASS =
  "grid size-5 shrink-0 place-items-center rounded-md text-content/55 hover:bg-content/10 hover:text-content focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60";

type RailRowStatus = "waiting" | "working" | "failed" | "done" | "unread" | "draft";

export function railStatus(
  session: SessionSummary,
  now: number,
  waiting: boolean,
  busy: boolean,
  unseen: boolean,
): RailRowStatus | undefined {
  if (waiting) return "waiting";
  if (busy) return "working";
  if (session.turnState === "failed") return "failed";
  if (unseen) return now - (session.turnStateAt ?? session.updatedAt) < 60_000 ? "done" : "unread";
  if (session.draft) return "draft";
}

export function RailMetadata({
  status,
  time,
  actions,
  waitingLabel = "Needs your attention",
}: {
  status?: RailRowStatus;
  time?: string;
  actions?: boolean;
  waitingLabel?: string;
}) {
  const persistent = status === "waiting" || status === "failed";
  return (
    <span
      className={`rail-row-trailing text-ui-xs tabular-nums ${
        actions ? persistent ? "rail-row-alert" : "rail-row-swap" : ""
      }`}
    >
      {persistent ? (
        <CircleAlert
          role="img"
          aria-label={status === "failed" ? "Failed" : waitingLabel}
          className={`size-3.5 ${status === "failed" ? "text-state-danger" : "text-state-waiting-fg"}`}
          strokeWidth={1.75}
        />
      ) : status === "working" ? (
        <span role="img" aria-label="Working" className="rail-activity text-state-working" />
      ) : status === "done" ? (
        <Check role="img" aria-label="Done" className="size-3.5 text-state-done" strokeWidth={2.25} />
      ) : status === "draft" ? (
        <CircleDashed role="img" aria-label="Draft" className="size-3.5" strokeWidth={1.75} />
      ) : (
        <>
          {status === "unread" ? (
            <span role="img" aria-label="Unread" className="mr-1 size-1.5 rounded-full bg-state-done" />
          ) : null}
          {time}
        </>
      )}
    </span>
  );
}

export function RailRow({
  harness,
  status,
  title,
  detail,
  tooltip,
  time,
  current,
  onSelect,
  actions,
  buttonProps,
}: {
  harness: HarnessId;
  status?: RailRowStatus;
  title: string;
  detail?: string;
  tooltip?: string;
  time?: string;
  current?: "page" | "true";
  onSelect?: () => void;
  actions?: ReactNode;
  buttonProps?: Record<`data-${string}`, string>;
}) {
  return (
    <div className={RAIL_ROW_CLASS} data-rail-row-tall={detail ? "" : undefined}>
      <button
        type="button"
        title={tooltip}
        aria-current={current}
        onClick={onSelect}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60"
        {...buttonProps}
      >
        <HarnessIcon harness={harness} className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="rail-row-title block truncate text-ui leading-tight">
            {title}
          </span>
          {detail ? (
            <span className="block truncate text-ui-xs leading-tight text-content-muted">
              {detail}
            </span>
          ) : null}
        </span>
        {time || actions || status ? (
          <RailMetadata status={status} time={time} actions={!!actions} />
        ) : null}
      </button>
      {actions ? <span className="rail-row-actions">{actions}</span> : null}
    </div>
  );
}
