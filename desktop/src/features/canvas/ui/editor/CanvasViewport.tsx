// Viewport surface for the Design Canvas editor: transformed world, frame
// views, selection overlay, comment pins, gesture layer and the inline text
// editor with its floating rich text toolbar.

import {
  useEffect,
  useRef,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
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
import { CanvasOverlay, type OverlayLayerRect, type OverlaySpacingHandle } from "./CanvasOverlay";
import type { CanvasTextEditState } from "./canvasTextEdit";
import type { CanvasGestureHandlers } from "./useCanvasGestures";

interface CanvasViewportProps {
  workId: string;
  page: CanvasPage;
  frames: DesignFrame[];
  selection: CanvasSelection;
  camera: CanvasCamera;
  overlayRects: OverlayLayerRect[];
  /** Flex padding and gap handles of the selected flex container. */
  spacingHandles?: readonly OverlaySpacingHandle[];
  /** Alt held: the overlay shows distance lines to the hovered layer or parent. */
  altHeld?: boolean;
  /** Layer under the pointer (hover outline in the selection overlay). */
  hoveredLayerId?: string | null;
  /** The work's cover frame, marked in its label. */
  coverFrameId?: string | null;
  /** Frame whose label is being renamed inline. */
  renamingFrameId?: string | null;
  onSelectFrame?(frameId: string): void;
  onStartFrameRename?(frameId: string): void;
  onEndFrameRename?(): void;
  onRenameFrame?(frameId: string, title: string): void;
  /** Active drawing tool, used for the viewport cursor. */
  tool?: CanvasTool;
  /** Show the empty-page hint (editable page with no frames). */
  showEmptyHint?: boolean;
  /** Read-only work never shows the hint. */
  readOnly?: boolean;
  viewportRef: RefObject<HTMLDivElement | null>;
  worldRef: RefObject<HTMLDivElement | null>;
  gestureLayerRef: RefObject<HTMLDivElement | null>;
  handlers: CanvasGestureHandlers;
  onContextMenu(event: ReactMouseEvent<HTMLDivElement>): void;
  registerRenderer(frameId: string, renderer: CanvasRenderer | null): void;
  registerElement(frameId: string, element: HTMLDivElement | null): void;
  onFrameRendered(frameId: string): void;
  editing: CanvasTextEditState | null;
  onTextChange(text: string, selectionStart?: number, selectionEnd?: number): void;
  onTextSelect(start: number, end: number): void;
  onTextToggleFormat(format: RichTextFormatKey): void;
  onTextCommit(): void;
  onTextCancel(): void;
  /** Extra world-space overlay content (comment pins). */
  pins?: ReactNode;
  /** World-space host for agent reveal flashes (drawn imperatively). */
  agentRevealsRef?: RefObject<HTMLDivElement | null>;
}

/** Viewport cursor per tool: crosshair for shapes, caret for text, grab for hand. */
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
  { key: "bold", label: "Bold", title: "Bold (Mod+B)", glyph: "B", glyphClass: "font-bold" },
  { key: "italic", label: "Italic", title: "Italic (Mod+I)", glyph: "I", glyphClass: "italic" },
  { key: "underline", label: "Underline", title: "Underline (Mod+U)", glyph: "U", glyphClass: "underline" },
  { key: "strike", label: "Strikethrough", title: "Strikethrough (Mod+Shift+X)", glyph: "S", glyphClass: "line-through" },
];

function formatShortcut(event: React.KeyboardEvent<HTMLTextAreaElement>): RichTextFormatKey | null {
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
  pins,
  agentRevealsRef,
}: CanvasViewportProps) {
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
      ? richTextRangeState(editing.runs, editing.selectionStart, editing.selectionEnd)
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
        backgroundColor: page.color ?? "var(--canvas-backdrop)",
        cursor: toolCursor(tool),
      }}
      onPointerDownCapture={(event) => {
        if (!editing) return;
        const target = event.target as Element | null;
        if (target?.closest?.("[data-canvas-text-editor], [data-canvas-text-toolbar]")) {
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
        {frames.map((frame) => (
          <CanvasFrameView
            key={frame.id}
            frame={frame}
            workId={workId}
            selected={
              selection.frameIds.includes(frame.id) ||
              (selection.activeFrameId === frame.id && selection.layerIds.length > 0)
            }
            registerRenderer={registerRenderer}
            registerElement={registerElement}
            onRendered={onFrameRendered}
          />
        ))}
        <CanvasOverlay
          frames={frames}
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
        <CanvasAgentOutlines workId={workId} pageId={page.id} frames={frames} />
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

      {showEmptyHint && !readOnly && frames.length === 0 && !editing ? (
        <div
          data-canvas-empty-hint
          className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center text-[12px] text-content-muted"
        >
          Press F to draw a frame, or ask the agent in the chat
        </div>
      ) : null}

      {editing ? (
        <>
          <div
            data-canvas-text-toolbar
            role="toolbar"
            aria-label="Text formatting"
            className="absolute z-20 flex items-center gap-0.5 rounded-lg border border-stroke bg-surface p-1 shadow-raised"
            style={{
              left: Math.max(4, editing.rect.x),
              top: Math.max(4, editing.rect.y - 38),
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
              } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                onTextCommit();
              }
            }}
            className="absolute z-10 resize-none overflow-hidden rounded-[2px] border border-[color:var(--canvas-accent)] bg-content p-0 text-content shadow-raised outline-none"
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
