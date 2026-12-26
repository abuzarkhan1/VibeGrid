import { useState, type ReactNode } from "react";
import "../styles/teammates.css";
import { Check, ChevronDown, Clock, X } from "../../../shared/ui/icons";

export type CrewBlockCardResolved = {
  readonly status: "approved" | "denied" | "answered" | "skipped";
  readonly summary: string;
};

export function CrewBlockCard({
  icon,
  tone = "neutral",
  title,
  subtitle,
  resolved,
  actions,
  children,
  ariaLabel,
  elevated = false,
}: {
  readonly icon: ReactNode;
  readonly tone?: "neutral" | "accent" | "warning" | "danger" | "success";
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly resolved?: CrewBlockCardResolved | undefined;
  readonly actions?: ReactNode | undefined;
  readonly children?: ReactNode | undefined;
  readonly ariaLabel?: string | undefined;
  readonly elevated?: boolean | undefined;
}) {
  const [expanded, setExpanded] = useState(false);

  if (resolved) {
    const StatusIcon =
      resolved.status === "approved" || resolved.status === "answered"
        ? Check
        : resolved.status === "denied"
          ? X
          : Clock;
    const statusTone =
      resolved.status === "approved" || resolved.status === "answered"
        ? "tm-block-pill--success"
        : resolved.status === "denied"
          ? "tm-block-pill--danger"
          : "tm-block-pill--muted";
    return (
      <div className="tm-block-resolved" role="region" aria-label={ariaLabel || title}>
        <button
          type="button"
          className={`tm-block-pill ${statusTone}`}
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          <StatusIcon className="size-3 shrink-0" aria-hidden="true" />
          <span className="truncate font-medium text-content-muted">{title}</span>
          <span className="truncate text-content">{resolved.summary}</span>
          {children ? (
            <ChevronDown
              className={`size-3 shrink-0 text-content-muted transition-transform duration-150 ${
                expanded ? "rotate-180" : ""
              }`}
              aria-hidden="true"
            />
          ) : null}
        </button>
        {expanded && children ? (
          <div className="tm-block-resolved__body mt-1.5">{children}</div>
        ) : null}
      </div>
    );
  }

  return (
    <div
      className={`tm-block-card tm-block-card--${tone} ${elevated ? "tm-card--elevated" : ""}`}
      role="region"
      aria-label={ariaLabel || title}
    >
      <div className="tm-block-card__mark" aria-hidden="true">
        {icon}
      </div>
      <div className="tm-block-card__content">
        <div className="tm-block-card__head">
          <span className="tm-block-card__title">{title}</span>
          {subtitle ? <span className="tm-block-card__subtitle">{subtitle}</span> : null}
        </div>
        {children ? <div className="tm-block-card__body">{children}</div> : null}
        {actions ? <div className="tm-block-card__actions">{actions}</div> : null}
      </div>
    </div>
  );
}
