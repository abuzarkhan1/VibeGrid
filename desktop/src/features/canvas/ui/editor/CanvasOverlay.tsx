// Selection overlay for the Design Canvas editor, rendered in world
// coordinates inside the transformed world element so pan/zoom move it for
// free. Frame outlines come from the frame wrapper itself; this layer draws
// frame labels, frame resize handles, layer selection boxes, the hover
// outline, the W × H size badge and layer handles. Every size divides by the
// zoom so chrome keeps its screen size at any camera scale.

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Lock } from "../../../../shared/ui/icons";
import {
  RESIZE_HANDLES,
  parseInlineStyle,
  rotatePointAround,
  type GestureRect,
  type SpacingHandle,
} from "../../model/canvasGestures";
import {
  measureDistances,
  sizeBadgeText,
  sizingModeFromStyle,
} from "../../model/canvasMeasure";
import type { CanvasSelection } from "../../model/canvasSelection";
import type { DesignFrame } from "../../model/types";

export interface OverlayLayerRect {
  frameId: string;
  layerId: string;
  rect: GestureRect;
  kind: "element" | "text";
  /** Current layer rotation in degrees; omitted when the layer is unrotated. */
  rotation?: number;
}

/** A flex padding or gap handle in world coordinates. */
export interface OverlaySpacingHandle {
  handle: SpacingHandle;
  x: number;
  y: number;
  axis: "x" | "y";
}

interface CanvasOverlayProps {
  frames: DesignFrame[];
  selection: CanvasSelection;
  layerRects: OverlayLayerRect[];
  zoom: number;
  /** Layer under the pointer on the canvas, outlined with the hover tint. */
  hoveredLayerId?: string | null;
  /** The work's cover frame, marked in its label. */
  coverFrameId?: string | null;
  /** Frame whose label is being renamed inline. */
  renamingFrameId?: string | null;
  /** Flex padding and gap handles of the selected flex container. */
  spacingHandles?: readonly OverlaySpacingHandle[];
  /** Alt held: measure from the selection to the hovered layer or its parent. */
  altHeld?: boolean;
  onSelectFrame?(frameId: string): void;
  onStartFrameRename?(frameId: string): void;
  onEndFrameRename?(): void;
  onRenameFrame?(frameId: string, title: string): void;
}

const HANDLE_SIZE = 7;
const ROTATE_HANDLE_OFFSET = 24;
const LABEL_ROW_HEIGHT = 20;
const LABEL_FONT_SIZE = 12;
const BADGE_FONT_SIZE = 11;
const SELECTION_COLOR = "var(--canvas-accent)";
const HOVER_COLOR = "var(--canvas-hover)";

function handlePosition(handle: string, rect: GestureRect, size: number): CSSProperties {
  const left =
    handle.includes("w") ? rect.x : handle.includes("e") ? rect.x + rect.width : rect.x + rect.width / 2;
  const top =
    handle.includes("n") ? rect.y : handle.includes("s") ? rect.y + rect.height : rect.y + rect.height / 2;
  return {
    left,
    top,
    width: size,
    height: size,
    transform: "translate(-50%, -50%)",
  };
}

/** Places a handle on the layer box, rotated with the layer around its center. */
function layerHandlePosition(
  handle: string,
  rect: GestureRect,
  size: number,
  rotation: number,
): CSSProperties {
  const base = handlePosition(handle, rect, size);
  if (!rotation) return base;
  const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  const rotated = rotatePointAround(
    center,
    { x: base.left as number, y: base.top as number },
    rotation,
  );
  return { ...base, left: rotated.x, top: rotated.y };
}

