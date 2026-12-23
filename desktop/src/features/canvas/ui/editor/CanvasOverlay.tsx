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
  rotation?: number;
}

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
  hoveredLayerId?: string | null;
  coverFrameId?: string | null;
  renamingFrameId?: string | null;
  spacingHandles?: readonly OverlaySpacingHandle[];
  altHeld?: boolean;
  onSelectFrame?(frameId: string): void;
  onStartFrameRename?(frameId: string): void;
  onEndFrameRename?(): void;
  onRenameFrame?(frameId: string, title: string): void;
}

const HANDLE_SIZE = 8;
const ROTATE_HANDLE_OFFSET = 24;
const LABEL_ROW_HEIGHT = 22;
const LABEL_FONT_SIZE = 12;
const BADGE_FONT_SIZE = 11;
const SELECTION_COLOR = "var(--canvas-accent)";
const HOVER_COLOR = "var(--canvas-hover)";

function invZoom(px: number): string {
  return `calc(${px}px / var(--canvas-zoom, 1))`;
}

const HANDLE_ANGLES: Record<string, number> = {
  n: 0,
  ne: 45,
  e: 90,
  se: 135,
  s: 180,
  sw: 225,
  w: 270,
  nw: 315,
};

function resizeCursorForHandle(handle: string, rotation = 0): string {
  const base = HANDLE_ANGLES[handle];
  if (base === undefined) return "default";
  const angle = (((base + rotation) % 180) + 180) % 180;
  const sector = Math.round(angle / 45) % 4;
  if (sector === 0) return "ns-resize";
  if (sector === 1) return "nesw-resize";
  if (sector === 2) return "ew-resize";
  return "nwse-resize";
}

function handlePosition(
  handle: string,
  rect: GestureRect,
  rotation = 0,
): CSSProperties {
  const left =
    handle.includes("w") ? rect.x : handle.includes("e") ? rect.x + rect.width : rect.x + rect.width / 2;
  const top =
    handle.includes("n") ? rect.y : handle.includes("s") ? rect.y + rect.height : rect.y + rect.height / 2;
  return {
    left,
    top,
    width: invZoom(HANDLE_SIZE),
    height: invZoom(HANDLE_SIZE),
    transform: "translate(-50%, -50%)",
    cursor: resizeCursorForHandle(handle, rotation),
  };
}

function layerHandlePosition(
  handle: string,
  rect: GestureRect,
  rotation: number,
): CSSProperties {
  const base = handlePosition(handle, rect, rotation);
  if (!rotation) return base;
  const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  const rotated = rotatePointAround(
    center,
    { x: base.left as number, y: base.top as number },
    rotation,
  );
  return { ...base, left: rotated.x, top: rotated.y };
}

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

function handleStyle(): CSSProperties {
  return {
    backgroundColor: "var(--color-accent-foreground)",
    boxShadow: `0 0 0 ${invZoom(1.25)} ${SELECTION_COLOR}`,
  };
}

