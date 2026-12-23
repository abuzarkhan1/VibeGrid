import {
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  Chatting,
  Layers,
  MessageSquare,
  X,
} from "../../../../shared/ui/icons";

export type CanvasSideTab = "chat" | "layers" | "comments";

const DEFAULT_WIDTHS: Record<CanvasSideTab, number> = {
  chat: 360,
  layers: 276,
  comments: 280,
};
const MIN_PANEL_WIDTH = 236;
const MAX_PANEL_WIDTH = 560;

const TABS: Array<{
  id: CanvasSideTab;
  label: string;
  icon: typeof Chatting;
}> = [
  { id: "chat", label: "Chat", icon: Chatting },
  { id: "layers", label: "Layers", icon: Layers },
  { id: "comments", label: "Comments", icon: MessageSquare },
];

export function CanvasSidePanel({
  tab,
  maxWidth: requestedMaxWidth,
  onTab,
  onClose,
  unreadComments = 0,
  children,
}: {
  maxWidth: number;
  tab: CanvasSideTab;
  onTab(tab: CanvasSideTab): void;
  onClose(): void;
  unreadComments?: number;
  children: ReactNode;
}) {
  const [widths, setWidths] = useState<Record<CanvasSideTab, number>>(DEFAULT_WIDTHS);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const maxWidth = Math.max(MIN_PANEL_WIDTH, requestedMaxWidth);
  const width = Math.max(0, Math.min(widths[tab], maxWidth));

  const onResizeDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = { startX: event.clientX, startWidth: width };
  };
  const onResizeMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const next = Math.min(
      MAX_PANEL_WIDTH, maxWidth,
      Math.max(MIN_PANEL_WIDTH, drag.startWidth + event.clientX - drag.startX),
    );
    setWidths((current) =>
      current[tab] === next ? current : { ...current, [tab]: next },
    );
  };
  const onResizeUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  return (
    <aside
      data-canvas-side-panel
      data-canvas-side-tab-active={tab}
      className="relative z-10 my-2.5 ml-2.5 flex min-h-0 shrink-0 flex-col rounded-2xl border border-[color:var(--canvas-chrome-border)] bg-[var(--canvas-chrome-bg)] shadow-[var(--canvas-chrome-shadow)]"
      style={{ width }}
    >
      <div className="flex h-10 shrink-0 items-center gap-1 rounded-t-2xl border-b border-stroke px-2">
        <div
          role="tablist"
          aria-label="Canvas side panel"
          className="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden"
        >
          {TABS.map(({ id, label, icon: Icon }) => {
            const selected = tab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={selected}
                data-canvas-side-tab={id}
                aria-label={label}
                title={label}
                onClick={() => onTab(id)}
                className={`relative flex h-7 shrink-0 items-center gap-1 rounded-lg px-1.5 text-[11px] font-medium transition-colors duration-150 ${
                  selected
                    ? "bg-content/10 text-content"
                    : "text-content-muted hover:bg-content/8 hover:text-content"
                }`}
              >
                <Icon className="size-3.5 shrink-0" strokeWidth={1.75} />
                {(width >= 270 || selected) && <span className="truncate">{label}</span>}
                {selected ? (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute bottom-0.5 left-1/2 size-1 -translate-x-1/2 rounded-full bg-[var(--canvas-accent)]"
                  />
                ) : null}
                {id === "comments" && unreadComments > 0 ? (
                  <span
                    data-canvas-side-unread
                    aria-label={`${unreadComments} unread`}
                    className="min-w-3.5 shrink-0 rounded-full bg-[var(--canvas-accent)] px-1 text-center text-[9px] font-semibold leading-3.5 text-accent-foreground"
                  >
                    {unreadComments > 9 ? "9+" : unreadComments}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          data-canvas-side-close
          title="Hide side panel"
          aria-label="Hide side panel"
          onClick={onClose}
          className="grid size-6 shrink-0 place-items-center rounded-lg text-content-muted transition-colors hover:bg-content/10 hover:text-content"
        >
          <X className="size-3.5" strokeWidth={1.75} />
        </button>
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-b-2xl">
        {children}
      </div>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize side panel"
        aria-valuenow={width}
        aria-valuemin={MIN_PANEL_WIDTH}
        aria-valuemax={MAX_PANEL_WIDTH}
        onPointerDown={onResizeDown}
        onPointerMove={onResizeMove}
        onPointerUp={onResizeUp}
        onPointerCancel={onResizeUp}
        className="group/resize absolute inset-y-2 right-0 z-10 w-1.5 cursor-col-resize touch-none"
      >
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-4 right-0.5 w-0.5 rounded-full bg-transparent transition-colors group-hover/resize:bg-[var(--canvas-accent)]/60"
        />
      </div>
    </aside>
  );
}
