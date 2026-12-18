// Selection model and layer-tree helpers for the Design Canvas editor.
//
// A selection is either frames on the page or layers inside one active frame.
// All helpers are pure so hit rules can be unit tested without a DOM.

import type {
  CanvasPage,
  DesignFrame,
  DesignLayer,
  DesignLayerTree,
} from "./types";

export interface CanvasSelection {
  frameIds: string[];
  layerIds: string[];
  activeFrameId?: string;
}

export const EMPTY_SELECTION: CanvasSelection = {
  frameIds: [],
  layerIds: [],
};

export function emptySelection(): CanvasSelection {
  return { frameIds: [], layerIds: [] };
}

export function sameSelection(
  a: CanvasSelection,
  b: CanvasSelection,
): boolean {
  if (a.activeFrameId !== b.activeFrameId) return false;
  if (a.frameIds.length !== b.frameIds.length) return false;
  if (a.layerIds.length !== b.layerIds.length) return false;
  for (let index = 0; index < a.frameIds.length; index += 1) {
    if (a.frameIds[index] !== b.frameIds[index]) return false;
  }
  for (let index = 0; index < a.layerIds.length; index += 1) {
    if (a.layerIds[index] !== b.layerIds[index]) return false;
  }
  return true;
}

function toggleId(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((entry) => entry !== id) : [...ids, id];
}

export function selectFrame(
  selection: CanvasSelection,
  frameId: string,
  additive = false,
): CanvasSelection {
  if (!additive) {
    return { frameIds: [frameId], layerIds: [], activeFrameId: frameId };
  }
  const frameIds = toggleId(selection.frameIds, frameId);
  return {
    frameIds,
    layerIds: [],
    activeFrameId: frameIds.includes(frameId)
      ? frameId
      : (selection.activeFrameId ?? frameIds[0]),
  };
}

export function selectLayer(
  selection: CanvasSelection,
  frameId: string,
  layerId: string,
  additive = false,
): CanvasSelection {
  if (!additive || selection.activeFrameId !== frameId) {
    return { frameIds: [], layerIds: [layerId], activeFrameId: frameId };
  }
  return {
    frameIds: [],
    layerIds: toggleId(selection.layerIds, layerId),
    activeFrameId: frameId,
  };
}

export function selectFrames(
  frameIds: readonly string[],
  additive = false,
  previous: CanvasSelection = EMPTY_SELECTION,
): CanvasSelection {
  const next = additive
    ? Array.from(new Set([...previous.frameIds, ...frameIds]))
    : Array.from(new Set(frameIds));
  return {
    frameIds: next,
    layerIds: [],
    activeFrameId: next[0],
  };
}

/** Element tags that can never contain child layers. */
export const CANVAS_VOID_TAGS = new Set(["br", "hr", "col", "img", "input"]);

/** Whether a layer is an inline SVG: one leaf on the canvas, its inner nodes not selectable. */
export function isInlineSvgLayer(layer: DesignLayer | undefined): boolean {
  return layer?.type === "element" && layer.tag.toLowerCase() === "svg";
}

/** Whether new layers can be placed inside this layer (not text, void or an inline SVG). */
export function layerHoldsLayers(layer: DesignLayer | undefined): boolean {
  return (
    layer?.type === "element" &&
    !CANVAS_VOID_TAGS.has(layer.tag.toLowerCase()) &&
    !isInlineSvgLayer(layer)
  );
}

/** Element children visible to the editor: an inline SVG is one leaf layer. */
export function layerSelectionChildren(layer: DesignLayer | undefined): string[] {
  if (!layer || layer.type !== "element" || isInlineSvgLayer(layer)) return [];
  return layer.children ?? [];
}

interface SelectionLayerIndex {
  parent: Map<string, string | null>;
  nodes: Map<string, DesignLayer>;
  all: Map<string, DesignLayer>;
  rawParent: Map<string, string | null>;
}

const selectionIndexCache = new WeakMap<DesignLayerTree, SelectionLayerIndex>();

/**
 * The frame's layers as the editor selects them: an inline SVG is indexed
 * as a leaf and its inner nodes are left out, so hit tests, the layers panel,
 * drops, Enter and Tab never reach them. Copies, history, exports and the
 * renderer still read the frame's full tree, so the SVG travels whole.
 */
