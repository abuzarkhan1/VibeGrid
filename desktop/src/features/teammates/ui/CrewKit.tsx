import { useState, type KeyboardEvent, type ReactNode } from "react";
import "../styles/crewDesk.css";
import { Popover } from "../../../shared/ui/Popover";
import { MoreHorizontal } from "../../../shared/ui/icons";
import { Mascot } from "../kit/Mascot";
import type { MascotMood } from "../kit/mood";
import type { CrewStatus } from "../model/crewStatus";
import type { TeammateProfile } from "../model/types";

export function StatusGlyph({
  status,
  label,
}: {
  readonly status: CrewStatus;
  readonly label?: string | undefined;
}) {
  return (
    <svg
      className="crew-glyph"
      data-status={status}
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      {status === "queued" ? <circle cx="8" cy="8" r="6" strokeDasharray="1.6 3.1" /> : null}
      {status === "working" ? (
        <>
          <circle cx="8" cy="8" r="6" opacity="0.28" />
          <path className="crew-glyph__spin" d="M8 2a6 6 0 0 1 4.24 10.24" />
        </>
      ) : null}
      {status === "needs" ? (
        <>
          <circle cx="8" cy="8" r="6.9" fill="currentColor" stroke="none" />
          <path className="crew-glyph__cut" d="M8 4.8v3.7M8 11.1v.05" />
        </>
      ) : null}
      {status === "paused" ? (
        <>
          <circle cx="8" cy="8" r="6" />
          <path d="M6.5 6v4M9.5 6v4" />
        </>
      ) : null}
      {status === "review" ? (
        <>
          <circle cx="8" cy="8" r="6" />
          <path d="m5.5 8.2 1.8 1.7 3.2-3.6" />
        </>
      ) : null}
      {status === "done" ? (
        <>
          <circle cx="8" cy="8" r="6.9" fill="currentColor" stroke="none" />
          <path className="crew-glyph__cut" d="m5.3 8.2 1.9 1.8 3.5-3.8" />
        </>
      ) : null}
      {status === "failed" ? (
        <>
          <circle cx="8" cy="8" r="6.9" fill="currentColor" stroke="none" />
          <path className="crew-glyph__cut" d="m6 6 4 4M10 6l-4 4" />
        </>
      ) : null}
      {status === "cancelled" ? (
        <>
          <circle cx="8" cy="8" r="6" />
          <path d="m4.2 11.8 7.6-7.6" />
        </>
      ) : null}
    </svg>
  );
}

export function MateAvatar({
  profile,
  size = 24,
  mood,
}: {
  readonly profile: TeammateProfile | undefined;
  readonly size?: number;
  readonly mood?: MascotMood;
}) {
  if (!profile) return <span className="crew-avatar-empty" style={{ width: size, height: size }} />;
  return (
    <Mascot
      shape={profile.mascot.shape}
      color={profile.mascot.color}
      size={size}
      seed={profile.id}
      main={profile.kind === "main"}
      {...(mood ? { mood } : { still: true })}
    />
  );
}

export function CrewSection({
  id,
  title,
  count,
  tone,
  aside,
  label,
  children,
}: {
  readonly id?: string;
  readonly title: string;
  readonly count?: number | undefined;
  readonly tone?: "needs" | undefined;
  readonly aside?: ReactNode;
  readonly label?: string;
  readonly children: ReactNode;
}) {
  return (
    <section
      className="crew-section"
      aria-label={label ?? title}
      {...(id ? { id, tabIndex: -1 } : {})}
      {...(tone ? { "data-tone": tone } : {})}
    >
      <header className="crew-section__head">
        <h2>{title}</h2>
        {count !== undefined ? <span className="crew-count">{count}</span> : null}
        {aside ? <div className="crew-section__aside">{aside}</div> : null}
      </header>
      {children}
    </section>
  );
}

export function CrewRow({
  lead,
  title,
  meta,
  onOpen,
  actions,
  tone,
}: {
  readonly lead: ReactNode;
  readonly title: string;
  readonly meta?: ReactNode;
  readonly onOpen: () => void;
  readonly actions?: ReactNode;
  readonly tone?: "needs" | undefined;
}) {
  return (
    <li className="crew-row" {...(tone ? { "data-tone": tone } : {})}>
      <span className="crew-row__lead">{lead}</span>
      <div className="crew-row__body">
        <button type="button" className="crew-row__title" title={title} onClick={onOpen}>
          {title}
        </button>
        {meta ? <div className="crew-row__meta">{meta}</div> : null}
      </div>
      {actions ? <div className="crew-row__actions">{actions}</div> : null}
    </li>
  );
}

export type CrewMenuItem = {
  readonly label: string;
  readonly icon?: ReactNode;
  readonly danger?: boolean;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
};

function moveInMenu(event: KeyboardEvent<HTMLElement>) {
  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      '[role="menuitem"]:not([disabled])',
    ),
  );
  const at = items.findIndex((item) => item === document.activeElement);
  const next =
    event.key === "ArrowDown"
      ? (at + 1) % items.length
      : event.key === "ArrowUp"
        ? (at <= 0 ? items.length : at) - 1
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? items.length - 1
            : null;
  if (next === null || !items.length) return;
  event.preventDefault();
  items[next]?.focus();
}

export function CrewMenu({
  label,
  items,
}: {
  readonly label: string;
  readonly items: readonly CrewMenuItem[];
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  if (!items.length) return null;
  return (
    <>
      <button
        type="button"
        className="tm-icon-btn crew-menu-btn"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        <MoreHorizontal className="size-4" />
      </button>
      {anchor ? (
        <Popover
          anchor={anchor}
          align="end"
          width={188}
          autoFocus
          role="menu"
          aria-label={label}
          onKeyDown={moveInMenu}
          onDismiss={() => setAnchor(null)}
        >
          <div className="tm">
            <div className="tm-menu">
              {items.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  className={`tm-menu__item${item.danger ? " tm-menu__item--danger" : ""}`}
                  onClick={() => {
                    setAnchor(null);
                    item.onSelect();
                  }}
                >
                  {item.icon}
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </Popover>
      ) : null}
    </>
  );
}

export function CrewSegmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  readonly value: T;
  readonly options: readonly T[];
  readonly onChange: (value: T) => void;
}) {
  return (
    <div className="crew-segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          onClick={() => onChange(option)}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

export function CrewEmpty({
  title,
  body,
  children,
}: {
  readonly title: string;
  readonly body: string;
  readonly children?: ReactNode;
}) {
  return (
    <div className="crew-empty">
      <h2>{title}</h2>
      <p>{body}</p>
      {children ? <div className="crew-empty__actions">{children}</div> : null}
    </div>
  );
}
