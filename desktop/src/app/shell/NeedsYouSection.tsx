import { useMemo, useRef, useState } from "react";
import {
  CircleAlert,
  CircleHelp,
  ListBullet,
  MessageSquare,
  X,
  type IconComponent,
} from "../../shared/ui/icons";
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

/**
 * The threads that wait on the user, most blocking first. Its order holds
 * while the user works through it: a row keeps its place as its activity
 * changes and only a newly waiting thread leads. Dismissing a row hides that
 * occurrence until the thread needs the user again.
 */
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
  // The full hold state carries between renders: slots keep rows in place and
  // absentAt drives the grace window that releases genuinely resolved rows.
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
      <div className="flex h-7 items-center gap-1 px-2 text-[12px] font-medium text-content-muted">
        <span className="min-w-0 flex-1 truncate">Needs you</span>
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
              className="group relative flex items-stretch rounded-md hover:bg-content/5"
            >
              <button
                type="button"
                aria-label={`${entry.title}, ${entry.detail}`}
                onClick={() => onOpen(entry)}
                className="flex min-w-0 flex-1 items-start gap-2 rounded-md px-2 py-1.5 text-left transition-[padding] duration-150 motion-reduce:transition-none group-hover:pr-7 group-has-[button:focus-visible]:pr-7"
              >
                <span
                  className={`mt-0.5 grid size-4 shrink-0 place-items-center ${look.color}`}
                >
                  <Icon className="size-3.5" strokeWidth={1.75} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12px] leading-4 text-content/85">
                    {entry.title}
                  </span>
                  <span className="block truncate text-[11px] leading-4 text-content-muted">
                    {entry.detail}
                  </span>
                </span>
              </button>
              <button
                type="button"
                title="Dismiss"
                aria-label={`Dismiss ${entry.title}`}
                onClick={() => dismiss(entry.key)}
                className="absolute right-1 top-2 grid size-4 place-items-center rounded text-content/45 opacity-0 hover:bg-content/8 hover:text-content focus-visible:opacity-100 group-hover:opacity-100"
              >
                <X className="size-3" strokeWidth={2} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
