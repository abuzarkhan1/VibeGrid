// Pure placement helpers for Design Canvas comment pins.
//
// Threads store frame-local coordinates (`x`, `y`). A thread with a
// `layerId` that resolves to a measured layer box is anchored to that layer:
// its pin sits on the layer's top-right corner so it follows the layer when
// it moves. Unanchored pins (or pins whose layer disappeared) sit at the
// stored frame-local point, clamped inside the frame. Dragging a pin always
// detaches it from its layer.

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
/** Distance around a pin's centre that still counts as a click (world px). */
export const COMMENT_PIN_HIT_RADIUS = 15;

/**
 * Screen scale for comment pins: they keep their 26 px screen size down to
 * 50% zoom, then shrink with the canvas to half size at 25% zoom.
 */
export function commentPinScale(zoom: number): number {
  if (!Number.isFinite(zoom) || zoom <= 0) return 0.5;
  return Math.min(1, Math.max(0.5, zoom / 0.5));
}

/** World-space pin size at a zoom so its screen size follows `commentPinScale`. */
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

/** Clamps a frame-local point inside the frame with an inset margin. */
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

/**
 * Frame-local anchor point for a thread's pin. `layerBox` is the anchored
 * layer's frame-local box when it exists.
 */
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

/** World-space point (top-left of the pin's anchor) for a thread's pin. */
export function commentPinWorldPosition(
  frame: DesignFrame,
  thread: Pick<CanvasCommentThread, "x" | "y" | "layerId">,
  layerBox?: PinBox | null,
): PinPoint {
  return frameLocalToWorld(frame, commentPinAnchor(frame, thread, layerBox));
}

/**
 * World-space box of the pin button. The pin is centred horizontally on the
 * anchor and hangs below it, so a pin anchored to a layer's top-right corner
 * sits just outside the layer without covering its content.
 */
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

/**
 * Finds the topmost comment pin under a world-space point. Later frames and
 * later threads in a frame win, matching paint order.
 */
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

/** True when the frame-local point lies inside the frame bounds. */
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

/**
 * Computes a frame-local box for an element relative to the frame's rendered
 * container (used with `getBoundingClientRect` from the editor).
 */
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
