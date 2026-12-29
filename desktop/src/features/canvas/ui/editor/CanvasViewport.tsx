import {
  useEffect,
  useLayoutEffect,
  useState,
  useRef,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Monitor,
  SmartPhone,
  Sparkles,
  Square,
} from "../../../../shared/ui/icons";
import type { CanvasSelection } from "../../model/canvasSelection";
import type { CanvasCamera } from "../../model/canvasCamera";
import {
  richTextFormatAt,
  richTextRangeState,
  type RichTextFormatKey,
} from "../../model/canvasRichText";
import type { CanvasPage, DesignFrame } from "../../model/types";
import type { CanvasTool } from "../../model/canvasShortcuts";
import { CanvasAgentOutlines } from "./CanvasAgentActivity";
import type { CanvasRenderer } from "./canvasRenderer";
import { CanvasFrameView } from "./CanvasFrameView";
import {
  CanvasOverlay,
  type OverlayLayerRect,
  type OverlaySpacingHandle,
} from "./CanvasOverlay";
import {
  CANVAS_FRAME_PRESETS,
  type CanvasFramePreset,
} from "./canvasFramePresets";
import type { CanvasTextEditState } from "./canvasTextEdit";
import type { CanvasGestureHandlers } from "./useCanvasGestures";

interface CanvasViewportProps {
  workId: string;
  page: CanvasPage;
  frames: DesignFrame[];
  selection: CanvasSelection;
  camera: CanvasCamera;
  overlayRects: OverlayLayerRect[];
  spacingHandles?: readonly OverlaySpacingHandle[];
  altHeld?: boolean;
  hoveredLayerId?: string | null;
  coverFrameId?: string | null;
  renamingFrameId?: string | null;
  onSelectFrame?(frameId: string): void;
  onStartFrameRename?(frameId: string): void;
  onEndFrameRename?(): void;
  onRenameFrame?(frameId: string, title: string): void;
  tool?: CanvasTool;
  showEmptyHint?: boolean;
  readOnly?: boolean;
  subscribeCamera?: (fn: (camera: CanvasCamera) => void) => () => void;
  viewportRef: RefObject<HTMLDivElement | null>;
  worldRef: RefObject<HTMLDivElement | null>;
  gestureLayerRef: RefObject<HTMLDivElement | null>;
  handlers: CanvasGestureHandlers;
  onContextMenu(event: ReactMouseEvent<HTMLDivElement>): void;
  registerRenderer(frameId: string, renderer: CanvasRenderer | null): void;
  registerElement(frameId: string, element: HTMLDivElement | null): void;
  onFrameRendered(frameId: string): void;
  editing: CanvasTextEditState | null;
  onTextChange(
    text: string,
    selectionStart?: number,
    selectionEnd?: number,
  ): void;
  onTextSelect(start: number, end: number): void;
  onTextToggleFormat(format: RichTextFormatKey): void;
  onTextCommit(): void;
  onTextCancel(): void;
  onCreatePresetFrame?(
    preset: Pick<CanvasFramePreset, "label" | "width" | "height">,
  ): void;
  onOpenChat?(): void;
  wires?: ReactNode;
  pins?: ReactNode;
  agentRevealsRef?: RefObject<HTMLDivElement | null>;
}

function toolCursor(tool: CanvasTool): string {
  switch (tool) {
    case "frame":
    case "rect":
      return "crosshair";
    case "text":
      return "text";
    case "hand":
      return "grab";
    case "comment":
      return "var(--canvas-comment-cursor, crosshair)";
    default:
      return "default";
  }
}

const FORMAT_BUTTONS: ReadonlyArray<{
  key: RichTextFormatKey;
  label: string;
  title: string;
  glyph: string;
  glyphClass: string;
}> = [
  {
    key: "bold",
    label: "Bold",
    title: "Bold (Mod+B)",
    glyph: "B",
    glyphClass: "font-bold",
  },
  {
    key: "italic",
    label: "Italic",
    title: "Italic (Mod+I)",
    glyph: "I",
    glyphClass: "italic",
  },
  {
    key: "underline",
    label: "Underline",
    title: "Underline (Mod+U)",
    glyph: "U",
    glyphClass: "underline",
  },
  {
    key: "strike",
    label: "Strikethrough",
    title: "Strikethrough (Mod+Shift+X)",
    glyph: "S",
    glyphClass: "line-through",
  },
];

