// Pointer-positioned context menu for the Design Canvas editor. Items are
// supplied by the editor so the same commands as the toolbar and keyboard
// drive the menu.

import { useEffect, useRef, useState } from "react";

export interface CanvasContextMenuItem {
  id: string;
  label: string;
  keys?: string;
  disabled?: boolean;
  /** Runs for a plain row; submenu rows only open their submenu. */
  onSelect?(): void;
  /** Nested menu entries opened from this row. */
  submenu?: CanvasContextMenuEntry[];
}

export type CanvasContextMenuEntry =
  | CanvasContextMenuItem
  | { separator: true; id: string };

interface CanvasContextMenuProps {
  x: number;
  y: number;
  entries: CanvasContextMenuEntry[];
  onClose(): void;
  /** Marks the menu as owned by the pages section so its outside-press guard keeps it open. */
  pagesMenu?: boolean;
}

const ROW_CLASS =
  "flex h-8 w-full items-center justify-between gap-3 rounded-md px-2.5 text-left text-[12px] text-content hover:bg-content/8 focus-visible:bg-content/8 focus-visible:outline-none disabled:opacity-40";

export function CanvasContextMenu({
  x,
  y,
  entries,
  onClose,
  pagesMenu = false,
}: CanvasContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [openSubmenu, setOpenSubmenu] = useState<string | null>(null);

  useEffect(() => {
    const menu = menuRef.current;
    const first = menu?.querySelector<HTMLButtonElement>(
      "button[role='menuitem']:not([disabled])",
    );
    first?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const menu = menuRef.current;
      if (menu && event.target instanceof Node && menu.contains(event.target)) return;
      onCloseRef.current();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
      }
    };
    const onBlur = () => onCloseRef.current();
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  const renderEntries = (list: CanvasContextMenuEntry[]) =>
    list.map((entry) => {
      if ("separator" in entry) {
        return (
          <div
            key={entry.id}
            role="separator"
            className="my-1 h-px bg-stroke"
          />
        );
      }
      const hasSubmenu = (entry.submenu?.length ?? 0) > 0;
      if (!hasSubmenu) {
        return (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            data-canvas-context-action={entry.id}
            disabled={entry.disabled}
            onClick={() => {
              onClose();
              entry.onSelect?.();
            }}
            className={ROW_CLASS}
          >
            <span className="min-w-0 truncate">{entry.label}</span>
            {entry.keys ? (
              <span className="shrink-0 font-mono text-[11px] text-content-muted">
                {entry.keys}
              </span>
            ) : null}
          </button>
        );
      }
      const open = openSubmenu === entry.id;
      return (
        <div
          key={entry.id}
          className="relative"
          onMouseEnter={() => setOpenSubmenu(entry.id)}
          onMouseLeave={() =>
            setOpenSubmenu((current) => (current === entry.id ? null : current))
          }
        >
          <button
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={open}
            data-canvas-context-action={entry.id}
            data-canvas-context-submenu-toggle={entry.id}
            disabled={entry.disabled}
            // Hover already opens the submenu; clicking must keep it open
            // instead of toggling it closed on the hover-opened state.
            onClick={() => setOpenSubmenu(entry.id)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") {
                event.preventDefault();
                setOpenSubmenu(entry.id);
              } else if (event.key === "ArrowLeft") {
                event.preventDefault();
                setOpenSubmenu(null);
              }
            }}
            className={ROW_CLASS}
          >
            <span className="min-w-0 truncate">{entry.label}</span>
            <span
              aria-hidden
              className="shrink-0 font-mono text-[11px] text-content-muted"
            >
              ›
            </span>
          </button>
          {open && entry.submenu ? (
            <div
              data-canvas-context-submenu={entry.id}
              role="menu"
              aria-label={entry.label}
              className="absolute left-full top-0 z-40 ml-1 min-w-44 rounded-xl border border-stroke bg-surface p-1 shadow-raised"
            >
              {renderEntries(entry.submenu)}
            </div>
          ) : null}
        </div>
      );
    });

  return (
    <div
      ref={menuRef}
      data-canvas-context-menu
      {...(pagesMenu ? { "data-canvas-pages-menu": "" } : {})}
      role="menu"
      aria-label="Canvas actions"
      className="absolute z-30 min-w-48 rounded-xl border border-stroke bg-surface p-1 shadow-raised"
      style={{ left: x, top: y }}
    >
      {renderEntries(entries)}
    </div>
  );
}
