// On-canvas measurement maths for the Design Canvas editor: the Alt distance
// lines between the selection and a hovered layer (or its parent), and the
// size badge text with its sizing-mode prefixes.

export interface MeasureRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MeasureLine {
  axis: "x" | "y";
  /** Coordinate of the line: x for a vertical line, y for a horizontal one. */
  x: number;
  y: number;
  from: number;
  to: number;
  /** Distance in design pixels. */
  value: number;
}

interface Edges {
  left: number;
  right: number;
  top: number;
  bottom: number;
  cx: number;
  cy: number;
}

const edges = (rect: MeasureRect): Edges => ({
  left: rect.x,
  right: rect.x + rect.width,
  top: rect.y,
  bottom: rect.y + rect.height,
  cx: rect.x + rect.width / 2,
  cy: rect.y + rect.height / 2,
});

const holds = (outer: Edges, inner: Edges): boolean =>
  inner.left >= outer.left &&
  inner.top >= outer.top &&
  inner.right <= outer.right &&
  inner.bottom <= outer.bottom;

/**
 * Distance lines from the selection to the measured target: the four gaps to
 * the parent when one holds the other, otherwise the horizontal and vertical
 * gaps between their facing edges.
 */
export function measureDistances(
  selection: MeasureRect,
  target: MeasureRect,
  zoom = 1,
): MeasureLine[] {
  const s = edges(selection);
  const t = edges(target);
  const lines: MeasureLine[] = [];
  const minLength = 0.5 / Math.max(0.01, zoom);
  const push = (axis: "x" | "y", at: number, from: number, to: number) => {
    const length = to - from;
    if (length < minLength) return;
    lines.push({
      axis,
      x: axis === "y" ? at : 0,
      y: axis === "x" ? at : 0,
      from,
      to,
      value: Math.round(length),
    });
  };
  const nested = holds(t, s)
    ? { outer: t, inner: s }
    : holds(s, t)
      ? { outer: s, inner: t }
      : null;
  if (nested) {
    const { outer, inner } = nested;
    push("y", inner.cx, outer.top, inner.top);
    push("y", inner.cx, inner.bottom, outer.bottom);
    push("x", inner.cy, outer.left, inner.left);
    push("x", inner.cy, inner.right, outer.right);
    return lines;
  }
  const overlapTop = Math.max(s.top, t.top);
  const overlapBottom = Math.min(s.bottom, t.bottom);
  const lineY = overlapBottom > overlapTop ? (overlapTop + overlapBottom) / 2 : s.cy;
  if (s.right <= t.left) push("x", lineY, s.right, t.left);
  else if (t.right <= s.left) push("x", lineY, t.right, s.left);
  const overlapLeft = Math.max(s.left, t.left);
  const overlapRight = Math.min(s.right, t.right);
  const lineX = overlapRight > overlapLeft ? (overlapLeft + overlapRight) / 2 : s.cx;
  if (s.bottom <= t.top) push("y", lineX, s.bottom, t.top);
  else if (t.bottom <= s.top) push("y", lineX, t.bottom, s.top);
  return lines;
}

export type CanvasSizingName = "fixed" | "fit" | "fill" | "relative";

/** "W × H", each side prefixed with its sizing mode when that is not fixed. */
export function sizeBadgeText(
  rect: { width: number; height: number },
  modes?: { width: CanvasSizingName; height: CanvasSizingName } | null,
): string {
  const side = (value: number, mode: CanvasSizingName | undefined): string => {
    const rounded = String(Math.round(value));
    if (!mode || mode === "fixed") return rounded;
    const name = mode === "fit" ? "Fit" : mode === "fill" ? "Fill" : "Relative";
    return `${name} ${rounded}`;
  };
  return `${side(rect.width, modes?.width)} × ${side(rect.height, modes?.height)}`;
}

/** Sizing mode implied by a declared width/height value, or null when fixed. */
export function sizingModeFromStyle(
  value: string | undefined,
): CanvasSizingName | null {
  const normalized = (value ?? "").trim().toLowerCase();
  if (!normalized) return null;
  if (
    normalized === "fit-content" ||
    normalized === "max-content" ||
    normalized === "min-content"
  ) {
    return "fit";
  }
  const percent = /^(-?(?:\d+\.?\d*|\.\d+))%$/.exec(normalized);
  if (percent) return Number(percent[1]) === 100 ? "fill" : "relative";
  return null;
}