function formatShortcut(
  event: React.KeyboardEvent<HTMLTextAreaElement>,
): RichTextFormatKey | null {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return null;
  const lower = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (!event.shiftKey && lower === "b") return "bold";
  if (!event.shiftKey && lower === "i") return "italic";
  if (!event.shiftKey && lower === "u") return "underline";
  if (event.shiftKey && lower === "x") return "strike";
  return null;
}

export function CanvasViewport({
  workId,
  page,
  frames,
  selection,
  camera,
  overlayRects,
  spacingHandles = [],
  altHeld = false,
  hoveredLayerId = null,
  coverFrameId = null,
  renamingFrameId = null,
  onSelectFrame,
  onStartFrameRename,
  onEndFrameRename,
  onRenameFrame,
  tool = "select",
  showEmptyHint = false,
  readOnly = false,
  viewportRef,
  subscribeCamera,
  worldRef,
  gestureLayerRef,
  handlers,
  onContextMenu,
  registerRenderer,
  registerElement,
  onFrameRendered,
  editing,
  onTextChange,
  onTextSelect,
  onTextToggleFormat,
  onTextCommit,
  onTextCancel,
  onCreatePresetFrame,
  onOpenChat,
  pins,
  wires,
  agentRevealsRef,
}: CanvasViewportProps) {
  const overlayHost = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    let previous = 0;
    return subscribeCamera?.(({ zoom }) => {
      if (overlayHost.current && zoom !== previous) {
        overlayHost.current.style.setProperty("--canvas-zoom", String(zoom));
        previous = zoom;
      }
    });
  }, [subscribeCamera]);
  const large = frames.length > 48 && !!subscribeCamera;
  const [bounds, setBounds] = useState({
    left: 0,
    top: 0,
    right: 1400,
    bottom: 900,
  });
  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!large || !el || !subscribeCamera) return;
    let width = el.clientWidth,
      height = el.clientHeight;
    let previous = "",
      latest: CanvasCamera;
    const update = (c: CanvasCamera) => {
      latest = c;
      const cell = 240;
      const left = Math.floor(-c.x / c.zoom / cell) * cell - cell;
      const top = Math.floor(-c.y / c.zoom / cell) * cell - cell;
      const right = Math.ceil((width - c.x) / c.zoom / cell) * cell + cell;
      const bottom = Math.ceil((height - c.y) / c.zoom / cell) * cell + cell;
      const key = [left, top, right, bottom].join();
      if (key === previous) return;
      previous = key;
      setBounds({ left, top, right, bottom });
    };
    const off = subscribeCamera(update);
    const resize = new ResizeObserver(() => {
      width = el.clientWidth;
      height = el.clientHeight;
      if (latest) update(latest);
    });
    resize.observe(el);
    return () => {
      off();
      resize.disconnect();
    };
  }, [large, subscribeCamera, viewportRef]);
  const nearby = large
    ? frames.filter(
        (f) =>
          f.id === selection.activeFrameId ||
          selection.frameIds.includes(f.id) ||
          f.id === renamingFrameId ||
          (f.x + f.width >= bounds.left &&
            f.y + f.height >= bounds.top &&
            f.x <= bounds.right &&
            f.y <= bounds.bottom),
      )
    : frames;
  const textAreaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!editing) return;
    const area = textAreaRef.current;
    if (!area) return;
    area.focus({ preventScroll: true });
    const length = area.value.length;
    area.setSelectionRange(length, length);
  }, [editing?.frameId, editing?.layerId]);

  const rangeState =
    editing && editing.selectionEnd > editing.selectionStart
      ? richTextRangeState(
          editing.runs,
          editing.selectionStart,
          editing.selectionEnd,
        )
      : null;

  const formatPressed = (key: RichTextFormatKey): boolean => {
    if (rangeState) return rangeState[key] === true;
    if (!editing) return false;
    const pending = editing.pendingFormat?.[key];
    if (pending !== undefined) return pending;
    const at = richTextFormatAt(editing.runs, editing.selectionStart);
    return at ? at[key] === true : false;
  };

  const formatMixed = (key: RichTextFormatKey): boolean =>
    rangeState?.[key] === "mixed";

  return (
    <div
      ref={viewportRef}
      data-canvas-viewport
      data-canvas-page={page.id}
      data-canvas-tool-active={tool}
      tabIndex={0}
      aria-label="Canvas viewport"
      className="relative min-h-0 min-w-0 flex-1 touch-none select-none overflow-hidden outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[color:var(--canvas-accent)]"
      style={{
        backgroundColor: "transparent",
        cursor: toolCursor(tool),
      }}
      onPointerDownCapture={(event) => {
        if (!editing) return;
        const target = event.target as Element | null;
        if (
          target?.closest?.(
            "[data-canvas-text-editor], [data-canvas-text-toolbar]",
          )
        ) {
          return;
        }
        onTextCommit();
      }}
      onPointerDown={handlers.onPointerDown}
      onPointerMove={handlers.onPointerMove}
      onPointerUp={handlers.onPointerUp}
      onPointerCancel={handlers.onPointerCancel}
      onPointerLeave={handlers.onPointerLeave}
      onDoubleClick={handlers.onDoubleClick}
      onContextMenu={onContextMenu}
    >
      <div
        ref={worldRef}
        data-canvas-world
        className="absolute left-0 top-0"
        style={{ transformOrigin: "0 0", width: 0, height: 0 }}
      >
        {nearby.map((frame) => (
          <CanvasFrameView
            virtual={!large && frames.length > 12}
            key={frame.id}
            frame={frame}
            pageId={page.id}
            workId={workId}
            selected={
              selection.frameIds.includes(frame.id) ||
              (selection.activeFrameId === frame.id &&
                selection.layerIds.length > 0)
            }
            registerRenderer={registerRenderer}
            registerElement={registerElement}
            onRendered={onFrameRendered}
          />
        ))}
        <div ref={overlayHost} style={{ display: "contents" }}>
          <CanvasOverlay
            frames={nearby}
            selection={selection}
            layerRects={overlayRects}
            zoom={camera.zoom}
            hoveredLayerId={hoveredLayerId}
            spacingHandles={spacingHandles}
            altHeld={altHeld}
            coverFrameId={coverFrameId}
            renamingFrameId={renamingFrameId}
            onSelectFrame={onSelectFrame}
            onStartFrameRename={onStartFrameRename}
            onEndFrameRename={onEndFrameRename}
            onRenameFrame={onRenameFrame}
          />
          <CanvasAgentOutlines
            workId={workId}
            pageId={page.id}
            frames={frames}
          />
        </div>
        {wires}
        {pins}
        <div
          ref={agentRevealsRef}
          data-canvas-agent-reveals
          className="pointer-events-none absolute left-0 top-0"
        />
      </div>

      <div
        ref={gestureLayerRef}
        data-canvas-gesture-layer
        className="pointer-events-none absolute inset-0 overflow-hidden"
      />

      {showEmptyHint &&
      tool === "select" &&
      !readOnly &&
      frames.length === 0 &&
      !editing ? (
        <div
          data-canvas-empty-hint
          className="pointer-events-none absolute inset-x-3 top-14 bottom-28 flex items-center justify-center @min-[510px]/stage:bottom-16"
        >
          <div
            onPointerDown={(event) => event.stopPropagation()}
            className="pointer-events-auto flex max-h-full w-full max-w-[340px] flex-col gap-2 overflow-auto rounded-2xl border border-[color:var(--canvas-chrome-border)] bg-[var(--canvas-chrome-bg)] p-2 shadow-[var(--canvas-chrome-shadow)]"
          >
            {onCreatePresetFrame && (
              <div className="grid grid-cols-3 gap-1">
                {CANVAS_FRAME_PRESETS.map((preset) => {
                  const Icon =
                    preset.id === "desktop"
                      ? Monitor
                      : preset.id === "mobile"
                        ? SmartPhone
                        : preset.id === "card"
                          ? Square
                          : null;
                  if (!Icon) return null;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-canvas-empty-preset={preset.id}
                      title={`${preset.width} × ${preset.height}`}
                      onClick={() => onCreatePresetFrame(preset)}
                      className="flex flex-col items-center gap-2 rounded-xl bg-content/5 py-4 text-xs font-medium transition-colors hover:bg-content/10 focus-visible:outline-[var(--canvas-accent)]"
                    >
                      <Icon className="size-5" strokeWidth={1.6} />
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            )}
            {onOpenChat && (
              <button
                type="button"
                data-canvas-empty-chat
                onClick={onOpenChat}
                className="flex h-9 shrink-0 items-center justify-center gap-2 rounded-xl bg-accent text-xs font-medium text-accent-foreground transition-opacity hover:opacity-90"
              >
                <Sparkles className="size-4" strokeWidth={1.75} />
                Ask agent
              </button>
            )}
          </div>
        </div>
      ) : null}

      {editing ? (
        <>
          <div
            data-canvas-text-toolbar
            role="toolbar"
            aria-label="Text formatting"
            className="absolute z-20 flex items-center gap-0.5 rounded-xl border border-[color:var(--canvas-chrome-border)] bg-[var(--canvas-chrome-bg)] p-1 shadow-[var(--canvas-chrome-shadow)] backdrop-blur-md"
            style={{
              left: Math.max(4, editing.rect.x),
              top: Math.max(4, editing.rect.y - 40),
            }}
          >
            {FORMAT_BUTTONS.map((entry) => {
              const pressed = formatPressed(entry.key);
              const mixed = formatMixed(entry.key);
              return (
                <button
                  key={entry.key}
                  type="button"
                  data-text-format={entry.key}
                  title={entry.title}
                  aria-label={entry.label}
                  aria-pressed={pressed}
                  data-format-mixed={mixed ? "" : undefined}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => onTextToggleFormat(entry.key)}
                  className={`grid size-6 place-items-center rounded-md text-[12px] ${
                    pressed
                      ? "bg-accent/15 text-accent"
                      : mixed
                        ? "text-content-muted underline decoration-dotted hover:bg-content/10 hover:text-content"
                        : "text-content-muted hover:bg-content/10 hover:text-content"
                  }`}
                >
                  <span className={entry.glyphClass}>{entry.glyph}</span>
                </button>
              );
            })}
          </div>
          <textarea
            ref={textAreaRef}
            data-canvas-text-editor
            data-canvas-text-layer={editing.layerId}
            data-canvas-text-block={editing.blockId}
            aria-label="Edit text"
            spellCheck={false}
            value={editing.text}
            onChange={(event) =>
              onTextChange(
                event.target.value,
                event.target.selectionStart,
                event.target.selectionEnd,
              )
            }
            onSelect={(event) =>
              onTextSelect(
                event.currentTarget.selectionStart,
                event.currentTarget.selectionEnd,
              )
            }
            onBlur={(event) => {
              const related = event.relatedTarget as Element | null;
              if (
                related &&
                (related.closest?.("[data-canvas-inspector]") ||
                  related.closest?.("[data-canvas-text-toolbar]"))
              ) {
                return;
              }
              onTextCommit();
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              const format = formatShortcut(event);
              if (format) {
                event.preventDefault();
                onTextToggleFormat(format);
                return;
              }
              if (event.key === "Escape") {
                event.preventDefault();
                onTextCancel();
              } else if (
                event.key === "Enter" &&
                (event.metaKey || event.ctrlKey)
              ) {
                event.preventDefault();
                onTextCommit();
              }
            }}
            className="absolute z-10 resize-none overflow-hidden rounded-[3px] border border-[color:var(--canvas-accent)] bg-surface p-0 text-content shadow-raised outline-none"
            style={{
              left: editing.rect.x,
              top: editing.rect.y,
              width: Math.max(48, editing.rect.width),
              height: Math.max(24, editing.rect.height),
              fontSize: editing.fontSizePx,
              lineHeight: 1.3,
            }}
          />
        </>
      ) : null}
    </div>
  );
}
