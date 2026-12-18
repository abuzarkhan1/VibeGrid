// Toolbar for the Design Canvas editor: tools, undo/redo, zoom controls
// (with a zoom menu for 100%, fit, selection fit and comment visibility),
// image insert, export, inspector/comments toggles and the layers panel
// toggle. Every icon-only button has a tooltip and an accessible name.

import { useEffect, useRef, useState } from "react";
import {
  AppWindow,
  ArrowDownCircle,
  CaseSensitive,
  Check,
  ChevronDown,
  CursorMagicSelection,
  ImagePlus,
  Maximize2,
  MessageSquare,
  MessageSquarePlus,
  Minus,
  PanelRight,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Square,
  Undo2,
} from "../../../../shared/ui/icons";
import type { CanvasTool } from "../../model/canvasShortcuts";
import { CANVAS_SHORTCUTS, formatShortcutKeys } from "../../model/canvasShortcuts";
import { CanvasZoomField } from "./CanvasZoomField";

interface CanvasToolbarProps {
  tool: CanvasTool;
  onTool(tool: CanvasTool): void;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel?: string | null;
  redoLabel?: string | null;
  onUndo(): void;
  onRedo(): void;
  zoom: number;
  onZoomChange(zoom: number): void;
  onZoomIn(): void;
  onZoomOut(): void;
  onZoomFit(): void;
  onZoom100?(): void;
  onZoomSelection?(): void;
  layersOpen: boolean;
  onToggleLayers(): void;
  inspectorOpen: boolean;
  onToggleInspector(): void;
  commentsOpen: boolean;
  onToggleComments(): void;
  commentsHidden?: boolean;
  onToggleCommentsHidden?(): void;
  unreadComments?: number;
  onInsertImage?(): void;
  onOpenExport?(): void;
  disabled?: boolean;
}

function shortcutKeys(action: string): string | undefined {
  return CANVAS_SHORTCUTS.find((entry) => entry.action === action)?.keys;
}

function shortcutLabel(action: string): string | undefined {
  const keys = shortcutKeys(action);
  return keys ? formatShortcutKeys(keys) : undefined;
}

function toolButtonLabel(label: string, action: string): string {
  const keys = shortcutLabel(action);
  return keys ? `${label} (${keys})` : label;
}

const TOOLS: Array<{
  tool: CanvasTool;
  label: string;
  action: string;
  icon: typeof Square;
  testId: string;
}> = [
  { tool: "select", label: "Select", action: "tool-select", icon: CursorMagicSelection, testId: "select" },
  { tool: "frame", label: "Frame", action: "tool-frame", icon: AppWindow, testId: "frame" },
  { tool: "rect", label: "Rectangle", action: "tool-rect", icon: Square, testId: "rect" },
  { tool: "text", label: "Text", action: "tool-text", icon: CaseSensitive, testId: "text" },
  { tool: "comment", label: "Comment", action: "tool-comment", icon: MessageSquarePlus, testId: "comment" },
];

const ICON_BUTTON_BASE = "grid size-7 place-items-center rounded-md disabled:opacity-35";
const ICON_BUTTON = `${ICON_BUTTON_BASE} text-content-muted hover:bg-content/10 hover:text-content`;
const ICON_BUTTON_ACTIVE = `${ICON_BUTTON_BASE} bg-accent/15 text-accent`;
const toggleClass = (active: boolean) => (active ? ICON_BUTTON_ACTIVE : ICON_BUTTON);

