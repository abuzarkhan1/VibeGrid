// Pure geometry for Design Canvas pointer gestures: frame/layer resize,
// drag offsets with axis lock, marquee rectangles and inline-style patches.

import type { DesignFrame, DesignLayer, DesignLayerTree } from "./types";

export type ResizeHandle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export const RESIZE_HANDLES: readonly ResizeHandle[] = [
  "nw",
  "n",
  "ne",
  "e",
  "se",
  "s",
  "sw",
  "w",
];

export interface GestureRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GesturePoint {
  x: number;
  y: number;
}

export function rectFromPoints(a: GesturePoint, b: GesturePoint): GestureRect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

export function rectFromDrag(
  start: GesturePoint,
  current: GesturePoint,
  minSize = 1,
): GestureRect {
  const rect = rectFromPoints(start, current);
  return {
    x: rect.x,
    y: rect.y,
    width: Math.max(minSize, rect.width),
    height: Math.max(minSize, rect.height),
  };
}

export function rectsIntersect(a: GestureRect, b: GestureRect): boolean {
  return (
    a.x <= b.x + b.width &&
    a.x + a.width >= b.x &&
    a.y <= b.y + b.height &&
    a.y + a.height >= b.y
  );
}

export function pointInRect(point: GesturePoint, rect: GestureRect): boolean {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}

/**
 * Resizes `start` by dragging `handle` with a world-space delta. The opposite
 * edge stays fixed and the rect never shrinks below `minSize`.
 */
export function resizeRect(
  start: GestureRect,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  minSize = 1,
): GestureRect {
  let left = start.x;
  let top = start.y;
  let right = start.x + start.width;
  let bottom = start.y + start.height;

  if (handle.includes("w")) left = Math.min(right - minSize, start.x + dx);
  if (handle.includes("e")) right = Math.max(left + minSize, start.x + start.width + dx);
  if (handle.includes("n")) top = Math.min(bottom - minSize, start.y + dy);
  if (handle.includes("s")) {
    bottom = Math.max(top + minSize, start.y + start.height + dy);
  }

  return {
    x: left,
    y: top,
    width: Math.max(minSize, right - left),
    height: Math.max(minSize, bottom - top),
  };
}

/** Shift-drag axis lock: zero the smaller of the two deltas. */
export function lockAxis(dx: number, dy: number): GesturePoint {
  return Math.abs(dx) >= Math.abs(dy) ? { x: dx, y: 0 } : { x: 0, y: dy };
}

export function axisLockedDelta(
  dx: number,
  dy: number,
  locked: boolean,
): GesturePoint {
  if (!locked) return { x: dx, y: dy };
  return Math.abs(dx) >= Math.abs(dy) ? { x: dx, y: 0 } : { x: 0, y: dy };
}

export function snapToGrid(value: number, grid: number): number {
  if (!Number.isFinite(grid) || grid <= 0) return value;
  return Math.round(value / grid) * grid;
}

export function roundTo(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function clampFrameToLimits(
  rect: GestureRect,
  limits: { maxWidth: number; maxHeight: number; minSize: number },
): GestureRect {
  const width = Math.min(limits.maxWidth, Math.max(limits.minSize, rect.width));
  const height = Math.min(limits.maxHeight, Math.max(limits.minSize, rect.height));
  return { ...rect, width, height };
}

// ---------------------------------------------------------------------------
// Inline style helpers
// ---------------------------------------------------------------------------

/** Parses an inline style string into lower-cased property -> value pairs. */
export function parseInlineStyle(
  style: string | null | undefined,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!style) return result;
  let depth = 0;
  let quote: string | null = null;
  let current = "";
  const flush = () => {
    const declaration = current.trim();
    current = "";
    if (!declaration) return;
    const colon = declaration.indexOf(":");
    if (colon <= 0) return;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim();
    if (!property || !value) return;
    result[property] = value;
  };
  for (const char of style) {
    if (quote) {
      current += char;
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === "(") depth += 1;
    if (char === ")") depth = Math.max(0, depth - 1);
    if (char === ";" && depth === 0) {
      flush();
      continue;
    }
    current += char;
  }
  flush();
  return result;
}