/** Bounding box of several rects, used for multi-selection chrome. */
function boundsOf(rects: readonly GestureRect[]): GestureRect | null {
  if (rects.length === 0) return null;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const rect of rects) {
    minX = Math.min(minX, rect.x);
    minY = Math.min(minY, rect.y);
    maxX = Math.max(maxX, rect.x + rect.width);
    maxY = Math.max(maxY, rect.y + rect.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function formatSize(rect: GestureRect): string {
  return `${Math.round(rect.width)} × ${Math.round(rect.height)}`;
}

const SPACING_HANDLE_MIN = 40;
const MEASURE_COLOR = "var(--canvas-measure, #525252)";

/**
 * True when a frame label would sit over another visible frame: a neighbour
 * close above it, or one reaching into its label row at the current zoom.
 */
function labelOverlapsAnotherFrame(
  frame: DesignFrame,
  labelWidth: number,
  labelHeight: number,
  frames: readonly DesignFrame[],
): boolean {
  const left = frame.x;
  const right = frame.x + labelWidth;
  const top = frame.y - labelHeight;
  const bottom = frame.y;
  for (const other of frames) {
    if (other.id === frame.id || other.hidden) continue;
    const otherLeft = other.x;
    const otherRight = other.x + other.width;
    const otherTop = other.y;
    const otherBottom = other.y + other.height;
    if (right <= otherLeft || left >= otherRight) continue;
    if (bottom <= otherTop || top >= otherBottom) continue;
    return true;
  }
  return false;
}

function handleStyle(zoom: number): CSSProperties {
  return {
    backgroundColor: "#fff",
    boxShadow: `0 0 0 ${1 / zoom}px ${SELECTION_COLOR}`,
  };
}

function FrameLabelInput({
  frame,
  zoom,
  onCommit,
  onCancel,
}: {
  frame: DesignFrame;
  zoom: number;
  onCommit(title: string): void;
  onCancel(): void;
}) {
  const [draft, setDraft] = useState(frame.title);
  const doneRef = useRef(false);
  useEffect(() => {
    doneRef.current = false;
    setDraft(frame.title);
  }, [frame.id, frame.title]);
  const commit = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onCommit(draft.trim());
  };
  const cancel = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onCancel();
  };
  return (
    <input
      data-canvas-frame-rename-input={frame.id}
      aria-label="Rename frame"
      value={draft}
      autoFocus
      spellCheck={false}
      autoComplete="off"
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setDraft(event.target.value)}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onBlur={commit}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        } else if (event.key === "Escape") {
          event.preventDefault();
          cancel();
        }
      }}
      className="pointer-events-auto absolute rounded border border-[color:var(--canvas-accent)] bg-content px-1 font-medium text-content outline-none"
      style={{
        left: frame.x,
        top: frame.y - LABEL_ROW_HEIGHT / zoom,
        height: LABEL_ROW_HEIGHT / zoom,
        width: Math.max(120, frame.title.length * 7 + 32) / zoom,
        fontSize: LABEL_FONT_SIZE / zoom,
        lineHeight: 1.2,
      }}
    />
  );
}

