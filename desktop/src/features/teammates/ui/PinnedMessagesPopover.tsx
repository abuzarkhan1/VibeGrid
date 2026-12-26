import { useState } from "react";
import "../styles/teammates.css";
import { Pin, Trash2 } from "../../../shared/ui/icons";
import { Popover } from "../../../shared/ui/Popover";
import type { PinnedMessageRecord } from "../model/pinnedMessages";

export function PinnedMessagesPopover({
  pins,
  onJump,
  onRemove,
}: {
  readonly pins: readonly PinnedMessageRecord[];
  readonly onJump: (messageId: string) => void;
  readonly onRemove: (messageId: string) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  if (pins.length === 0) return null;

  return (
    <>
      <button
        type="button"
        className="tm-header-pill"
        aria-expanded={Boolean(anchor)}
        aria-label={`${pins.length} pinned message${pins.length === 1 ? "" : "s"}`}
        title="Pinned messages"
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        <Pin className="size-3" />
        <span className="tabular-nums">{pins.length}</span>
      </button>

      {anchor ? (
        <Popover
          anchor={anchor}
          side="bottom"
          align="end"
          width={310}
          onDismiss={() => setAnchor(null)}
        >
          <div className="tm flex max-h-80 flex-col gap-1 overflow-y-auto p-2">
            <div className="px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-content-muted">
              Pinned messages ({pins.length})
            </div>
            {pins.map((pin) => (
              <div
                key={pin.id}
                className="flex items-start gap-2 rounded-lg px-2 py-1.5 hover:bg-content/5"
              >
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left"
                  onClick={() => {
                    setAnchor(null);
                    onJump(pin.messageId);
                  }}
                >
                  <div className="text-[11px] font-semibold text-content-muted">
                    {pin.authorName}
                  </div>
                  <div className="line-clamp-2 text-[12px] leading-snug text-content">
                    {pin.snippet}
                  </div>
                </button>
                <button
                  type="button"
                  className="tm-icon-btn size-6 shrink-0"
                  title="Unpin message"
                  aria-label={`Unpin message from ${pin.authorName}`}
                  onClick={() => onRemove(pin.messageId)}
                >
                  <Trash2 className="size-3" />
                </button>
              </div>
            ))}
          </div>
        </Popover>
      ) : null}
    </>
  );
}
