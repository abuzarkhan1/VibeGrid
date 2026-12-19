import type { CanvasCommentThread, DesignFrame } from "../../model/types";

export interface PinPoint {
  x: number;
  y: number;
}

export interface PinBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const COMMENT_PIN_SIZE = 26;
export const COMMENT_PIN_INSET = 2;
export const COMMENT_PIN_HIT_RADIUS = 15;

export function commentPinScale(zoom: number): number {
  if (!Number.isFinite(zoom) || zoom <= 0) return 0.5;
  return Math.min(1, Math.max(0.5, zoom / 0.5));
}

export function commentPinWorldSize(zoom: number): number {
  const safe = Math.max(0.01, zoom);
  return (COMMENT_PIN_SIZE * commentPinScale(safe)) / safe;
}

export function frameLocalToWorld(
  frame: Pick<DesignFrame, "x" | "y">,
  point: PinPoint,
): PinPoint {
  return { x: frame.x + point.x, y: frame.y + point.y };
}

export function worldToFrameLocal(
  frame: Pick<DesignFrame, "x" | "y">,
  point: PinPoint,
): PinPoint {
  return { x: point.x - frame.x, y: point.y - frame.y };
}

export function clampPointToFrame(
  frame: Pick<DesignFrame, "width" | "height">,
  point: PinPoint,
  inset = COMMENT_PIN_INSET,
): PinPoint {
  const maxX = Math.max(inset, frame.width - inset);
  const maxY = Math.max(inset, frame.height - inset);
  const minX = Math.min(inset, frame.width);
  const minY = Math.min(inset, frame.height);
  const clamp = (value: number, min: number, max: number) =>
    Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
  return {
    x: clamp(point.x, minX, maxX),
    y: clamp(point.y, minY, maxY),
  };
}

export function commentPinAnchor(
  frame: Pick<DesignFrame, "width" | "height">,
  thread: Pick<CanvasCommentThread, "x" | "y" | "layerId">,
  layerBox?: PinBox | null,
): PinPoint {
  if (thread.layerId && layerBox) {
    return clampPointToFrame(
      frame,
      { x: layerBox.x + layerBox.width, y: layerBox.y },
      0,
    );
  }
  return clampPointToFrame(frame, { x: thread.x, y: thread.y });
}

export function commentPinWorldPosition(
  frame: DesignFrame,
  thread: Pick<CanvasCommentThread, "x" | "y" | "layerId">,
  layerBox?: PinBox | null,
): PinPoint {
  return frameLocalToWorld(frame, commentPinAnchor(frame, thread, layerBox));
}

export function commentPinWorldBox(
  frame: DesignFrame,
  thread: Pick<CanvasCommentThread, "x" | "y" | "layerId">,
  layerBox?: PinBox | null,
  size = COMMENT_PIN_SIZE,
): PinBox {
  const anchor = commentPinWorldPosition(frame, thread, layerBox);
  return {
    x: anchor.x - size / 2,
    y: anchor.y - size / 2,
    width: size,
    height: size,
  };
}

export interface PinHit {
  frameId: string;
  threadId: string;
}

export function hitTestCommentPins(
  frames: readonly DesignFrame[],
  threads: readonly CanvasCommentThread[],
  layerBoxes: ReadonlyMap<string, PinBox | null | undefined>,
  point: PinPoint,
  radius = COMMENT_PIN_HIT_RADIUS,
): PinHit | null {
  for (let frameIndex = frames.length - 1; frameIndex >= 0; frameIndex -= 1) {
    const frame = frames[frameIndex];
    if (frame.hidden) continue;
    const frameThreads = threads.filter((thread) => thread.frameId === frame.id);
    for (let index = frameThreads.length - 1; index >= 0; index -= 1) {
      const thread = frameThreads[index];
      const anchor = commentPinWorldPosition(
        frame,
        thread,
        thread.layerId ? layerBoxes.get(thread.layerId) : null,
      );
      if (
        Math.abs(point.x - anchor.x) <= radius &&
        Math.abs(point.y - anchor.y) <= radius
      ) {
        return { frameId: frame.id, threadId: thread.id };
      }
    }
  }
  return null;
}

export function pointInsideFrame(
  frame: Pick<DesignFrame, "width" | "height">,
  point: PinPoint,
): boolean {
  return (
    point.x >= 0 &&
    point.y >= 0 &&
    point.x <= frame.width &&
    point.y <= frame.height
  );
}

export function boxRelativeToFrame(
  elementRect: Pick<DOMRect, "left" | "top" | "width" | "height">,
  frameRect: Pick<DOMRect, "left" | "top">,
): PinBox {
  return {
    x: elementRect.left - frameRect.left,
    y: elementRect.top - frameRect.top,
    width: elementRect.width,
    height: elementRect.height,
  };
}