export function serializeInlineStyle(
  declarations: Record<string, string>,
): string {
  return Object.entries(declarations)
    .filter(([, value]) => value !== "")
    .map(([property, value]) => `${property}: ${value}`)
    .join("; ");
}

/**
 * Applies `changes` to an inline style string. A `null` or empty value removes
 * the declaration. Returns the new style string (possibly empty).
 */
export function patchInlineStyle(
  style: string | null | undefined,
  changes: Record<string, string | null>,
): string {
  const declarations = parseInlineStyle(style);
  for (const [property, value] of Object.entries(changes)) {
    const key = property.toLowerCase();
    if (value === null || value === "") delete declarations[key];
    else declarations[key] = value;
  }
  return serializeInlineStyle(declarations);
}

/**
 * Computes `set_styles` operations for a layer's style attribute: only the
 * properties in `changes` are touched, and the returned record has `null`
 * for removed declarations.
 */
export function styleAttributeChanges(
  layer: Extract<DesignLayer, { type: "element" }> | undefined,
  changes: Record<string, string | null>,
): Record<string, string | null> | null {
  if (!layer) return null;
  const before = parseInlineStyle(layer.attributes?.style);
  const after = { ...before };
  const record: Record<string, string | null> = {};
  for (const [property, value] of Object.entries(changes)) {
    const key = property.toLowerCase();
    if (value === null || value === "") {
      if (key in after) {
        delete after[key];
        record[key] = null;
      }
      continue;
    }
    if (after[key] !== value) {
      after[key] = value;
      record[key] = value;
    }
  }
  return Object.keys(record).length > 0 ? record : null;
}

export function frameToRect(
  frame: Pick<DesignFrame, "x" | "y" | "width" | "height">,
): GestureRect {
  return { x: frame.x, y: frame.y, width: frame.width, height: frame.height };
}

export interface FrameMoveOrigin {
  frameId: string;
  x: number;
  y: number;
}

export function movedFramePositions(
  origins: readonly FrameMoveOrigin[],
  dx: number,
  dy: number,
  axisLock = false,
): Array<{ frameId: string; x: number; y: number }> {
  const delta = axisLockedDelta(dx, dy, axisLock);
  return origins.map((origin) => ({
    frameId: origin.frameId,
    x: roundTo(origin.x + delta.x),
    y: roundTo(origin.y + delta.y),
  }));
}

// ---------------------------------------------------------------------------
// Rotation helpers
// ---------------------------------------------------------------------------

/** Rotation snaps to this many degrees while Shift is held. */
export const ROTATE_SNAP_DEGREES = 15;

const ROTATE_FN_PATTERN =
  /rotate\(\s*([+-]?(?:\d+\.?\d*|\.\d+))(deg|rad|grad|turn)\s*\)/i;
const ROTATE_FN_GLOBAL =
  /rotate\(\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:deg|rad|grad|turn)\s*\)/gi;
const ANGLE_PATTERN = /^([+-]?(?:\d+\.?\d*|\.\d+))(deg|rad|grad|turn)$/i;

function angleToDegrees(value: number, unit: string): number {
  switch (unit.toLowerCase()) {
    case "rad":
      return (value * 180) / Math.PI;
    case "grad":
      return value * 0.9;
    case "turn":
      return value * 360;
    default:
      return value;
  }
}

