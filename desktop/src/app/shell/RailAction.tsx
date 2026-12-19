import type { MouseEventHandler } from "react";
import type { TourAnchorId } from "../onboarding/model/featureTour";
import type { IconComponent } from "../../shared/ui/icons";

type Props = {
  label: string;
  compact?: boolean;
  icon: IconComponent;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  onOpenContextMenu?: (x: number, y: number) => void;
  active?: boolean;
  badge?: number;
  dot?: boolean;
  shortcut?: string;
  ariaLabel?: string;
  tourAnchor?: TourAnchorId;
};

export function RailAction({
  label,
  compact = false,
  icon: Icon,
  onClick,
  onOpenContextMenu,
  active = false,
  badge,
  dot = false,
  shortcut,
  ariaLabel,
  tourAnchor,
}: Props) {
  return (
    <button
      type="button"
      data-tour={tourAnchor}
      data-rail-tip={compact ? label : undefined}
      aria-pressed={compact ? active : undefined}
      onClick={onClick}
      onContextMenu={
        onOpenContextMenu
          ? (event) => {
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.focus();
              onOpenContextMenu(event.clientX, event.clientY);
            }
          : undefined
      }
      onKeyDown={
        onOpenContextMenu
          ? (event) => {
              if (
                event.key !== "ContextMenu" &&
                !(event.shiftKey && event.key === "F10")
              )
                return;
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.focus();
              const rect = event.currentTarget.getBoundingClientRect();
              onOpenContextMenu(rect.left, rect.bottom);
            }
          : undefined
      }
      disabled={!onClick}
      aria-label={ariaLabel ?? (shortcut ? `${label} ${shortcut}` : label)}
      className={`rail-action relative flex h-8 items-center rounded-md ${compact ? "w-8 justify-center" : "w-full gap-2 px-2 text-left"} ${
        active
          ? "bg-selection text-content"
          : "text-content-muted hover:bg-content/10 hover:text-content"
      } disabled:cursor-default disabled:opacity-40`}
    >
      {badge != null ? (
        <span
          aria-hidden
          className="absolute left-1 top-1/2 grid min-w-4 -translate-y-1/2 place-items-center rounded-full bg-accent px-1 text-ui-2xs font-semibold leading-none text-accent-foreground tabular-nums"
        >
          {badge > 99 ? "99+" : badge}
        </span>
      ) : null}
      <Icon
        className={`size-4 shrink-0 opacity-70 ${badge != null ? "ml-4" : ""}`}
        strokeWidth={1.75}
      />
      {!compact ? (
        <span className="min-w-0 flex-1 truncate text-ui font-medium leading-tight">
          {label}
        </span>
      ) : null}
      {dot ? (
        <span
          aria-hidden
          className={
            compact
              ? "absolute right-1 top-1 size-1.5 rounded-full bg-accent"
              : "size-2 shrink-0 rounded-full bg-accent"
          }
        />
      ) : shortcut ? (
        <>
          {" "}
          <span aria-hidden className="shrink-0 text-ui-xs text-content-muted">
            {shortcut}
          </span>
        </>
      ) : null}
    </button>
  );
}