export function selectionLayerIndex(tree: DesignLayerTree): SelectionLayerIndex {
  const cached = selectionIndexCache.get(tree);
  if (cached) return cached;
  const all = new Map(tree.nodes.map((node) => [node.id, node]));
  const rawParent = new Map<string, string | null>();
  for (const id of tree.roots) rawParent.set(id, null);
  for (const node of tree.nodes) {
    if (node.type !== "element") continue;
    for (const child of node.children ?? []) rawParent.set(child, node.id);
  }
  const parent = new Map<string, string | null>();
  const nodes = new Map<string, DesignLayer>();
  const visit = (id: string, parentId: string | null) => {
    const node = all.get(id);
    if (!node || nodes.has(id)) return;
    parent.set(id, parentId);
    nodes.set(id, node);
    if (node.type === "element" && !isInlineSvgLayer(node)) {
      for (const child of node.children ?? []) visit(child, id);
    }
  };
  for (const id of tree.roots) visit(id, null);
  const index = { parent, nodes, all, rawParent };
  selectionIndexCache.set(tree, index);
  return index;
}

/** Whether `layerId` is a layer the editor can select (not an inner SVG shape). */
export function isSelectionLayer(tree: DesignLayerTree, layerId: string): boolean {
  return selectionLayerIndex(tree).nodes.has(layerId);
}

/**
 * The layer a click, comment or context menu acts on: an inner node of an
 * inline SVG resolves to its SVG layer, since the SVG is one leaf layer.
 */
export function resolveSelectionLayerId(
  tree: DesignLayerTree,
  layerId: string,
): string | null {
  const index = selectionLayerIndex(tree);
  if (!index.all.has(layerId)) return null;
  let current: string | null = layerId;
  const seen = new Set<string>();
  while (current) {
    if (seen.has(current)) return null;
    seen.add(current);
    const node = index.all.get(current);
    if (!node) return null;
    if (isInlineSvgLayer(node)) return current;
    current = index.rawParent.get(current) ?? null;
  }
  return layerId;
}

export function findFrame(
  page: CanvasPage,
  frameId: string | undefined,
): DesignFrame | undefined {
  if (!frameId) return undefined;
  return page.frames.find((frame) => frame.id === frameId);
}

export function findLayer(
  tree: DesignLayerTree,
  layerId: string,
): DesignLayer | undefined {
  return tree.nodes.find((node) => node.id === layerId);
}

export interface LayerLocation {
  parentId: string | null;
  /** Position inside the parent's children (or the tree roots). */
  index: number;
  /** Sibling that follows this layer, or null at the end. */
  beforeId: string | null;
  siblings: string[];
}

export function layerLocation(
  tree: DesignLayerTree,
  layerId: string,
): LayerLocation | null {
  const index = selectionLayerIndex(tree);
  if (!index.nodes.has(layerId)) return null;
  const parentId = index.parent.get(layerId) ?? null;
  if (parentId === null) {
    const rootIndex = tree.roots.indexOf(layerId);
    if (rootIndex < 0) return null;
    return {
      parentId: null,
      index: rootIndex,
      beforeId: tree.roots[rootIndex + 1] ?? null,
      siblings: tree.roots,
    };
  }
  const parent = index.nodes.get(parentId);
  if (!parent || parent.type !== "element") return null;
  const siblings = parent.children ?? [];
  const indexInParent = siblings.indexOf(layerId);
  if (indexInParent < 0) return null;
  return {
    parentId,
    index: indexInParent,
    beforeId: siblings[indexInParent + 1] ?? null,
    siblings,
  };
}

/** Ancestor layer ids from the root down to the layer's direct parent. */
export function layerAncestors(
  tree: DesignLayerTree,
  layerId: string,
): string[] {
  const index = selectionLayerIndex(tree);
  const chain: string[] = [];
  let current = index.parent.get(layerId) ?? null;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    seen.add(current);
    chain.unshift(current);
    current = index.parent.get(current) ?? null;
  }
  return chain;
}

export function layerDepth(tree: DesignLayerTree, layerId: string): number {
  return layerAncestors(tree, layerId).length;
}

/**
 * Every id in the layer's subtree, starting with the layer itself. Walks the
 * full tree so an inline SVG travels with its inner shapes for copy, undo
 * and drag operations.
 */
export function layerSubtreeIds(
  tree: DesignLayerTree,
  layerId: string,
): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const stack = [layerId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    ids.push(current);
    const node = findLayer(tree, current);
    if (node && node.type === "element" && node.children) {
      for (let index = node.children.length - 1; index >= 0; index -= 1) {
        stack.push(node.children[index]);
      }
    }
  }
  return ids;
}

export interface ExtractedLayerSubtree {
  tree: DesignLayerTree;
  parentId: string | null;
  beforeId: string | null;
}