function FrameLabelInput({
  frame,
  onCommit,
  onCancel,
}: {
  frame: DesignFrame;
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
      className="pointer-events-auto absolute rounded border border-[color:var(--canvas-accent)] bg-surface px-1.5 font-medium text-content shadow-raised outline-none"
      style={{
        left: frame.x,
        top: `calc(${frame.y}px - ${invZoom(LABEL_ROW_HEIGHT + 2)})`,
        height: invZoom(LABEL_ROW_HEIGHT),
        width: invZoom(Math.max(128, frame.title.length * 7 + 36)),
        fontSize: invZoom(LABEL_FONT_SIZE),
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
  const borderWidth = invZoom(1.5);
  const selectedFrameIds = new Set(selection.frameIds);
  const selectedLayerIds = new Set(selection.layerIds);
  const selectedFrames = frames.filter(
    (frame) => selectedFrameIds.has(frame.id) && !frame.hidden,
  );
  const selectedFrame =
    selection.frameIds.length === 1 && selection.layerIds.length === 0
      ? selectedFrames[0]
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
  const labelHeightWorld = LABEL_ROW_HEIGHT / safeZoom;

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
          labelOverlapsAnotherFrame(frame, approximateWidth, labelHeightWorld, frames);
        if (hideLabel) return null;
        const isCover = coverFrameId === frame.id;
        if (renamingFrameId === frame.id && onRenameFrame) {
          return (
            <FrameLabelInput
              key={`label-${frame.id}`}
              frame={frame}
              onCommit={(nextTitle) => {
                onRenameFrame(frame.id, nextTitle);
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
            className="absolute flex flex-wrap items-center justify-between overflow-hidden"
            style={{
              left: frame.x,
              top: `calc(${frame.y}px - ${invZoom(LABEL_ROW_HEIGHT + 2)})`,
              width: frame.width,
              height: invZoom(LABEL_ROW_HEIGHT),
              columnGap: invZoom(8),
            }}
          >
            <div
              data-canvas-frame-label={frame.id}
              data-canvas-frame-label-selected={isSelected ? "" : undefined}
              data-canvas-frame-label-locked={frame.locked ? "" : undefined}
              data-canvas-frame-cover-marker={isCover ? "" : undefined}
              className={`flex max-w-full items-center whitespace-nowrap font-medium ${
                interactive ? "pointer-events-auto cursor-pointer" : "pointer-events-none"
              } ${
                !isSelected && !frame.locked
                  ? "text-content-muted transition-colors hover:text-content"
                  : ""
              }`}
              style={{
                height: invZoom(LABEL_ROW_HEIGHT),
                gap: invZoom(5),
                fontSize: invZoom(LABEL_FONT_SIZE),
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
              {isCover || isSelected ? (
                <span
                  aria-hidden
                  className="inline-block shrink-0 rounded-full"
                  style={{
                    width: invZoom(5),
                    height: invZoom(5),
                    backgroundColor: SELECTION_COLOR,
                  }}
                />
              ) : null}
              <span className="truncate">{title}</span>
              {frame.locked ? (
                <Lock
                  aria-hidden
                  strokeWidth={2}
                  style={{ width: invZoom(11), height: invZoom(11) }}
                />
              ) : null}
            </div>
            {!frame.locked && !isSelected && (
              <span
                data-canvas-frame-size={frame.id}
                className="flex items-center whitespace-nowrap tabular-nums text-content-muted opacity-75"
                style={{ height: invZoom(LABEL_ROW_HEIGHT), fontSize: invZoom(LABEL_FONT_SIZE - 1) }}
              >
                {formatSize(frame)}
              </span>
            )}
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
            outline: `${invZoom(1.5)} solid ${HOVER_COLOR}`,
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

      {selectedFrames.map((frame) => (
        <div
          key={`selection-${frame.id}`}
          data-canvas-selection-frame={frame.id}
          className="pointer-events-none absolute"
          style={{
            left: frame.x,
            top: frame.y,
            width: frame.width,
            height: frame.height,
            borderStyle: "solid",
            borderColor: SELECTION_COLOR,
            borderWidth,
          }}
        />
      ))}

      {selectedFrame && !selectedFrame.locked
        ? RESIZE_HANDLES.map((handle) => (
            <div
              key={handle}
              data-canvas-handle={handle}
              data-canvas-handle-frame={selectedFrame.id}
              aria-hidden
              className="pointer-events-auto absolute"
              style={{
                ...handlePosition(handle, {
                  x: selectedFrame.x,
                  y: selectedFrame.y,
                  width: selectedFrame.width,
                  height: selectedFrame.height,
                }),
                borderRadius: invZoom(2),
                ...handleStyle(),
              }}
            />
          ))
        : null}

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
            borderWidth: invZoom(1),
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
              className="pointer-events-auto absolute"
              style={{
                ...layerHandlePosition(
                  handle,
                  singleLayer.rect,
                  singleLayer.rotation ?? 0,
                ),
                borderRadius: invZoom(2),
                ...handleStyle(),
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
            const topMid = {
              x: center.x,
              y: singleLayer.rect.y,
            };
            const stemOrigin = rotation
              ? rotatePointAround(center, topMid, rotation)
              : topMid;
            return (
              <>
                <div
                  aria-hidden
                  className="pointer-events-none absolute"
                  style={{
                    left: stemOrigin.x,
                    top: stemOrigin.y,
                    width: invZoom(1),
                    height: invZoom(ROTATE_HANDLE_OFFSET),
                    backgroundColor: SELECTION_COLOR,
                    transformOrigin: "50% 0%",
                    transform: `translate(-50%, 0) rotate(${rotation + 180}deg)`,
                    opacity: 0.65,
                  }}
                />
                <div
                  data-canvas-handle="rotate"
                  data-canvas-handle-frame={singleLayer.frameId}
                  data-canvas-handle-layer={singleLayer.layerId}
                  aria-hidden
                  className="pointer-events-auto absolute cursor-grab rounded-full"
                  style={{
                    left: stemOrigin.x,
                    top: stemOrigin.y,
                    width: invZoom(HANDLE_SIZE),
                    height: invZoom(HANDLE_SIZE),
                    transform: `translate(-50%, -50%) rotate(${rotation}deg) translateY(${invZoom(-ROTATE_HANDLE_OFFSET)})`,
                    ...handleStyle(),
                  }}
                />
              </>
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
                width: invZoom(9),
                height: invZoom(9),
                transform: "translate(-50%, -50%)",
                backgroundColor: "var(--color-accent-foreground)",
                borderColor: SELECTION_COLOR,
                borderWidth: invZoom(1.25),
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
            outline: `${invZoom(1.5)} solid ${HOVER_COLOR}`,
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
                    width: invZoom(1),
                    height: Math.max(0, line.to - line.from),
                    backgroundColor: MEASURE_COLOR,
                  }
                : {
                    left: line.from,
                    top: line.y,
                    width: Math.max(0, line.to - line.from),
                    height: invZoom(1),
                    backgroundColor: MEASURE_COLOR,
                  }
            }
          />
          <div
            data-canvas-measure-chip
            className="pointer-events-none absolute whitespace-nowrap font-medium tabular-nums text-background-base"
            style={{
              left: line.axis === "y" ? line.x : (line.from + line.to) / 2,
              top: line.axis === "y" ? (line.from + line.to) / 2 : line.y,
              transform:
                line.axis === "y"
                  ? `translate(${invZoom(6)}, -50%)`
                  : `translate(-50%, ${invZoom(5)})`,
              padding: `${invZoom(1)} ${invZoom(4)}`,
              borderRadius: invZoom(3),
              fontSize: invZoom(10),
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
          className="pointer-events-none absolute whitespace-nowrap font-medium tabular-nums text-accent-foreground"
          style={{
            left: badgeRect.x,
            top: `calc(${badgeRect.y + badgeRect.height}px + ${invZoom(6)})`,
            padding: `${invZoom(2)} ${invZoom(6)}`,
            borderRadius: invZoom(4),
            fontSize: invZoom(BADGE_FONT_SIZE),
            lineHeight: 1.35,
            backgroundColor: SELECTION_COLOR,
          }}
        >
          {badgeText}
        </div>
      ) : null}
    </div>
  );
}
