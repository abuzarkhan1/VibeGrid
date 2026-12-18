// Pages list above the layer tree: pages with their icons, page colors and
// dividers in one ordered run. Pages support selection, inline rename
// (double-click / F2), icon picking, drag and Alt+Arrow reordering, a
// context menu (Rename, Add divider, Delete page) and a resizable height.

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Plus } from "../../../../shared/ui/icons";
import { newCanvasId } from "../../model/canvasIds";
import {
  CANVAS_MAX_PAGE_DIVIDERS,
  canvasPageList,
} from "../../model/canvasPages";
import type {
  CanvasPage,
  CanvasPageOperation,
  CanvasWork,
} from "../../model/types";
import { CANVAS_LIMITS } from "../../model/types";
import {
  CANVAS_PAGE_ICON_OPTIONS,
  CanvasPageGlyph,
} from "../canvasPageIcons";
import { CanvasContextMenu, type CanvasContextMenuEntry } from "./CanvasContextMenu";
import { useActiveAgentPages } from "../../model/canvasActivity";
import { CanvasAgentPageIndicator } from "./CanvasAgentActivity";

const DEFAULT_HEIGHT = 224;
const MIN_HEIGHT = 96;
const MAX_HEIGHT = 520;

export function CanvasPagesSection({
  work,
  pageId,
  readOnly = false,
  onChange,
  onSelectPage,
}: {
  work: CanvasWork;
  pageId: string;
  readOnly?: boolean;
  onChange(operation: CanvasPageOperation): void | Promise<void>;
  onSelectPage(pageId: string): void;
}) {
  const items = useMemo(() => canvasPageList(work), [work]);
  const activePages = useActiveAgentPages(work.id);
  const [height, setHeight] = useState(DEFAULT_HEIGHT);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    itemId: string;
    kind: "page" | "divider";
  } | null>(null);
  const [iconPicker, setIconPicker] = useState<{
    pageId: string;
    x: number;
    y: number;
  } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<CanvasPage | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const renameRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<string | null>(null);
  const resizeRef = useRef<{ startY: number; startHeight: number } | null>(null);

  const dividerCount = work.dividers?.length ?? 0;
  const canAddPage = !readOnly && work.pages.length < CANVAS_LIMITS.pagesPerWork;
  const canAddDivider = !readOnly && dividerCount < CANVAS_MAX_PAGE_DIVIDERS;
  const canDeletePage = !readOnly && work.pages.length > 1;

  useEffect(() => {
    if (renamingId) {
      const input = renameRef.current;
      if (input) {
        input.focus();
        input.select();
      }
    }
  }, [renamingId]);

  useEffect(() => {
    if (!menu && !iconPicker) return;
    const onPointerDown = (event: PointerEvent) => {
      const root = rootRef.current;
      if (root && event.target instanceof Node && root.contains(event.target)) {
        const target = event.target as HTMLElement;
        if (
          target.closest?.(
            "[data-canvas-pages-menu], [data-canvas-page-icon-picker], [data-canvas-page-icon-button]",
          )
        )
          return;
      }
      setMenu(null);
      setIconPicker(null);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenu(null);
        setIconPicker(null);
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [menu, iconPicker]);

  const startRename = (page: CanvasPage) => {
    if (readOnly) return;
    setMenu(null);
    setRenameDraft(page.title || "");
    setRenamingId(page.id);
  };

  const commitRename = () => {
    const id = renamingId;
    const title = renameDraft.trim();
    setRenamingId(null);
    if (!id || !title) return;
    const current = work.pages.find((page) => page.id === id);
    if (!current || current.title === title) return;
    void onChange({ op: "rename", pageId: id, title });
  };

  const addPage = () => {
    if (!canAddPage) return;
    const id = newCanvasId("page");
    const page: CanvasPage = {
      id,
      title: `Page ${work.pages.length + 1}`,
      viewport: { x: 0, y: 0, zoom: 1 },
      frames: [],
      comments: [],
    };
    void onChange({ op: "add", page });
    onSelectPage(id);
  };

  const afterItemId = (id: string): string | null => {
    const index = items.findIndex((item) => item.id === id);
    return index >= 0 ? (items[index + 1]?.id ?? null) : null;
  };

  const addDividerBelow = (id: string) => {
    if (!canAddDivider) return;
    void onChange({
      op: "add_divider",
      id: newCanvasId("divider"),
      beforePageId: afterItemId(id),
    });
  };

  const moveItem = (id: string, beforeId: string | null) => {
    if (readOnly) return;
    if (id === beforeId || afterItemId(id) === beforeId) return;
    void onChange({ op: "move", id, beforePageId: beforeId });
  };

  const moveStep = (id: string, direction: -1 | 1) => {
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) return;
    if (direction < 0) {
      if (index === 0) return;
      moveItem(id, items[index - 1].id);
      return;
    }
    const target = index + 2;
    if (index === items.length - 1) return;
    moveItem(id, target < items.length ? items[target].id : null);
  };

  const removePage = (page: CanvasPage) => {
    setConfirmDelete(null);
    if (!canDeletePage) return;
    const index = work.pages.findIndex((item) => item.id === page.id);
    const neighbour = work.pages[index + 1] ?? work.pages[index - 1];
    void onChange({ op: "delete", pageId: page.id });
    if (page.id === pageId && neighbour) onSelectPage(neighbour.id);
  };

  const openMenu = (
    event: MouseEvent,
    itemId: string,
    kind: "page" | "divider",
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const root = rootRef.current;
    const rect = root?.getBoundingClientRect();
    setIconPicker(null);
    setMenu({
      x: event.clientX - (rect?.left ?? 0),
      y: event.clientY - (rect?.top ?? 0),
      itemId,
      kind,
    });
  };

  const openIconPicker = (event: MouseEvent, targetPageId: string) => {
    event.preventDefault();
    event.stopPropagation();
    if (readOnly) return;
    const root = rootRef.current;
    const rect = root?.getBoundingClientRect();
    const targetRect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu(null);
    setIconPicker({
      pageId: targetPageId,
      x: Math.max(4, targetRect.left - (rect?.left ?? 0)),
      y: targetRect.bottom - (rect?.top ?? 0) + 4,
    });
  };

  const menuEntries = (): CanvasContextMenuEntry[] => {
    if (!menu) return [];
    if (menu.kind === "divider") {
      return [
        {
          id: "duplicate-divider",
          label: "Duplicate divider",
          disabled: !canAddDivider,
          onSelect: () => addDividerBelow(menu.itemId),
        },
        {
          id: "delete-divider",
          label: "Delete divider",
          disabled: readOnly,
          onSelect: () => void onChange({ op: "delete_divider", id: menu.itemId }),
        },
      ];
    }
    const page = work.pages.find((item) => item.id === menu.itemId);
    if (!page) return [];
    return [
      {
        id: "rename",
        label: "Rename",
        disabled: readOnly,
        onSelect: () => startRename(page),
      },
      {
        id: "add-divider",
        label: "Add divider",
        disabled: !canAddDivider,
        onSelect: () => addDividerBelow(page.id),
      },
      { separator: true, id: "sep-delete" },
      {
        id: "delete",
        label: "Delete page",
        disabled: !canDeletePage,
        onSelect: () => setConfirmDelete(page),
      },
    ];
  };

  const onRowKeyDown = (
    event: KeyboardEvent<HTMLElement>,
    itemId: string,
    page?: CanvasPage,
  ) => {
    if (event.key === "F2" && page) {
      event.preventDefault();
      startRename(page);
      return;
    }
    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      event.stopPropagation();
      moveStep(itemId, event.key === "ArrowUp" ? -1 : 1);
    }
  };

  const onDragStart = (event: DragEvent<HTMLElement>, itemId: string) => {
    if (readOnly || renamingId) {
      event.preventDefault();
      return;
    }
    dragRef.current = itemId;
    setDraggingId(itemId);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", itemId);
  };
  const onDragOver = (event: DragEvent<HTMLElement>, itemId: string) => {
    if (!dragRef.current) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dropTargetId !== itemId) setDropTargetId(itemId);
  };
  const onDrop = (event: DragEvent<HTMLElement>, itemId: string) => {
    event.preventDefault();
    const moving = dragRef.current;
    dragRef.current = null;
    setDraggingId(null);
    setDropTargetId(null);
    if (!moving || moving === itemId) return;
    moveItem(moving, itemId);
  };
  const onDragEnd = () => {
    dragRef.current = null;
    setDraggingId(null);
    setDropTargetId(null);
  };

  const onResizeDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    resizeRef.current = { startY: event.clientY, startHeight: height };
  };
  const onResizeMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = resizeRef.current;
    if (!drag) return;
    const next = Math.min(
      MAX_HEIGHT,
      Math.max(MIN_HEIGHT, drag.startHeight + event.clientY - drag.startY),
    );
    setHeight(next);
  };
  const onResizeUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!resizeRef.current) return;
    resizeRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  const autoHeight = items.length <= 1;

  return (
    <div
      ref={rootRef}
      data-canvas-pages-section
      className="relative flex shrink-0 flex-col border-b border-stroke"
    >
      <header className="flex h-8 shrink-0 items-center gap-1 px-2">
        <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-content-muted">
          Pages
        </span>
        <button
          type="button"
          data-canvas-page-add
          title="Add page"
          aria-label="Add page"
          disabled={!canAddPage}
          onClick={addPage}
          className="grid size-6 shrink-0 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content disabled:opacity-40"
        >
          <Plus className="size-3.5" strokeWidth={1.75} />
        </button>
      </header>

      <div
        role="group"
        aria-label="Pages"
        className={`flex min-h-0 flex-col overflow-y-auto px-1 pb-1 ${
          autoHeight ? "" : "shrink-0"
        }`}
        style={autoHeight ? undefined : { height }}
      >
        {items.map((item) => {
          if (item.kind === "divider") {
            return (
              <div
                key={item.id}
                data-canvas-page-divider={item.id}
                role="separator"
                aria-label="Divider"
                tabIndex={0}
                draggable={!readOnly}
                onDragStart={(event) => onDragStart(event, item.id)}
                onDragOver={(event) => onDragOver(event, item.id)}
                onDrop={(event) => onDrop(event, item.id)}
                onDragEnd={onDragEnd}
                onContextMenu={(event) => openMenu(event, item.id, "divider")}
                onKeyDown={(event) => onRowKeyDown(event, item.id)}
                className={`group/divider flex h-4 shrink-0 cursor-grab items-center gap-1 rounded px-1 outline-none focus-visible:ring-1 focus-visible:ring-accent ${
                  dropTargetId === item.id ? "bg-accent/15" : ""
                }`}
              >
                <span className="h-px min-w-0 flex-1 bg-stroke" aria-hidden />
              </div>
            );
          }
          const page = item.page;
          const selected = page.id === pageId;
          const renaming = renamingId === page.id;
          const otherPageActive = !selected && activePages.has(page.id);
          const trailing = (
            <>
              {page.color ? (
                <span
                  data-canvas-page-color-swatch={page.color}
                  title={page.color}
                  aria-hidden
                  className="size-2.5 shrink-0 rounded-full border border-stroke"
                  style={{ backgroundColor: page.color }}
                />
              ) : null}
              {otherPageActive ? (
                <CanvasAgentPageIndicator scope="otherPage" />
              ) : null}
            </>
          );
          const rowClass =
            "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md pl-7 pr-1.5 text-left text-[12px] outline-none focus-visible:ring-1 focus-visible:ring-accent";
          return (
            <div
              key={page.id}
              data-canvas-page-item={page.id}
              className={`relative flex h-8 shrink-0 items-center rounded-md ${
                selected
                  ? "bg-content/10 text-content"
                  : "text-content-muted hover:bg-content/8 hover:text-content"
              } ${draggingId === page.id ? "opacity-50" : ""} ${
                dropTargetId === page.id ? "ring-1 ring-accent" : ""
              }`}
            >
              {renaming ? (
                <div
                  data-canvas-page-row={page.id}
                  data-canvas-page-selected={selected ? "" : undefined}
                  className={rowClass}
                >
                  <input
                    ref={renameRef}
                    data-canvas-page-rename-input
                    value={renameDraft}
                    maxLength={120}
                    onChange={(event) => setRenameDraft(event.target.value)}
                    onClick={(event) => event.stopPropagation()}
                    onBlur={commitRename}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        commitRename();
                      } else if (event.key === "Escape") {
                        event.preventDefault();
                        event.stopPropagation();
                        setRenamingId(null);
                      }
                    }}
                    aria-label="Page title"
                    className="h-6 min-w-0 flex-1 rounded border border-stroke bg-transparent px-1 text-[12px] text-content outline-none focus-visible:border-accent"
                  />
                  {trailing}
                </div>
              ) : (
                <button
                  type="button"
                  data-canvas-page-row={page.id}
                  data-canvas-page-selected={selected ? "" : undefined}
                  aria-current={selected ? "page" : undefined}
                  draggable={!readOnly}
                  onDragStart={(event) => onDragStart(event, page.id)}
                  onDragOver={(event) => onDragOver(event, page.id)}
                  onDrop={(event) => onDrop(event, page.id)}
                  onDragEnd={onDragEnd}
                  onClick={() => onSelectPage(page.id)}
                  onDoubleClick={() => startRename(page)}
                  onContextMenu={(event) => openMenu(event, page.id, "page")}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onSelectPage(page.id);
                      return;
                    }
                    onRowKeyDown(event, page.id, page);
                  }}
                  className={rowClass}
                >
                  <span className="min-w-0 flex-1 truncate">
                    {page.title || "Untitled page"}
                  </span>
                  {trailing}
                </button>
              )}
              <button
                type="button"
                data-canvas-page-icon-button={page.id}
                title="Page icon"
                aria-label={`Page icon for ${page.title || "Untitled page"}`}
                disabled={readOnly}
                onClick={(event) => {
                  event.stopPropagation();
                  openIconPicker(event, page.id);
                }}
                className="absolute left-1 grid size-5 shrink-0 place-items-center rounded text-content-muted hover:bg-content/10 hover:text-content disabled:cursor-default"
              >
                <CanvasPageGlyph icon={page.icon} className="size-3.5" />
              </button>
            </div>
          );
        })}
      </div>

      {!autoHeight ? (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize pages list"
          aria-valuenow={height}
          aria-valuemin={MIN_HEIGHT}
          aria-valuemax={MAX_HEIGHT}
          data-canvas-pages-resizer
          onPointerDown={onResizeDown}
          onPointerMove={onResizeMove}
          onPointerUp={onResizeUp}
          onPointerCancel={onResizeUp}
          className="h-1.5 shrink-0 cursor-row-resize touch-none"
        />
      ) : null}

      {menu ? (
        <CanvasContextMenu
          x={menu.x}
          y={menu.y}
          entries={menuEntries()}
          onClose={() => setMenu(null)}
          pagesMenu
        />
      ) : null}

      {iconPicker ? (
        <div
          data-canvas-page-icon-picker
          role="menu"
          aria-label="Page icon"
          className="absolute z-40 w-44 rounded-xl border border-stroke bg-surface p-1 shadow-raised"
          style={{ left: iconPicker.x, top: iconPicker.y }}
        >
          <div className="grid grid-cols-4 gap-0.5">
            {CANVAS_PAGE_ICON_OPTIONS.map(({ icon, label }) => {
              const current =
                work.pages.find((page) => page.id === iconPicker.pageId)
                  ?.icon === icon;
              return (
                <button
                  key={icon}
                  type="button"
                  role="menuitemradio"
                  aria-checked={current}
                  aria-label={label}
                  title={label}
                  data-canvas-page-icon-option={icon}
                  onClick={() => {
                    setIconPicker(null);
                    void onChange({
                      op: "set_icon",
                      pageId: iconPicker.pageId,
                      icon,
                    });
                  }}
                  className={`grid size-9 place-items-center rounded-md ${
                    current
                      ? "bg-content/10 text-content"
                      : "text-content-muted hover:bg-content/8 hover:text-content"
                  }`}
                >
                  <CanvasPageGlyph icon={icon} className="size-4" />
                </button>
              );
            })}
          </div>
          <div role="separator" className="my-1 h-px bg-stroke" />
          <button
            type="button"
            role="menuitem"
            data-canvas-page-icon-option="default"
            onClick={() => {
              setIconPicker(null);
              void onChange({
                op: "set_icon",
                pageId: iconPicker.pageId,
                icon: null,
              });
            }}
            className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] text-content hover:bg-content/8"
          >
            <CanvasPageGlyph icon={undefined} className="size-3.5" />
            Default icon
          </button>
        </div>
      ) : null}

      {confirmDelete ? (
        <div
          data-canvas-page-delete-backdrop
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setConfirmDelete(null);
          }}
        >
          <div
            data-canvas-page-delete-dialog
            role="dialog"
            aria-modal="true"
            aria-label="Delete page"
            className="flex w-[340px] max-w-full flex-col gap-3 rounded-xl border border-stroke bg-surface p-4 text-content shadow-raised"
          >
            <div className="text-[13px] font-semibold">
              Delete page “{confirmDelete.title || "Untitled page"}”?
            </div>
            <p className="text-[12px] text-content-muted">
              Its frames, layers and comments will be removed. This cannot be
              undone.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                data-canvas-page-delete-cancel
                onClick={() => setConfirmDelete(null)}
                className="h-7 rounded-md border border-stroke px-2.5 text-[12px] text-content hover:bg-content/10"
              >
                Cancel
              </button>
              <button
                type="button"
                data-canvas-page-delete-confirm
                onClick={() => removePage(confirmDelete)}
                className="h-7 rounded-md bg-state-danger/15 px-2.5 text-[12px] font-medium text-state-danger hover:bg-state-danger/25"
              >
                Delete page
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
