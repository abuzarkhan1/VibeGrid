import type { CanvasCamera, CanvasRect } from "../../model/canvasCamera";
import { screenToWorld, worldToScreen } from "../../model/canvasCamera";
import type {
  RichTextFormat,
  RichTextRun,
  RichTextStylePatch,
} from "../../model/canvasRichText";
import {
  findLayer,
  isInlineSvgLayer,
  isSelectionLayer,
  layerSelectionChildren,
  layerSubtreeIds,
} from "../../model/canvasSelection";
import type { DesignFrame, DesignLayerTree } from "../../model/types";

export interface CanvasTextEditState {
  frameId: string;
  layerId: string;
  blockId: string;
  text: string;
  runs: RichTextRun[];
  base: RichTextFormat;
  rect: CanvasRect;
  fontSizePx: number;
  selectionStart: number;
  selectionEnd: number;
  pendingFormat: RichTextStylePatch | null;
}

export function findEditableTextLayer(
  tree: DesignLayerTree,
  elementLayerId: string,
): string | null {
  const layer = findLayer(tree, elementLayerId);
  if (!layer) return null;
  if (layer.type === "text") {
    return isSelectionLayer(tree, layer.id) ? layer.id : null;
  }
  if (layer.type !== "element" || isInlineSvgLayer(layer)) return null;
  const stack = [...layerSelectionChildren(layer)];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const id = stack.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const child = findLayer(tree, id);
    if (!child) continue;
    if (child.type === "text") {
      return isSelectionLayer(tree, child.id) ? child.id : null;
    }
    if (child.type === "element" && !isInlineSvgLayer(child)) {
      stack.push(...(child.children ?? []));
    }
  }
  return null;
}

export function normalizeTextEdit(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

export function textEditChanged(next: string, original: string): boolean {
  return normalizeTextEdit(next) !== normalizeTextEdit(original);
}

export function screenRectForElement(
  element: Element,
  viewportRect: DOMRect,
  camera: CanvasCamera,
): CanvasRect {
  const rect = element.getBoundingClientRect();
  const left = rect.left - viewportRect.left;
  const top = rect.top - viewportRect.top;
  const world = screenToWorld(camera, { x: left, y: top });
  return {
    x: world.x,
    y: world.y,
    width: Math.max(1, rect.width / camera.zoom),
    height: Math.max(1, rect.height / camera.zoom),
  };
}

export function worldRectToScreen(
  rect: CanvasRect,
  camera: CanvasCamera,
): CanvasRect {
  const origin = worldToScreen(camera, { x: rect.x, y: rect.y });
  return {
    x: origin.x,
    y: origin.y,
    width: rect.width * camera.zoom,
    height: rect.height * camera.zoom,
  };
}

export function fontSizeForElement(element: Element): number {
  const view = element.ownerDocument.defaultView;
  if (!view) return 16;
  const size = Number.parseFloat(view.getComputedStyle(element).fontSize);
  return Number.isFinite(size) && size > 0 ? Math.min(72, Math.max(10, size)) : 16;
}

export function textLayerIdsForFrame(frame: DesignFrame): string[] {
  return frame.layers.nodes
    .filter(
      (node) =>
        node.type === "text" && isSelectionLayer(frame.layers, node.id),
    )
    .map((node) => node.id);
}

export function draggedSubtreeIds(
  tree: DesignLayerTree,
  layerId: string,
): Set<string> {
  return new Set(layerSubtreeIds(tree, layerId));
}