/** Normalizes an angle into (-180, 180] degrees, rounded to 2 decimals. */
export function normalizeRotation(degrees: number): number {
  if (!Number.isFinite(degrees)) return 0;
  let normalized = ((degrees % 360) + 360) % 360;
  if (normalized > 180) normalized -= 360;
  const rounded = Math.round(normalized * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Which declaration currently carries the layer rotation, if any. */
export function rotationSource(
  style: string | null | undefined,
): "rotate" | "transform" | null {
  const declarations = parseInlineStyle(style);
  const rotate = declarations.rotate?.trim();
  if (rotate && rotate.toLowerCase() !== "none") return "rotate";
  const transform = declarations.transform ?? "";
  if (ROTATE_FN_PATTERN.test(transform)) return "transform";
  return null;
}

/**
 * Reads the layer rotation in degrees from an inline style. Understands both
 * the individual `rotate` property and `rotate(...)` inside `transform`
 * (deg/rad/grad/turn units).
 */
export function rotationFromStyle(style: string | null | undefined): number {
  const declarations = parseInlineStyle(style);
  const rotate = declarations.rotate?.trim();
  if (rotate && rotate.toLowerCase() !== "none") {
    const match = ANGLE_PATTERN.exec(rotate);
    if (match) {
      return normalizeRotation(angleToDegrees(Number.parseFloat(match[1]), match[2]));
    }
  }
  const transform = declarations.transform ?? "";
  const match = ROTATE_FN_PATTERN.exec(transform);
  if (match) {
    return normalizeRotation(angleToDegrees(Number.parseFloat(match[1]), match[2]));
  }
  return 0;
}

/**
 * Style changes that set a layer's rotation to `degrees` (0 clears it).
 * Keeps the declaration the layer already uses: a standalone `rotate`
 * property stays `rotate`, otherwise the angle is folded into `transform`
 * while preserving any other transform functions.
 */
export function rotationStyleChanges(
  style: string | null | undefined,
  degrees: number,
): Record<string, string | null> {
  const declarations = parseInlineStyle(style);
  const normalized = normalizeRotation(degrees);
  const rotate = declarations.rotate?.trim();
  if (rotate && rotate.toLowerCase() !== "none") {
    return { rotate: normalized === 0 ? null : `${normalized}deg` };
  }
  const transform = declarations.transform ?? "";
  const stripped = transform.replace(ROTATE_FN_GLOBAL, "").replace(/\s+/g, " ").trim();
  const next =
    normalized === 0
      ? stripped
      : stripped
        ? `${stripped} rotate(${normalized}deg)`
        : `rotate(${normalized}deg)`;
  if (next === transform) return {};
  return next ? { transform: next } : { transform: null };
}

/** Rotates `point` around `center` by `degrees` clockwise (screen space). */
export function rotatePointAround(
  center: GesturePoint,
  point: GesturePoint,
  degrees: number,
): GesturePoint {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos,
  };
}

/** Angle of `point` relative to `center`, in degrees. */
export function pointerAngleDegrees(center: GesturePoint, point: GesturePoint): number {
  return (Math.atan2(point.y - center.y, point.x - center.x) * 180) / Math.PI;
}

/** Rounds an angle to the nearest `snap` degrees and normalizes it. */
export function snapRotation(degrees: number, snap = ROTATE_SNAP_DEGREES): number {
  if (!Number.isFinite(snap) || snap <= 0) return normalizeRotation(degrees);
  return normalizeRotation(Math.round(degrees / snap) * snap);
}

/**
 * Computes the rotation for a pointer drag around `center`: the pointer angle
 * delta is added to `startRotation`, optionally snapped to 15° steps.
 */
export function rotationGestureDegrees(
  startRotation: number,
  center: GesturePoint,
  start: GesturePoint,
  current: GesturePoint,
  snap = false,
): number {
  const delta = pointerAngleDegrees(center, current) - pointerAngleDegrees(center, start);
  const next = startRotation + delta;
  return snap ? snapRotation(next) : normalizeRotation(next);
}

export function findLayerNode(
  tree: DesignLayerTree,
  layerId: string,
): DesignLayer | undefined {
  return tree.nodes.find((node) => node.id === layerId);
}

/** The flex spacing handles: a padding side, or the gap along the main axis. */
export type SpacingHandle =
  | "padding-top"
  | "padding-right"
  | "padding-bottom"
  | "padding-left"
  | "gap";

/**
 * The value a spacing handle drag sets, in whole design pixels: padding grows
 * as its handle moves inward, the gap as its handle moves along the main axis.
 * Never negative.
 */
export function spacingValue(
  origin: number,
  handle: SpacingHandle,
  delta: { x: number; y: number },
  row: boolean,
): number {
  const change =
    handle === "padding-left"
      ? delta.x
      : handle === "padding-right"
        ? -delta.x
        : handle === "padding-top"
          ? delta.y
          : handle === "padding-bottom"
            ? -delta.y
            : row
              ? delta.x
              : delta.y;
  return Math.max(0, Math.round(origin + change));
}