/** Copies one layer and its descendants out of `tree` (for undo/clipboard). */
export function extractLayerSubtree(
  tree: DesignLayerTree,
  layerId: string,
): ExtractedLayerSubtree | null {
  const location = layerLocation(tree, layerId);
  if (!location) return null;
  const ids = new Set(layerSubtreeIds(tree, layerId));
  const nodes: DesignLayer[] = [];
  for (const node of tree.nodes) {
    if (!ids.has(node.id)) continue;
    nodes.push(
      node.type === "element"
        ? {
            ...node,
            attributes: { ...(node.attributes ?? {}) },
            children: node.children ? [...node.children] : [],
          }
        : { ...node },
    );
  }
  return {
    tree: { roots: [layerId], nodes },
    parentId: location.parentId,
    beforeId: location.beforeId,
  };
}

export function layerLabel(layer: DesignLayer): string {
  if (layer.type === "text") {
    const text = layer.text.replace(/\s+/g, " ").trim();
    if (!text) return "Text";
    return text.length > 28 ? `${text.slice(0, 27)}…` : text;
  }
  const dataName = layer.attributes?.["data-name"]?.trim();
  if (dataName) return dataName;
  const tag = layer.tag.toLowerCase();
  if (tag === "svg") {
    const name = layer.attributes?.["aria-label"]?.trim();
    return name ? `SVG · ${name.slice(0, 32)}` : "SVG";
  }
  const className = layer.attributes?.class?.trim();
  if (className) {
    const first = className.split(/\s+/)[0];
    return `${tag}.${first}`;
  }
  return tag;
}

/** True when an element layer carries the `hidden` attribute. */
export function isLayerHidden(layer: DesignLayer): boolean {
  return (
    layer.type === "element" &&
    layer.attributes !== undefined &&
    Object.prototype.hasOwnProperty.call(layer.attributes, "hidden")
  );
}

/** Topmost frame whose bounds contain `point`; hidden frames are skipped. */
export function hitFrameAt(
  frames: readonly DesignFrame[],
  point: { x: number; y: number },
): DesignFrame | null {
  for (let index = frames.length - 1; index >= 0; index -= 1) {
    const frame = frames[index];
    if (frame.hidden) continue;
    if (
      point.x >= frame.x &&
      point.y >= frame.y &&
      point.x <= frame.x + frame.width &&
      point.y <= frame.y + frame.height
    ) {
      return frame;
    }
  }
  return null;
}

/** Ids of visible frames whose bounds intersect `rect`. */
export function framesIntersecting(
  frames: readonly DesignFrame[],
  rect: { x: number; y: number; width: number; height: number },
): string[] {
  const left = Math.min(rect.x, rect.x + rect.width);
  const right = Math.max(rect.x, rect.x + rect.width);
  const top = Math.min(rect.y, rect.y + rect.height);
  const bottom = Math.max(rect.y, rect.y + rect.height);
  return frames
    .filter((frame) => {
      if (frame.hidden) return false;
      return (
        frame.x <= right &&
        frame.x + frame.width >= left &&
        frame.y <= bottom &&
        frame.y + frame.height >= top
      );
    })
    .map((frame) => frame.id);
}

/** Drops ids that no longer exist on the page or in the active frame. */
export function pruneSelection(
  selection: CanvasSelection,
  page: CanvasPage | undefined,
): CanvasSelection {
  if (!page) return emptySelection();
  const frameIds = selection.frameIds.filter((id) =>
    page.frames.some((frame) => frame.id === id),
  );
  const active = findFrame(page, selection.activeFrameId);
  const layerIds = active
    ? selection.layerIds.filter((id) =>
        isSelectionLayer(active.layers, id),
      )
    : [];
  const activeFrameId = active?.id ?? frameIds[0];
  if (
    frameIds.length === selection.frameIds.length &&
    layerIds.length === selection.layerIds.length &&
    activeFrameId === selection.activeFrameId
  ) {
    return selection;
  }
  return { frameIds, layerIds, activeFrameId };
}

/** Removes ids whose ancestor is also in `layerIds`. */
export function topmostLayerIds(
  tree: DesignLayerTree,
  layerIds: readonly string[],
): string[] {
  const selected = new Set(layerIds);
  return layerIds.filter((id) => {
    if (!selected.has(id)) return false;
    return !layerAncestors(tree, id).some((ancestor) => selected.has(ancestor));
  });
}

export function isTextLayer(layer: DesignLayer | undefined): layer is Extract<
  DesignLayer,
  { type: "text" }
> {
  return layer?.type === "text";
}
