import { useEffect, useRef, useState } from "react";
import {
  AppWindow,
  Search,
  ArrowDownCircle,
  CaseSensitive,
  Check,
  ChevronDown,
  CursorMagicSelection,
  GitBranch,
  Grid,
  HandGrab,
  ImagePlus,
  Keyboard,
  Layers,
  Maximize2,
  MessageSquare,
  MessageSquarePlus,
  Minus,
  Plus,
  Redo2,
  SlidersHorizontal,
  Square,
  Undo2,
} from "../../../../shared/ui/icons";
import type { CanvasTool } from "../../model/canvasShortcuts";
import { CANVAS_SHORTCUTS, formatShortcutKeys } from "../../model/canvasShortcuts";
import { CANVAS_FRAME_PRESETS, type CanvasFramePreset } from "./canvasFramePresets";
import { CanvasZoomField } from "./CanvasZoomField";
import type { CameraFrameListener } from "./useCanvasCamera";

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
  subscribeFrame?(listener: CameraFrameListener): () => void;
  layersOpen: boolean;
  onToggleLayers(): void;
  inspectorOpen: boolean;
  onToggleInspector(): void;
  commentsOpen: boolean;
  onToggleComments(): void;
  commentsHidden?: boolean;
  onToggleCommentsHidden?(): void;
  gridVisible?: boolean;
  onToggleGrid?(): void;
  onToggleUi?(): void;
  shortcutsOpen?: boolean;
  onStudio?():void;
  onReview?(): void;
  onToggleShortcuts?(): void;
  onCreatePresetFrame?(preset: Pick<CanvasFramePreset, "label" | "width" | "height">): void;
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
  {
    tool: "select",
    label: "Select",
    action: "tool-select",
    icon: CursorMagicSelection,
    testId: "select",
  },
  { tool: "hand", label: "Hand", action: "tool-hand", icon: HandGrab, testId: "hand" },
  { tool: "frame", label: "Frame", action: "tool-frame", icon: AppWindow, testId: "frame" },
  { tool: "rect", label: "Rectangle", action: "tool-rect", icon: Square, testId: "rect" },
  { tool: "text", label: "Text", action: "tool-text", icon: CaseSensitive, testId: "text" },
  {
    tool: "comment",
    label: "Comment",
    action: "tool-comment",
    icon: MessageSquarePlus,
    testId: "comment",
  },
];

const ZOOM_PRESETS = [0.5, 1, 2] as const;

const CAPSULE_CLASS =
  "pointer-events-auto flex items-center gap-0.5 rounded-2xl border border-[color:var(--canvas-chrome-border)] bg-[var(--canvas-chrome-bg)] p-1 shadow-[var(--canvas-chrome-shadow)] backdrop-blur-md";
const ICON_BUTTON_BASE =
  "relative grid size-8 place-items-center rounded-[11px] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[var(--canvas-accent)] disabled:opacity-35";
const ICON_BUTTON = `${ICON_BUTTON_BASE} text-content-muted hover:bg-content/10 hover:text-content`;
const ICON_BUTTON_ACTIVE = `${ICON_BUTTON_BASE} bg-[color:var(--canvas-accent)]/14 text-[color:var(--canvas-accent)]`;
const toggleClass = (active: boolean) => (active ? ICON_BUTTON_ACTIVE : ICON_BUTTON);

