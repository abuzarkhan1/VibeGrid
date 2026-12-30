import { useMemo, useRef, useState } from "react";
import {
  CircleAlert,
  CircleHelp,
  ListBullet,
  MessageSquare,
  X,
  type IconComponent,
} from "../../shared/ui/icons";
import { RAIL_ROW_CLASS, RAIL_ACTION_CLASS } from "./RailRow";
import {
  dismissNeedsYouItem,
  loadNeedsYouDismissals,
  orderedNeedsYouItems,
  resolveNeedsYouOrder,
  type NeedsYouOrder,
  type NeedsYouItem,
  type NeedsYouKind,
} from "../../features/sessions/model/needsYou";

const NEEDS_YOU_LOOK: Record<
  NeedsYouKind,
  { icon: IconComponent; color: string }
> = {
  approval: { icon: CircleAlert, color: "text-state-waiting-fg" },
  input: { icon: CircleHelp, color: "text-state-waiting-fg" },
  plan: { icon: ListBullet, color: "text-accent" },
  failed: { icon: CircleAlert, color: "text-state-danger" },
  unread: { icon: MessageSquare, color: "text-content/55" },
};

export function NeedsYouSection({
  items,
  onOpen,
}: {
  items: readonly NeedsYouItem[];
  onOpen: (item: NeedsYouItem) => void;
}) {
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() =>
    loadNeedsYouDismissals(),
  );
  const visible = useMemo(
    () => items.filter((item) => !dismissed.has(item.key)),
    [items, dismissed],
  );
  const orderRef = useRef<NeedsYouOrder>({ slots: [], absentAt: null });
  const ordered = useMemo(() => {
    const order = resolveNeedsYouOrder(visible, orderRef.current);
    orderRef.current = order;
    return orderedNeedsYouItems(visible, order);
  }, [visible]);

  if (ordered.length === 0) return null;

  const dismiss = (key: string) => setDismissed(dismissNeedsYouItem(key));

  return (
    <div className="shrink-0 px-2 pb-3" data-needs-you>
      <div className="flex items-center gap-1 px-2 pb-1 pt-1">
        <span className="rail-section-title min-w-0 flex-1 truncate leading-5">Needs you</span>
        <span
          data-needs-you-count
          className="grid h-4 min-w-4 shrink-0 place-items-center rounded-full bg-content/10 px-1 text-[10px] font-medium tabular-nums leading-none text-content/60"
        >
          {ordered.length}
        </span>
      </div>
      <div className="flex flex-col gap-px">
        {ordered.map((entry) => {
          const look = NEEDS_YOU_LOOK[entry.kind];
          const Icon = look.icon;
          return (
            <div
              key={entry.key}
              data-needs-you-row={entry.sessionId}
              data-needs-you-kind={entry.kind}
              className={RAIL_ROW_CLASS}
              data-rail-row-tall=""
            >
              <button
                type="button"
                aria-label={`${entry.title}, ${entry.detail}`}
                onClick={() => onOpen(entry)}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left"
              >
                <span
                  className={`grid size-4 shrink-0 place-items-center ${look.color}`}
                >
                  <Icon className="size-3.5" strokeWidth={1.75} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="rail-row-title block truncate text-ui leading-tight">
                    {entry.title}
                  </span>
                  <span className="block truncate text-ui-xs leading-tight text-content-muted">
                    {entry.detail}
                  </span>
                </span>
                <span aria-hidden className="rail-row-trailing rail-row-swap" />
              </button>
              <span className="rail-row-actions">
              <button
                type="button"
                title="Dismiss"
                aria-label={`Dismiss ${entry.title}`}
                onClick={() => dismiss(entry.key)}
                className={RAIL_ACTION_CLASS}
              >
                <X className="size-3" strokeWidth={2} />
              </button>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
