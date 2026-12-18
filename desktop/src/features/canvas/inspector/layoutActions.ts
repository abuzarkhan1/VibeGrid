// Pure layout helpers for the Design Canvas inspector: select option lists,
// selection bounds and alignment/distribution style changes for absolutely
// positioned layers.

export const DISPLAY_OPTIONS = [
  "block",
  "inline",
  "inline-block",
  "flex",
  "inline-flex",
  "grid",
  "inline-grid",
  "none",
] as const;

export const POSITION_OPTIONS = ["static", "relative", "absolute", "sticky"] as const;

export const FLEX_DIRECTION_OPTIONS = [
  "row",
  "row-reverse",
  "column",
  "column-reverse",
] as const;

export const FLEX_WRAP_OPTIONS = ["nowrap", "wrap", "wrap-reverse"] as const;

export const ALIGN_ITEMS_OPTIONS = [
  "stretch",
  "flex-start",
  "center",
  "flex-end",
  "baseline",
] as const;

export const JUSTIFY_CONTENT_OPTIONS = [
  "flex-start",
  "center",
  "flex-end",
  "space-between",
  "space-around",
  "space-evenly",
] as const;

export const TEXT_ALIGN_OPTIONS = ["left", "center", "right", "justify"] as const;

export const FONT_WEIGHT_OPTIONS = [100, 200, 300, 400, 500, 600, 700, 800, 900] as const;

export const BLEND_MODE_OPTIONS = [
  "normal",
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "color-dodge",
  "color-burn",
  "hard-light",
  "soft-light",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
] as const;

export type AlignEdge = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";

export interface LayoutRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function selectionBounds(rects: readonly LayoutRect[]): LayoutRect | null {
  if (rects.length === 0) return null;
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const rect of rects) {
    left = Math.min(left, rect.x);
    top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.width);
    bottom = Math.max(bottom, rect.y + rect.height);
  }
  if (!Number.isFinite(left)) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Alignment style changes for absolutely positioned layers inside a frame.
 * Each returned entry maps a layer id to `left`/`top` declarations (px).
 */
export function alignmentChanges(
  entries: ReadonlyArray<{ id: string; rect: LayoutRect }>,
  container: { width: number; height: number },
  edge: AlignEdge,
): Record<string, { left?: string; top?: string }> {
  const bounds = selectionBounds(entries.map((entry) => entry.rect));
  const changes: Record<string, { left?: string; top?: string }> = {};
  if (!bounds) return changes;
  for (const entry of entries) {
    const next: { left?: string; top?: string } = {};
    switch (edge) {
      case "left":
        next.left = `${Math.round(bounds.x)}px`;
        break;
      case "hcenter": {
        const center = bounds.x + bounds.width / 2;
        next.left = `${Math.round(center - entry.rect.width / 2)}px`;
        break;
      }
      case "right":
        next.left = `${Math.round(bounds.x + bounds.width - entry.rect.width)}px`;
        break;
      case "top":
        next.top = `${Math.round(bounds.y)}px`;
        break;
      case "vcenter": {
        const center = bounds.y + bounds.height / 2;
        next.top = `${Math.round(center - entry.rect.height / 2)}px`;
        break;
      }
      case "bottom":
        next.top = `${Math.round(bounds.y + bounds.height - entry.rect.height)}px`;
        break;
    }
    changes[entry.id] = next;
  }
  void container;
  return changes;
}

/** Evenly distributes layers between the first and last along an axis. */
export function distributionChanges(
  entries: ReadonlyArray<{ id: string; rect: LayoutRect }>,
  axis: "horizontal" | "vertical",
): Record<string, { left?: string; top?: string }> {
  const changes: Record<string, { left?: string; top?: string }> = {};
  if (entries.length < 3) return changes;
  const key = axis === "horizontal" ? "x" : "y";
  const sizeKey = axis === "horizontal" ? "width" : "height";
  const sorted = [...entries].sort((a, b) => a.rect[key] - b.rect[key]);
  const first = sorted[0].rect;
  const last = sorted[sorted.length - 1].rect;
  const span = last[key] + last[sizeKey] - first[key];
  const total = sorted.reduce((sum, entry) => sum + entry.rect[sizeKey], 0);
  const gap = (span - total) / (sorted.length - 1);
  let cursor = first[key];
  for (const entry of sorted) {
    const value = `${Math.round(cursor)}px`;
    changes[entry.id] = axis === "horizontal" ? { left: value } : { top: value };
    cursor += entry.rect[sizeKey] + gap;
  }
  return changes;
}

/** Resolves a percentage or px length against a frame dimension. */
export function resolveLayoutLength(
  raw: string | null | undefined,
  basis: number,
): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = /^(-?(?:\d+\.?\d*|\.\d+))(px|%)?$/.exec(trimmed);
  if (!match) return null;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value)) return null;
  if (match[2] === "%") return (value / 100) * basis;
  return value;
}
