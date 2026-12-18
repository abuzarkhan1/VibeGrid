// Layer panel tree flattening and drop-target rules for the Design Canvas
// layers panel.

import {
  layerAncestors,
  layerHoldsLayers,
  layerLocation,
  layerSelectionChildren,
  resolveSelectionLayerId,
  topmostLayerIds,
} from "./canvasSelection";
import type { DesignLayer, DesignLayerEdit, DesignLayerTree } from "./types";

export type LayerDropZone = "before" | "inside" | "after";

export interface LayerRow {
  id: string;
  parentId: string | null;
  depth: number;
  index: number;
  node: DesignLayer;
  hasChildren: boolean;
}

/** Depth-first visible rows in paint order (parents before children). */
export function flattenLayerRows(
  tree: DesignLayerTree,
  collapsed?: ReadonlySet<string>,
): LayerRow[] {
  const byId = new Map(tree.nodes.map((node) => [node.id, node]));
  const rows: LayerRow[] = [];
  const visit = (ids: readonly string[], parentId: string | null, depth: number) => {
    ids.forEach((id, index) => {
      const node = byId.get(id);
      if (!node) return;
      const children = layerSelectionChildren(node);
      rows.push({
        id,
        parentId,
        depth,
        index,
        node,
        hasChildren: children.length > 0,
      });
      if (children.length > 0 && !collapsed?.has(id)) {
        visit(children, id, depth + 1);
      }
    });
  };
  visit(tree.roots, null, 0);
  return rows;
}

/** Drop zone within a row: outer quarters reorder, the middle nests. */
export function layerDropZone(
  pointerY: number,
  rowTop: number,
  rowHeight: number,
): LayerDropZone {
  if (rowHeight <= 0) return "after";
  const ratio = (pointerY - rowTop) / rowHeight;
  if (ratio < 0.25) return "before";
  if (ratio > 0.75) return "after";
  return "inside";
}

export function canDropLayer(
  tree: DesignLayerTree,
  draggingId: string,
  targetId: string,
  zone: LayerDropZone,
): boolean {
  if (!draggingId || draggingId === targetId) return false;
  if (resolveSelectionLayerId(tree, draggingId) !== draggingId) return false;
  if (resolveSelectionLayerId(tree, targetId) !== targetId) return false;
  if (layerAncestors(tree, targetId).includes(draggingId)) return false;
  if (zone === "inside") {
    const target = tree.nodes.find((node) => node.id === targetId);
    return layerHoldsLayers(target);
  }
  return true;
}

/**
 * Builds the `move` edit for a layer drop. `before`/`after` keep the target's
 * parent and reorder around it; `inside` appends as the target's last child.
 */
export function moveEditForDrop(
  tree: DesignLayerTree,
  draggingId: string,
  targetId: string,
  zone: LayerDropZone,
): Extract<DesignLayerEdit, { op: "move" }> | null {
  if (!canDropLayer(tree, draggingId, targetId, zone)) return null;
  const location = layerLocation(tree, targetId);
  if (!location) return null;
  if (zone === "inside") {
    return { op: "move", layerId: draggingId, parentId: targetId, beforeId: null };
  }
  if (zone === "before") {
    return {
      op: "move",
      layerId: draggingId,
      parentId: location.parentId,
      beforeId: targetId,
    };
  }
  return {
    op: "move",
    layerId: draggingId,
    parentId: location.parentId,
    beforeId: location.beforeId,
  };
}

/** Computes the `move` edits for moving selected layers up/down one step. */
export function reorderLayerEdits(
  tree: DesignLayerTree,
  layerIds: readonly string[],
  direction: -1 | 1,
): DesignLayerEdit[] {
  const topmost = topmostLayerIds(tree, layerIds);
  const edits: DesignLayerEdit[] = [];
  for (const id of topmost) {
    const location = layerLocation(tree, id);
    if (!location) continue;
    const { siblings, index, parentId } = location;
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= siblings.length) continue;
    if (direction < 0) {
      // Move before the previous sibling.
      edits.push({
        op: "move",
        layerId: id,
        parentId,
        beforeId: siblings[index - 1],
      });
    } else {
      // Move after the next sibling: before whatever follows it.
      const nextNext = siblings[index + 2] ?? null;
      edits.push({
        op: "move",
        layerId: id,
        parentId,
        beforeId: index + 2 >= siblings.length ? null : nextNext,
      });
    }
  }
  return edits;
}