export function CanvasToolbar({
  tool,
  onTool,
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
  onUndo,
  onRedo,
  zoom,
  onZoomChange,
  onZoomIn,
  onZoomOut,
  onZoomFit,
  onZoom100,
  onZoomSelection,
  layersOpen,
  onToggleLayers,
  inspectorOpen,
  onToggleInspector,
  commentsOpen,
  onToggleComments,
  commentsHidden = false,
  onToggleCommentsHidden,
  unreadComments = 0,
  onInsertImage,
  onOpenExport,
  disabled = false,
}: CanvasToolbarProps) {
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const zoomMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!zoomMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const root = zoomMenuRef.current;
      if (root && event.target instanceof Node && root.contains(event.target)) return;
      setZoomMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setZoomMenuOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [zoomMenuOpen]);

  const commentsLabel =
    unreadComments > 0
      ? `Toggle comments (${unreadComments} unread)`
      : "Toggle comments";
  const undoKeys = shortcutLabel("undo");
  const redoKeys = shortcutLabel("redo");
  const menuItems: Array<
    | { separator: true; id: string }
    | {
        id: string;
        label: string;
        keys?: string;
        checked?: boolean;
        onSelect(): void;
      }
  > = [
    {
      id: "zoom-in",
      label: "Zoom in",
      keys: shortcutLabel("zoom-in") ?? "",
      onSelect: onZoomIn,
    },
    {
      id: "zoom-out",
      label: "Zoom out",
      keys: shortcutLabel("zoom-out") ?? "",
      onSelect: onZoomOut,
    },
    {
      id: "zoom-100",
      label: "Zoom to 100%",
      keys: shortcutLabel("zoom-100") ?? "",
      onSelect: onZoom100 ?? (() => onZoomChange(1)),
    },
    { separator: true, id: "sep-zoom" },
    {
      id: "zoom-fit",
      label: "Zoom to fit",
      keys: shortcutLabel("zoom-fit") ?? "",
      onSelect: onZoomFit,
    },
    ...(onZoomSelection
      ? [
          {
            id: "zoom-selection",
            label: "Zoom to selection",
            keys: shortcutLabel("zoom-selection") ?? "",
            onSelect: onZoomSelection,
          },
        ]
      : []),
    { separator: true, id: "sep-comments" },
    {
      id: "show-comments",
      label: "Show comments",
      keys: shortcutLabel("toggle-comments") ?? "",
      checked: !commentsHidden,
      onSelect: () => onToggleCommentsHidden?.(),
    },
  ];

  return (
    <div
      data-canvas-toolbar
      role="toolbar"
      aria-label="Canvas tools"
      className="pointer-events-auto flex max-w-full flex-wrap items-center gap-1 rounded-xl border border-stroke bg-surface/95 px-1.5 py-1.5 shadow-raised backdrop-blur"
    >
      <div className="flex items-center gap-0.5" role="group" aria-label="Tools">
        {TOOLS.map(({ tool: value, label, action, icon: Icon, testId }) => {
          const active = tool === value;
          return (
            <button
              key={value}
              type="button"
              data-canvas-tool={testId}
              title={toolButtonLabel(label, action)}
              aria-label={label}
              aria-pressed={active}
              disabled={disabled}
              onClick={() => onTool(value)}
              className={`grid size-7 place-items-center rounded-md disabled:opacity-40 ${
                active
                  ? "bg-accent/15 text-accent"
                  : "text-content-muted hover:bg-content/10 hover:text-content"
              }`}
            >
              <Icon className="size-3.5" strokeWidth={1.75} />
            </button>
          );
        })}
      </div>

      <span className="mx-1 h-4 w-px bg-stroke" aria-hidden />

      <div className="flex items-center gap-0.5" role="group" aria-label="History">
        <button
          type="button"
          data-canvas-undo
          title={
            undoLabel
              ? `Undo ${undoLabel}${undoKeys ? ` (${undoKeys})` : ""}`
              : `Undo${undoKeys ? ` (${undoKeys})` : ""}`
          }
          aria-label="Undo"
          disabled={disabled || !canUndo}
          onClick={onUndo}
          className={ICON_BUTTON}
        >
          <Undo2 className="size-3.5" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          data-canvas-redo
          title={
            redoLabel
              ? `Redo ${redoLabel}${redoKeys ? ` (${redoKeys})` : ""}`
              : `Redo${redoKeys ? ` (${redoKeys})` : ""}`
          }
          aria-label="Redo"
          disabled={disabled || !canRedo}
          onClick={onRedo}
          className={ICON_BUTTON}
        >
          <RefreshCw className="size-3.5" strokeWidth={1.75} />
        </button>
      </div>

      <span className="mx-1 h-4 w-px bg-stroke" aria-hidden />

      <div className="flex items-center gap-0.5" role="group" aria-label="Zoom">
        <button
          type="button"
          data-canvas-zoom-out
          title={`Zoom out${shortcutLabel("zoom-out") ? ` (${shortcutLabel("zoom-out")})` : ""}`}
          aria-label="Zoom out"
          disabled={disabled}
          onClick={onZoomOut}
          className={ICON_BUTTON}
        >
          <Minus className="size-3.5" strokeWidth={1.75} />
        </button>
        <CanvasZoomField zoom={zoom} onZoomChange={onZoomChange} disabled={disabled} />
        <button
          type="button"
          data-canvas-zoom-in
          title={`Zoom in${shortcutLabel("zoom-in") ? ` (${shortcutLabel("zoom-in")})` : ""}`}
          aria-label="Zoom in"
          disabled={disabled}
          onClick={onZoomIn}
          className={ICON_BUTTON}
        >
          <Plus className="size-3.5" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          data-canvas-zoom-fit
          title={`Zoom to fit${shortcutLabel("zoom-fit") ? ` (${shortcutLabel("zoom-fit")})` : ""}`}
          aria-label="Zoom to fit"
          disabled={disabled}
          onClick={onZoomFit}
          className={ICON_BUTTON}
        >
          <Maximize2 className="size-3.5" strokeWidth={1.75} />
        </button>
        <div ref={zoomMenuRef} className="relative">
          <button
            type="button"
            data-canvas-zoom-menu-toggle
            title="Zoom options"
            aria-label="Zoom options"
            aria-haspopup="menu"
            aria-expanded={zoomMenuOpen}
            disabled={disabled}
            onClick={() => setZoomMenuOpen((open) => !open)}
            className={`${toggleClass(zoomMenuOpen)} !w-5`}
          >
            <ChevronDown className="size-3" strokeWidth={2} />
          </button>
          {zoomMenuOpen ? (
            <div
              data-canvas-zoom-menu
              role="menu"
              aria-label="Zoom options"
              className="absolute bottom-full right-0 z-30 mb-2 w-52 rounded-xl border border-stroke bg-surface p-1 shadow-raised"
            >
              {menuItems.map((item) =>
                "separator" in item ? (
                  <div
                    key={item.id}
                    role="separator"
                    className="my-1 h-px bg-stroke"
                  />
                ) : (
                  <button
                    key={item.id}
                    type="button"
                    role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
                    aria-checked={item.checked === undefined ? undefined : item.checked}
                    data-canvas-zoom-action={item.id}
                    onClick={() => {
                      setZoomMenuOpen(false);
                      item.onSelect();
                    }}
                    className="flex h-8 w-full items-center justify-between gap-3 rounded-md px-2.5 text-left text-[12px] text-content hover:bg-content/8 focus-visible:bg-content/8 focus-visible:outline-none"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {item.checked === undefined ? null : (
                        <span className="grid size-3.5 shrink-0 place-items-center">
                          {item.checked ? (
                            <Check className="size-3 text-accent" strokeWidth={2} />
                          ) : null}
                        </span>
                      )}
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.keys ? (
                      <span className="shrink-0 font-mono text-[11px] text-content-muted">
                        {item.keys}
                      </span>
                    ) : null}
                  </button>
                ),
              )}
            </div>
          ) : null}
        </div>
      </div>

      <span className="min-w-0 flex-1" />

      <div className="flex items-center gap-0.5" role="group" aria-label="Canvas">
        <button
          type="button"
          data-canvas-insert-image
          title="Insert image"
          aria-label="Insert image"
          disabled={disabled || !onInsertImage}
          onClick={() => onInsertImage?.()}
          className={ICON_BUTTON}
        >
          <ImagePlus className="size-3.5" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          data-canvas-export-open
          title={`Export${shortcutLabel("export") ? ` (${shortcutLabel("export")})` : ""}`}
          aria-label="Export"
          disabled={!onOpenExport}
          onClick={() => onOpenExport?.()}
          className={ICON_BUTTON}
        >
          <ArrowDownCircle className="size-3.5" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          data-canvas-inspector-toggle
          title="Toggle inspector"
          aria-label="Toggle inspector"
          aria-pressed={inspectorOpen}
          onClick={onToggleInspector}
          className={toggleClass(inspectorOpen)}
        >
          <SlidersHorizontal className="size-3.5" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          data-canvas-comments-toggle
          title={commentsLabel}
          aria-label={commentsLabel}
          aria-pressed={commentsOpen}
          onClick={onToggleComments}
          className={`relative ${toggleClass(commentsOpen)}`}
        >
          <MessageSquare className="size-3.5" strokeWidth={1.75} />
          {unreadComments > 0 ? (
            <span
              data-canvas-comments-unread
              aria-hidden
              className="absolute -right-0.5 -top-0.5 min-w-3 rounded-full bg-accent/20 px-0.5 text-center text-[9px] font-semibold leading-3 text-accent"
            >
              {unreadComments > 9 ? "9+" : unreadComments}
            </span>
          ) : null}
        </button>
        <button
          type="button"
          data-canvas-layers-toggle
          title="Toggle layers panel"
          aria-label="Toggle layers panel"
          aria-pressed={layersOpen}
          onClick={onToggleLayers}
          className={toggleClass(layersOpen)}
        >
          <PanelRight className="size-3.5" strokeWidth={1.75} />
        </button>
      </div>
    </div>
  );
}