export function CanvasOverlay({
  frames,
  selection,
  layerRects,
  zoom,
  hoveredLayerId = null,
  coverFrameId = null,
  renamingFrameId = null,
  spacingHandles = [],
  altHeld = false,
  onSelectFrame,
  onStartFrameRename,
  onEndFrameRename,
  onRenameFrame,
}: CanvasOverlayProps) {
  const safeZoom = Math.max(0.01, zoom);
  const handleSize = HANDLE_SIZE / safeZoom;
  const borderWidth = Math.max(1 / safeZoom, 1.5 / safeZoom);
  const selectedFrameIds = new Set(selection.frameIds);
  const selectedLayerIds = new Set(selection.layerIds);
  const selectedFrame =
    selection.frameIds.length === 1 && selection.layerIds.length === 0
      ? frames.find(
          (frame) => frame.id === selection.frameIds[0] && !frame.hidden,
        )
      : undefined;
  const selectedLayers = layerRects.filter((entry) =>
    selectedLayerIds.has(entry.layerId),
  );
  const singleLayer =
    selection.layerIds.length === 1 ? selectedLayers[0] : undefined;
  const singleLayerFrame = singleLayer
    ? frames.find((frame) => frame.id === singleLayer.frameId)
    : undefined;
  const layerHandlesEnabled =
    singleLayer?.kind === "element" &&
    !singleLayerFrame?.locked &&
    !singleLayerFrame?.hidden;
  const multiLayerBounds =
    selectedLayers.length > 1 ? boundsOf(selectedLayers.map((entry) => entry.rect)) : null;
  const hoveredLayer =
    hoveredLayerId && !selectedLayerIds.has(hoveredLayerId)
      ? layerRects.find((entry) => entry.layerId === hoveredLayerId)
      : undefined;
  const selectedFrameRect: GestureRect | null = selectedFrame
    ? {
        x: selectedFrame.x,
        y: selectedFrame.y,
        width: selectedFrame.width,
        height: selectedFrame.height,
      }
    : null;
  const badgeRect: GestureRect | null =
    singleLayer?.rect ?? multiLayerBounds ?? selectedFrameRect;
  const singleLayerNode = singleLayer
    ? singleLayerFrame?.layers.nodes.find(
        (node) => node.id === singleLayer.layerId,
      )
    : undefined;
  const singleLayerStyle =
    singleLayerNode?.type === "element"
      ? parseInlineStyle(singleLayerNode.attributes?.style)
      : {};
  const singleModes = singleLayer
    ? {
        width: sizingModeFromStyle(singleLayerStyle.width) ?? ("fixed" as const),
        height:
          sizingModeFromStyle(singleLayerStyle.height) ?? ("fixed" as const),
      }
    : null;
  const badgeText = badgeRect ? sizeBadgeText(badgeRect, singleModes) : "";
  const singleParentId = (() => {
    if (!singleLayer || !singleLayerFrame) return null;
    for (const node of singleLayerFrame.layers.nodes) {
      if (node.type !== "element" || !node.children) continue;
      if (node.children.includes(singleLayer.layerId)) return node.id;
    }
    return null;
  })();
  const parentLayerRect =
    altHeld && singleLayer && !hoveredLayer && singleParentId
      ? layerRects.find((entry) => entry.layerId === singleParentId)
      : undefined;
  const measureTarget = altHeld && singleLayer ? hoveredLayer ?? parentLayerRect : undefined;
  const measures =
    singleLayer && measureTarget
      ? measureDistances(singleLayer.rect, measureTarget.rect, safeZoom)
      : [];
  const labelHeight = LABEL_ROW_HEIGHT / safeZoom;

  return (
    <div
      data-canvas-overlay
      className="pointer-events-none absolute left-0 top-0"
      style={{ width: 0, height: 0 }}
    >
      {frames.map((frame) => {
        if (frame.hidden) return null;
        const isSelected = selectedFrameIds.has(frame.id);
        const title = frame.title || "Untitled frame";
        const approximateWidth =
          (title.length * LABEL_FONT_SIZE * 0.62 + (frame.locked ? 18 : 0) + (coverFrameId === frame.id ? 16 : 0)) /
          safeZoom;
        const hideLabel =
          !isSelected &&
          !frame.locked &&
          labelOverlapsAnotherFrame(frame, approximateWidth, labelHeight, frames);
        if (hideLabel) return null;
        const isCover = coverFrameId === frame.id;
        if (renamingFrameId === frame.id && onRenameFrame) {
          return (
            <FrameLabelInput
              key={`label-${frame.id}`}
              frame={frame}
              zoom={safeZoom}
              onCommit={(title) => {
                onRenameFrame(frame.id, title);
                onEndFrameRename?.();
              }}
              onCancel={() => onEndFrameRename?.()}
            />
          );
        }
        const interactive = !frame.locked && Boolean(onSelectFrame || onStartFrameRename);
        return (
          <div
            key={`label-${frame.id}`}
            data-canvas-frame-label={frame.id}
            data-canvas-frame-label-selected={isSelected ? "" : undefined}
            data-canvas-frame-label-locked={frame.locked ? "" : undefined}
            data-canvas-frame-cover-marker={isCover ? "" : undefined}
            className={`absolute flex items-center gap-1 whitespace-nowrap font-medium ${
              interactive ? "pointer-events-auto" : "pointer-events-none"
            } ${
              !isSelected && !frame.locked
                ? "text-content-muted transition-colors hover:text-content"
                : ""
            }`}
            style={{
              left: frame.x,
              top: frame.y - labelHeight,
              height: labelHeight,
              fontSize: LABEL_FONT_SIZE / safeZoom,
              lineHeight: 1.2,
              color: isSelected
                ? SELECTION_COLOR
                : frame.locked
                  ? "var(--color-content-muted)"
                  : undefined,
            }}
            onPointerDown={
              interactive ? (event) => event.stopPropagation() : undefined
            }
            onClick={
              interactive
                ? (event) => {
                    event.stopPropagation();
                    onSelectFrame?.(frame.id);
                  }
                : undefined
            }
            onDoubleClick={
              interactive
                ? (event) => {
                    event.stopPropagation();
                    onStartFrameRename?.(frame.id);
                  }
                : undefined
            }
            title={
              interactive && onStartFrameRename ? "Double-click to rename" : undefined
            }
          >
            {isCover ? (
              <span
                aria-hidden
                className="inline-block rounded-full"
                style={{
                  width: 5 / safeZoom,
                  height: 5 / safeZoom,
                  backgroundColor: SELECTION_COLOR,
                }}
              />
            ) : null}
            <span>{title}</span>
            {frame.locked ? (
              <Lock
                aria-hidden
                strokeWidth={2}
                style={{ width: 11 / safeZoom, height: 11 / safeZoom }}
              />
            ) : null}
          </div>
        );
      })}

      {frames.map((frame) => {
        if (frame.hidden || frame.locked) return null;
        if (selectedFrameIds.has(frame.id)) return null;
        return (
          <div
            key={`size-${frame.id}`}
            data-canvas-frame-size={frame.id}
            className="pointer-events-none absolute whitespace-nowrap text-right"
            style={{
              left: frame.x + frame.width,
              top: frame.y - labelHeight,
              height: labelHeight,
              fontSize: (LABEL_FONT_SIZE - 1) / safeZoom,
              lineHeight: 1.2,
              color: "var(--color-content-muted)",
              transform: "translateX(-100%)",
            }}
          >
            {formatSize(frame)}
          </div>
        );
      })}

      {hoveredLayer ? (
        <div
          data-canvas-hover-box={hoveredLayer.layerId}
          className="pointer-events-none absolute"
          style={{
            left: hoveredLayer.rect.x,
            top: hoveredLayer.rect.y,
            width: hoveredLayer.rect.width,
            height: hoveredLayer.rect.height,
            outline: `${2 / safeZoom}px solid ${HOVER_COLOR}`,
            outlineOffset: 0,
            ...(hoveredLayer.rotation
              ? {
                  transform: `rotate(${hoveredLayer.rotation}deg)`,
                  transformOrigin: "center",
                }
              : {}),
          }}
        />
      ) : null}

      {selectedFrame ? (
        <>
          <div
            data-canvas-selection-frame={selectedFrame.id}
            className="pointer-events-none absolute"
            style={{
              left: selectedFrame.x,
              top: selectedFrame.y,
              width: selectedFrame.width,
              height: selectedFrame.height,
              borderStyle: "solid",
              borderColor: SELECTION_COLOR,
              borderWidth,
            }}
          />
          {selectedFrame.locked
            ? null
            : RESIZE_HANDLES.map((handle) => (
                <div
                  key={handle}
                  data-canvas-handle={handle}
                  data-canvas-handle-frame={selectedFrame.id}
                  aria-hidden
                  className="pointer-events-auto absolute rounded-[2px]"
                  style={{
                    ...handlePosition(
                      handle,
                      {
                        x: selectedFrame.x,
                        y: selectedFrame.y,
                        width: selectedFrame.width,
                        height: selectedFrame.height,
                      },
                      handleSize,
                    ),
                    ...handleStyle(safeZoom),
                  }}
                />
              ))}
        </>
      ) : null}

      {selectedLayers.map((entry) => (
        <div
          key={`layer-${entry.layerId}`}
          data-canvas-layer-box={entry.layerId}
          data-canvas-layer-frame={entry.frameId}
          className="pointer-events-none absolute"
          style={{
            left: entry.rect.x,
            top: entry.rect.y,
            width: entry.rect.width,
            height: entry.rect.height,
            borderStyle: "solid",
            borderColor: SELECTION_COLOR,
            borderWidth,
            ...(entry.rotation
              ? {
                  transform: `rotate(${entry.rotation}deg)`,
                  transformOrigin: "center",
                }
              : {}),
          }}
        />
      ))}

      {multiLayerBounds ? (
        <div
          data-canvas-selection-bounds
          className="pointer-events-none absolute"
          style={{
            left: multiLayerBounds.x,
            top: multiLayerBounds.y,
            width: multiLayerBounds.width,
            height: multiLayerBounds.height,
            borderStyle: "dashed",
            borderColor: SELECTION_COLOR,
            borderWidth: 1 / safeZoom,
          }}
        />
      ) : null}

      {layerHandlesEnabled && singleLayer
        ? RESIZE_HANDLES.map((handle) => (
            <div
              key={`layer-handle-${handle}`}
              data-canvas-handle={handle}
              data-canvas-handle-frame={singleLayer.frameId}
              data-canvas-handle-layer={singleLayer.layerId}
              aria-hidden
              className="pointer-events-auto absolute rounded-[2px]"
              style={{
                ...layerHandlePosition(
                  handle,
                  singleLayer.rect,
                  handleSize,
                  singleLayer.rotation ?? 0,
                ),
                ...handleStyle(safeZoom),
              }}
            />
          ))
        : null}

      {layerHandlesEnabled && singleLayer
        ? (() => {
            const rotation = singleLayer.rotation ?? 0;
            const center = {
              x: singleLayer.rect.x + singleLayer.rect.width / 2,
              y: singleLayer.rect.y + singleLayer.rect.height / 2,
            };
            const anchor = {
              x: center.x,
              y: singleLayer.rect.y - ROTATE_HANDLE_OFFSET / safeZoom,
            };
            const position = rotation
              ? rotatePointAround(center, anchor, rotation)
              : anchor;
            return (
              <div
                data-canvas-handle="rotate"
                data-canvas-handle-frame={singleLayer.frameId}
                data-canvas-handle-layer={singleLayer.layerId}
                aria-hidden
                className="pointer-events-auto absolute cursor-grab rounded-full"
                style={{
                  left: position.x,
                  top: position.y,
                  width: handleSize,
                  height: handleSize,
                  transform: "translate(-50%, -50%)",
                  ...handleStyle(safeZoom),
                }}
              />
            );
          })()
        : null}

      {layerHandlesEnabled &&
      singleLayer &&
      spacingHandles.length > 0 &&
      singleLayer.rect.width * safeZoom >= SPACING_HANDLE_MIN &&
      singleLayer.rect.height * safeZoom >= SPACING_HANDLE_MIN
        ? spacingHandles.map((spacing) => (
            <div
              key={`spacing-${spacing.handle}:${spacing.x}:${spacing.y}`}
              data-canvas-spacing={spacing.handle}
              data-canvas-spacing-frame={singleLayer.frameId}
              data-canvas-spacing-layer={singleLayer.layerId}
              aria-hidden
              className={`pointer-events-auto absolute rounded-full border ${
                spacing.axis === "x" ? "cursor-ew-resize" : "cursor-ns-resize"
              }`}
              style={{
                left: spacing.x,
                top: spacing.y,
                width: 9 / safeZoom,
                height: 9 / safeZoom,
                transform: "translate(-50%, -50%)",
                backgroundColor: "#fff",
                borderColor: SELECTION_COLOR,
                borderWidth: 1 / safeZoom,
              }}
            />
          ))
        : null}

      {altHeld && parentLayerRect ? (
        <div
          data-canvas-measure-parent={parentLayerRect.layerId}
          className="pointer-events-none absolute"
          style={{
            left: parentLayerRect.rect.x,
            top: parentLayerRect.rect.y,
            width: parentLayerRect.rect.width,
            height: parentLayerRect.rect.height,
            outline: `${2 / safeZoom}px solid ${HOVER_COLOR}`,
            outlineOffset: 0,
          }}
        />
      ) : null}

      {measures.map((line) => (
        <div key={`measure-${line.axis}:${line.from}:${line.to}`}>
          <div
            data-canvas-measure-line={line.axis}
            className="pointer-events-none absolute"
            style={
              line.axis === "y"
                ? {
                    left: line.x,
                    top: line.from,
                    width: 1 / safeZoom,
                    height: Math.max(0, line.to - line.from),
                    backgroundColor: MEASURE_COLOR,
                  }
                : {
                    left: line.from,
                    top: line.y,
                    width: Math.max(0, line.to - line.from),
                    height: 1 / safeZoom,
                    backgroundColor: MEASURE_COLOR,
                  }
            }
          />
          <div
            data-canvas-measure-chip
            className="pointer-events-none absolute whitespace-nowrap rounded-[2px] font-medium tabular-nums text-white"
            style={{
              left: line.axis === "y" ? line.x : (line.from + line.to) / 2,
              top: line.axis === "y" ? (line.from + line.to) / 2 : line.y,
              transform:
                line.axis === "y" ? "translate(5px, -50%)" : "translate(-50%, 4px)",
              padding: `${1 / safeZoom}px ${3 / safeZoom}px`,
              fontSize: 10 / safeZoom,
              lineHeight: 1.3,
              backgroundColor: MEASURE_COLOR,
            }}
          >
            {line.value}
          </div>
        </div>
      ))}

      {badgeRect && !selectedFrame?.locked ? (
        <div
          data-canvas-size-badge
          className="pointer-events-none absolute whitespace-nowrap rounded-[3px] font-medium text-white"
          style={{
            left: badgeRect.x,
            top: badgeRect.y + badgeRect.height + 6 / safeZoom,
            padding: `${1 / safeZoom}px ${5 / safeZoom}px`,
            fontSize: BADGE_FONT_SIZE / safeZoom,
            lineHeight: 1.4,
            backgroundColor: SELECTION_COLOR,
          }}
        >
          {badgeText}
        </div>
      ) : null}
    </div>
  );
}