function ActiveDot() {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute bottom-[3px] left-1/2 size-1 -translate-x-1/2 rounded-full bg-[var(--canvas-accent)]"
    />
  );
}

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
  subscribeFrame,
  layersOpen,
  onToggleLayers,
  inspectorOpen,
  onToggleInspector,
  commentsOpen,
  onToggleComments,
  commentsHidden = false,
  onToggleCommentsHidden,
  gridVisible = true,
  onToggleGrid,
  onToggleUi,
  shortcutsOpen = false,
  onStudio,
  onReview,
  onToggleShortcuts,
  onCreatePresetFrame,
  unreadComments = 0,
  onInsertImage,
  onOpenExport,
  disabled = false,
}: CanvasToolbarProps) {
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const zoomMenuRef = useRef<HTMLDivElement>(null);
  const presetsMenuRef = useRef<HTMLDivElement>(null);
  const zoomDotRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!subscribeFrame) return;
    let lastZoom: number | null = null;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = subscribeFrame((camera) => {
      const changed = lastZoom !== null && Math.abs(camera.zoom - lastZoom) > 0.0005;
      lastZoom = camera.zoom;
      if (!changed) return;
      const dot = zoomDotRef.current;
      if (dot) dot.dataset.canvasZoomActive = "";
      if (idleTimer !== null) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        idleTimer = null;
        const current = zoomDotRef.current;
        if (current) delete current.dataset.canvasZoomActive;
      }, 260);
    });
    return () => {
      unsubscribe();
      if (idleTimer !== null) clearTimeout(idleTimer);
    };
  }, [subscribeFrame]);

  useEffect(() => {
    if (!disabled) return;
    setZoomMenuOpen(false);
    setPresetsOpen(false);
  }, [disabled]);

  useEffect(() => {
    if (disabled || (!zoomMenuOpen && !presetsOpen)) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node) {
        if (zoomMenuRef.current?.contains(target)) return;
        if (presetsMenuRef.current?.contains(target)) return;
      }
      setZoomMenuOpen(false);
      setPresetsOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const group = zoomMenuOpen ? zoomMenuRef.current : presetsMenuRef.current;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        group?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.focus();
        setZoomMenuOpen(false);
        setPresetsOpen(false);
        return;
      }
      if (!group || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      const items = Array.from(
        group.querySelectorAll<HTMLButtonElement>('[role="menu"] button:not(:disabled)'),
      );
      if (!items.length) return;
      event.preventDefault();
      event.stopPropagation();
      const index = items.findIndex((item) => item === document.activeElement);
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? items.length - 1
            : event.key === "ArrowDown"
              ? (index + 1) % items.length
              : index <= 0
                ? items.length - 1
                : index - 1;
      items[next].focus();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [zoomMenuOpen, presetsOpen, disabled]);

  const commentsLabel =
    unreadComments > 0 ? `Toggle comments (${unreadComments} unread)` : "Toggle comments";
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
    { separator: true, id: "sep-view" },
    ...(onToggleGrid
      ? [
          {
            id: "show-grid",
            label: "Show dot grid",
            checked: gridVisible,
            onSelect: onToggleGrid,
          },
        ]
      : []),
    {
      id: "show-comments",
      label: "Show comments",
      keys: shortcutLabel("toggle-comments") ?? "",
      checked: !commentsHidden,
      onSelect: () => onToggleCommentsHidden?.(),
    },
    ...(onToggleUi
      ? [
          {
            id: "toggle-ui",
            label: "Hide UI",
            keys: shortcutLabel("toggle-ui") ?? "",
            onSelect: onToggleUi,
          },
        ]
      : []),
  ];

  return (
    <div
      data-canvas-toolbar
      data-canvas-chrome-bottom
      role="toolbar"
      aria-label="Canvas tools"
      className="pointer-events-none absolute inset-2.5 z-20 flex flex-col justify-between gap-2 transition-opacity duration-150"
    >
      <div
        data-canvas-utilities
        className="flex items-start justify-between gap-1"
      >
        <div className={CAPSULE_CLASS} role="group" aria-label="History">
          {onStudio&&<button type="button" title="Canvas tools (⌘/Ctrl + K)" aria-label="Canvas tools" onClick={onStudio} className={ICON_BUTTON}><Search className="size-4" strokeWidth={1.75}/></button>}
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
            <Undo2 className="size-4" strokeWidth={1.75} />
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
            <Redo2 className="size-4" strokeWidth={1.75} />
          </button>
        </div>

        <div className={CAPSULE_CLASS} role="group" aria-label="Canvas">
          <button
            type="button"
            data-canvas-insert-image
            title="Insert image"
            aria-label="Insert image"
            disabled={disabled || !onInsertImage}
            onClick={() => onInsertImage?.()}
            className={ICON_BUTTON}
          >
            <ImagePlus className="size-4" strokeWidth={1.75} />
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
            <ArrowDownCircle className="size-4" strokeWidth={1.75} />
          </button>
          <span className="mx-0.5 h-4 w-px bg-stroke" aria-hidden />
          <button
            type="button"
            data-canvas-layers-toggle
            title="Toggle layers panel"
            aria-label="Toggle layers panel"
            aria-pressed={layersOpen}
            onClick={onToggleLayers}
            className={toggleClass(layersOpen)}
          >
            <Layers className="size-4" strokeWidth={1.75} />
            {layersOpen ? <ActiveDot /> : null}
          </button>
          <button
            type="button"
            data-canvas-comments-toggle
            title={commentsLabel}
            aria-label={commentsLabel}
            aria-pressed={commentsOpen}
            onClick={onToggleComments}
            className={toggleClass(commentsOpen)}
          >
            <MessageSquare className="size-4" strokeWidth={1.75} />
            {commentsOpen ? <ActiveDot /> : null}
            {unreadComments > 0 ? (
              <span
                data-canvas-comments-unread
                aria-hidden
                className="absolute -right-0.5 -top-0.5 min-w-3.5 rounded-full bg-[var(--canvas-accent)] px-1 text-center text-[9px] font-semibold leading-3.5 text-accent-foreground"
              >
                {unreadComments > 9 ? "9+" : unreadComments}
              </span>
            ) : null}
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
            <SlidersHorizontal className="size-4" strokeWidth={1.75} />
            {inspectorOpen ? <ActiveDot /> : null}
          </button>
          {onReview && (
            <button
              type="button"
              aria-label="States & flows"
              title="States & flows (Shift+S)"
              className={toggleClass(false)}
              onClick={onReview}
            >
              <GitBranch className="size-4" strokeWidth={1.75} />
            </button>
          )}
          {onToggleShortcuts ? (
            <button
              type="button"
              data-canvas-shortcuts-toggle
              title="Keyboard shortcuts (?)"
              aria-label="Keyboard shortcuts"
              aria-pressed={shortcutsOpen}
              onClick={onToggleShortcuts}
              className={toggleClass(shortcutsOpen)}
            >
              <Keyboard className="size-4" strokeWidth={1.75} />
              {shortcutsOpen ? <ActiveDot /> : null}
            </button>
          ) : null}
        </div>
      </div>

      <div
        data-canvas-navigation
        className="flex flex-wrap items-center justify-center gap-2 @min-[510px]/stage:justify-between"
      >
        <div data-canvas-tool-dock className={`${CAPSULE_CLASS} `}>
          <div
            className="flex items-center gap-0.5"
            role="group"
            aria-label="Tools"
          >
            {TOOLS.map(({ tool: value, label, action, icon: Icon, testId }) => {
              const active = tool === value;
              if (value === "frame" && onCreatePresetFrame && !disabled) {
                return (
                  <div
                    key={value}
                    ref={presetsMenuRef}
                    className="relative flex items-center"
                  >
                    <button
                      type="button"
                      data-canvas-tool={testId}
                      title={toolButtonLabel(label, action)}
                      aria-label={label}
                      aria-pressed={active}
                      disabled={disabled}
                      onClick={() => {
                        setPresetsOpen(false);
                        onTool(value);
                      }}
                      className={
                        active
                          ? `${ICON_BUTTON_BASE} bg-accent text-accent-foreground`
                          : ICON_BUTTON
                      }
                    >
                      <Icon className="size-4" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      data-canvas-frame-presets-toggle
                      title="Frame presets"
                      aria-label="Frame presets"
                      aria-haspopup="menu"
                      aria-expanded={presetsOpen}
                      disabled={disabled}
                      onClick={() => {
                        setZoomMenuOpen(false);
                        setPresetsOpen((open) => !open);
                      }}
                      className={`grid h-8 w-4 place-items-center rounded-lg transition-colors duration-150 ${
                        presetsOpen
                          ? "bg-[color:var(--canvas-accent)]/14 text-[color:var(--canvas-accent)]"
                          : "text-content-muted hover:bg-content/10 hover:text-content"
                      }`}
                    >
                      <ChevronDown className="size-2.5" strokeWidth={2.25} />
                    </button>
                    {presetsOpen ? (
                      <div
                        data-canvas-frame-presets-menu
                        role="menu"
                        aria-label="Frame presets"
                        className="absolute max-h-[var(--canvas-menu-height)] overflow-y-auto bottom-full left-0 z-30 mb-2.5 w-52 rounded-2xl border border-[color:var(--canvas-chrome-border)] bg-[var(--canvas-chrome-bg)] p-1.5 shadow-[var(--canvas-chrome-shadow)] backdrop-blur-md"
                      >
                        <div className="flex items-center gap-1.5 px-2 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-content-muted">
                          <span
                            aria-hidden
                            className="size-1.5 rounded-full bg-[var(--canvas-accent)]"
                          />
                          <span>Quick frames</span>
                        </div>
                        {CANVAS_FRAME_PRESETS.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            role="menuitem"
                            data-canvas-frame-preset={preset.id}
                            onClick={() => {
                              setPresetsOpen(false);
                              onCreatePresetFrame(preset);
                            }}
                            className="flex h-7 w-full items-center justify-between gap-2 rounded-lg px-2 text-left text-[12px] text-content transition-colors hover:bg-content/8 focus-visible:bg-content/8 focus-visible:outline-none"
                          >
                            <span className="truncate font-medium">
                              {preset.label}
                            </span>
                            <span className="shrink-0 font-mono text-[10px] tabular-nums text-content-muted">
                              {preset.width} × {preset.height}
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              }
              return (
                <button
                  key={value}
                  type="button"
                  data-canvas-tool={testId}
                  title={toolButtonLabel(label, action)}
                  aria-label={label}
                  aria-pressed={active}
                  disabled={disabled && value !== "select" && value !== "hand"}
                  onClick={() => onTool(value)}
                  className={
                    active
                      ? `${ICON_BUTTON_BASE} bg-accent text-accent-foreground`
                      : ICON_BUTTON
                  }
                >
                  <Icon className="size-4" strokeWidth={1.75} />
                </button>
              );
            })}
          </div>
        </div>
        <div
          data-canvas-zoom-hud
          role="group"
          aria-label="Zoom"
          className={`${CAPSULE_CLASS} gap-0.5 justify-self-end`}
        >
          <span
            ref={zoomDotRef}
            data-canvas-zoom-dot
            aria-hidden
            className="ml-1 mr-0.5 size-1.5 shrink-0 rounded-full bg-content/25 transition-colors duration-150 data-[canvas-zoom-active]:bg-[var(--canvas-accent)]"
          />
          <button
            type="button"
            data-canvas-zoom-out
            title={`Zoom out${shortcutLabel("zoom-out") ? ` (${shortcutLabel("zoom-out")})` : ""}`}
            aria-label="Zoom out"
            onClick={onZoomOut}
            className={ICON_BUTTON}
          >
            <Minus className="size-4" strokeWidth={1.75} />
          </button>
          <CanvasZoomField
            zoom={zoom}
            onZoomChange={onZoomChange}
            subscribeFrame={subscribeFrame}
          />
          <button
            type="button"
            data-canvas-zoom-in
            title={`Zoom in${shortcutLabel("zoom-in") ? ` (${shortcutLabel("zoom-in")})` : ""}`}
            aria-label="Zoom in"
            onClick={onZoomIn}
            className={ICON_BUTTON}
          >
            <Plus className="size-4" strokeWidth={1.75} />
          </button>
          <span className="mx-0.5 h-3.5 w-px bg-stroke" aria-hidden />
          <button
            type="button"
            data-canvas-zoom-fit
            title={`Zoom to fit${shortcutLabel("zoom-fit") ? ` (${shortcutLabel("zoom-fit")})` : ""}`}
            aria-label="Zoom to fit"
            onClick={onZoomFit}
            className={ICON_BUTTON}
          >
            <Maximize2 className="size-4" strokeWidth={1.75} />
          </button>
          {onToggleGrid ? (
            <button
              type="button"
              data-canvas-grid-toggle
              title={gridVisible ? "Hide dot grid" : "Show dot grid"}
              aria-label={gridVisible ? "Hide dot grid" : "Show dot grid"}
              aria-pressed={gridVisible}
              onClick={onToggleGrid}
              className={toggleClass(gridVisible)}
            >
              <Grid className="size-4" strokeWidth={1.75} />
            </button>
          ) : null}
          <div ref={zoomMenuRef} className="relative">
            <button
              type="button"
              data-canvas-zoom-menu-toggle
              title="Zoom options"
              aria-label="Zoom options"
              aria-haspopup="menu"
              aria-expanded={zoomMenuOpen}
              onClick={() => {
                setPresetsOpen(false);
                setZoomMenuOpen((open) => !open);
              }}
              className={`${toggleClass(zoomMenuOpen)} !w-5`}
            >
              <ChevronDown className="size-3" strokeWidth={2} />
            </button>
            {zoomMenuOpen ? (
              <div
                data-canvas-zoom-menu
                role="menu"
                aria-label="Zoom options"
                className="absolute max-h-[var(--canvas-menu-height)] overflow-y-auto bottom-full right-0 z-30 mb-2.5 w-56 rounded-2xl border border-[color:var(--canvas-chrome-border)] bg-[var(--canvas-chrome-bg)] p-1.5 shadow-[var(--canvas-chrome-shadow)] backdrop-blur-md"
              >
                <div className="mb-1.5 grid grid-cols-3 gap-1 border-b border-stroke pb-1.5">
                  {ZOOM_PRESETS.map((preset) => {
                    const active = Math.abs(zoom - preset) < 0.02;
                    return (
                      <button
                        key={preset}
                        type="button"
                        role="menuitem"
                        data-canvas-zoom-preset={Math.round(preset * 100)}
                        onClick={() => {
                          setZoomMenuOpen(false);
                          onZoomChange(preset);
                        }}
                        className={`h-6 rounded-lg text-[11px] font-medium tabular-nums transition-colors ${
                          active
                            ? "bg-[color:var(--canvas-accent)]/14 text-[color:var(--canvas-accent)]"
                            : "bg-content/5 text-content-muted hover:bg-content/10 hover:text-content"
                        }`}
                      >
                        {`${Math.round(preset * 100)}%`}
                      </button>
                    );
                  })}
                </div>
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
                      role={
                        item.checked === undefined
                          ? "menuitem"
                          : "menuitemcheckbox"
                      }
                      aria-checked={
                        item.checked === undefined ? undefined : item.checked
                      }
                      data-canvas-zoom-action={item.id}
                      onClick={() => {
                        setZoomMenuOpen(false);
                        item.onSelect();
                      }}
                      className="flex h-7 w-full items-center justify-between gap-3 rounded-lg px-2 text-left text-[12px] text-content transition-colors hover:bg-content/8 focus-visible:bg-content/8 focus-visible:outline-none"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {item.checked === undefined ? null : (
                          <span className="grid size-3.5 shrink-0 place-items-center">
                            {item.checked ? (
                              <Check
                                className="size-3 text-[color:var(--canvas-accent)]"
                                strokeWidth={2.25}
                              />
                            ) : null}
                          </span>
                        )}
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.keys ? (
                        <span className="shrink-0 font-mono text-[10px] text-content-muted">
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
      </div>
    </div>
  );
}
