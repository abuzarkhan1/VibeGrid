// Left side panel of the Design Canvas editor: Chat, Layers and Comments
// tabs, per-tab resizable width and a collapse control. Tabs stay mounted one
// at a time so each panel keeps its own internal state while hidden.

import {
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  Chatting,
  MessageSquare,
  PanelRight,
  X,
} from "../../../../shared/ui/icons";

export type CanvasSideTab = "chat" | "layers" | "comments";

const DEFAULT_WIDTHS: Record<CanvasSideTab, number> = {
  chat: 360,
  layers: 248,
  comments: 272,
};
const MIN_PANEL_WIDTH = 200;
const MAX_PANEL_WIDTH = 560;

const TABS: Array<{
  id: CanvasSideTab;
  label: string;
  icon: typeof Chatting;
}> = [
  { id: "chat", label: "Chat", icon: Chatting },
  { id: "layers", label: "Layers", icon: PanelRight },
  { id: "comments", label: "Comments", icon: MessageSquare },
];

export function CanvasSidePanel({
  tab,
  onTab,
  onClose,
  unreadComments = 0,
  children,
}: {
  tab: CanvasSideTab;
  onTab(tab: CanvasSideTab): void;
  onClose(): void;
  unreadComments?: number;
  children: ReactNode;
}) {
  const [widths, setWidths] = useState<Record<CanvasSideTab, number>>(DEFAULT_WIDTHS);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const width = widths[tab];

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
      MAX_PANEL_WIDTH,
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
      className="relative flex min-h-0 shrink-0 flex-col border-r border-stroke bg-surface"
      style={{ width }}
    >
      <div className="flex h-9 shrink-0 items-center gap-0.5 border-b border-stroke px-1.5">
        <div
          role="tablist"
          aria-label="Canvas side panel"
          className="flex min-w-0 flex-1 items-center gap-0.5"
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
                title={label}
                onClick={() => onTab(id)}
                className={`flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium transition-colors ${
                  selected
                    ? "bg-content/10 text-content"
                    : "text-content-muted hover:bg-content/8 hover:text-content"
                }`}
              >
                <Icon className="size-3.5 shrink-0" strokeWidth={1.75} />
                <span className="hidden sm:inline">{label}</span>
                {id === "comments" && unreadComments > 0 ? (
                  <span
                    data-canvas-side-unread
                    aria-label={`${unreadComments} unread`}
                    className="min-w-3 rounded-full bg-accent/20 px-1 text-center text-[9px] font-semibold leading-3 text-accent"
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
          className="grid size-6 shrink-0 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content"
        >
          <X className="size-3.5" strokeWidth={1.75} />
        </button>
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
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
        className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none"
      />
    </aside>
  );
}
