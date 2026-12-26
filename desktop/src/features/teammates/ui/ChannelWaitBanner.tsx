import "../styles/teammates.css";
import { Clock } from "../../../shared/ui/icons";
import type { ChannelWaitItem } from "../model/crewChannels";

export function ChannelWaitBanner({
  items,
  onOpenTeammate,
}: {
  readonly items: readonly ChannelWaitItem[];
  readonly onOpenTeammate?: ((teammateId: string) => void) | undefined;
}) {
  if (items.length === 0) return null;
  return (
    <div
      className="mx-4 mt-2 flex flex-col gap-1 rounded-xl border border-[var(--tm-border)] bg-content/[0.04] px-3 py-2 text-[11.5px]"
      role="status"
      aria-label="Channel wait queue"
    >
      {items.slice(0, 3).map((item, idx) => (
        <div key={`${item.teammateId}-${idx}`} className="flex items-center justify-between gap-2">
          <span className="inline-flex min-w-0 items-center gap-1.5 text-content-muted">
            <Clock className="size-3 shrink-0 text-[#f59e0b]" />
            <span className="truncate">{item.detail}</span>
          </span>
          {onOpenTeammate ? (
            <button
              type="button"
              className="tm-btn tm-btn--sm tm-btn--ghost shrink-0"
              onClick={() => onOpenTeammate(item.teammateId)}
            >
              Inspect
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
