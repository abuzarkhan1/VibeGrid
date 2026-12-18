// Pure target resolution for the Design Canvas inspector: maps the current
// selection to element style targets (text layers resolve to their parent
// element; a frame selection edits the frame root style) and collects the
// unique colors used by those targets.

import { parseInlineStyle } from "../model/canvasGestures";
import {
  findLayer,
  isInlineSvgLayer,
  type CanvasSelection,
} from "../model/canvasSelection";
import type { DesignFrame, DesignLayer } from "../model/types";
import { colorToCss, formatHex, parseColor, type Rgba } from "./inspectorColor";

export type ElementLayer = Extract<DesignLayer, { type: "element" }>;

export interface InspectorTarget {
  id: string;
  kind: "layer" | "frame";
  style: Record<string, string>;
  layer?: ElementLayer;
}

export function parentLayerId(
  frame: DesignFrame,
  layerId: string,
): string | null {
  for (const node of frame.layers.nodes) {
    if (node.type !== "element" || !node.children) continue;
    if (node.children.includes(layerId)) return node.id;
  }
  return null;
}

/**
 * Element layers addressed by the selection. Text layers resolve to their
 * parent element because text layers carry no style map of their own.
 */
export function resolveElementTargets(
  frame: DesignFrame | null,
  selection: CanvasSelection,
): ElementLayer[] {
  if (!frame) return [];
  if (selection.activeFrameId && selection.activeFrameId !== frame.id) return [];
  const output: ElementLayer[] = [];
  const seen = new Set<string>();
  for (const layerId of selection.layerIds) {
    const node = findLayer(frame.layers, layerId);
    if (!node) continue;
    let elementId: string | null = null;
    if (node.type === "element") elementId = node.id;
    else elementId = parentLayerId(frame, layerId);
    if (!elementId || seen.has(elementId)) continue;
    const element = findLayer(frame.layers, elementId);
    if (element?.type !== "element") continue;
    seen.add(elementId);
    output.push(element);
  }
  return output;
}

export function inspectorTargets(
  frame: DesignFrame | null,
  selection: CanvasSelection,
): InspectorTarget[] {
  if (!frame) return [];
  const layers = resolveElementTargets(frame, selection);
  if (layers.length > 0) {
    return layers.map((layer) => ({
      id: layer.id,
      kind: "layer",
      style: parseInlineStyle(layer.attributes?.style),
      layer,
    }));
  }
  const frameSelected =
    selection.layerIds.length === 0 &&
    (selection.frameIds.includes(frame.id) ||
      (selection.frameIds.length > 0 && selection.activeFrameId === frame.id));
  if (frameSelected) {
    return [
      {
        id: frame.id,
        kind: "frame",
        style: parseInlineStyle(frame.style),
      },
    ];
  }
  return [];
}

/** True when the layer's subtree contains at least one text layer. */
export function targetHasText(frame: DesignFrame, layer: ElementLayer): boolean {
  const stack = [...(layer.children ?? [])];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = findLayer(frame.layers, id);
    if (!node) continue;
    if (node.type === "text") return true;
    if (node.type === "element" && !isInlineSvgLayer(node)) {
      stack.push(...(node.children ?? []));
    }
  }
  return false;
}

export const COLOR_STYLE_PROPERTIES = [
  "background-color",
  "color",
  "border-color",
  "border-top-color",
  "border-right-color",
  "border-bottom-color",
  "border-left-color",
  "outline-color",
  "text-decoration-color",
  "-webkit-text-stroke-color",
  "caret-color",
] as const;

export interface SelectionColorEntry {
  /** Canonical hex string including alpha when translucent. */
  css: string;
  color: Rgba;
  /** Style properties that use this color (in declaration order). */
  properties: string[];
}

/**
 * Collects unique colors used by the targets' own style declarations, in
 * first-seen order. Non-color values (gradients, keywords like `inherit`)
 * are ignored.
 */
export function collectSelectionColors(
  targets: readonly Pick<InspectorTarget, "style">[],
): SelectionColorEntry[] {
  const entries = new Map<string, SelectionColorEntry>();
  for (const target of targets) {
    for (const property of COLOR_STYLE_PROPERTIES) {
      const raw = target.style[property];
      if (!raw) continue;
      const color = parseColor(raw);
      if (!color) continue;
      const key = formatHex(color, true);
      let entry = entries.get(key);
      if (!entry) {
        entry = { css: key, color, properties: [] };
        entries.set(key, entry);
      }
      if (!entry.properties.includes(property)) entry.properties.push(property);
    }
  }
  return [...entries.values()];
}

/** Formats a color for a style declaration (hex when opaque, rgba otherwise). */
export function selectionColorCss(color: Rgba): string {
  return colorToCss(color);
}
