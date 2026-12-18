// Pure Design Canvas cache helpers: applied-delta patching, newest-wins merging
// and gap detection for `vibegrid:canvas-changed` events. Mirrors the delta
// semantics in desktop/app/src/canvas/edit.rs.

import { patchInlineStyle } from "./canvasGestures";
import type {
  CanvasChangedEvent,
  CanvasExportRow,
  CanvasFrameLayout,
  CanvasLayerDelta,
  CanvasWork,
  DesignFrame,
  DesignLayer,
  DesignLayerEdit,
  DesignLayerTree,
} from "./types";

export function findCanvasFrame(
  work: CanvasWork,
  pageId: string,
  frameId: string,
): DesignFrame | undefined {
  const page = work.pages.find((item) => item.id === pageId);
  return page?.frames.find((frame) => frame.id === frameId);
}

export function cloneLayerTree(tree: DesignLayerTree): DesignLayerTree {
  return {
    roots: [...tree.roots],
    nodes: tree.nodes.map((node) =>
      node.type === "element"
        ? {
            ...node,
            attributes: { ...(node.attributes ?? {}) },
            children: node.children ? [...node.children] : [],
          }
        : { ...node },
    ),
  };
}

function cloneFrame(frame: DesignFrame): DesignFrame {
  return {
    ...frame,
    layers: cloneLayerTree(frame.layers),
  };
}

function cloneWork(work: CanvasWork): CanvasWork {
  return {
    ...work,
    pages: work.pages.map((page) => ({
      ...page,
      // Frame objects are cloned too so in-place layout patches (x/y/hidden/
      // locked/title) never mutate the previous snapshot and memoized frame
      // views receive a new prop identity.
      frames: page.frames.map((frame) => ({ ...frame })),
    })),
  };
}

function findNode(tree: DesignLayerTree, layerId: string): DesignLayer | undefined {
  return tree.nodes.find((node) => node.id === layerId);
}

function detachLayer(tree: DesignLayerTree, layerId: string): boolean {
  const rootIndex = tree.roots.indexOf(layerId);
  if (rootIndex >= 0) {
    tree.roots.splice(rootIndex, 1);
    return true;
  }
  for (const node of tree.nodes) {
    if (node.type !== "element" || !node.children) continue;
    const index = node.children.indexOf(layerId);
    if (index >= 0) {
      node.children.splice(index, 1);
      return true;
    }
  }
  return false;
}

function insertLayer(
  tree: DesignLayerTree,
  layerId: string,
  parentId: string | null | undefined,
  beforeId: string | null | undefined,
): boolean {
  let container: string[];
  if (parentId) {
    const parent = findNode(tree, parentId);
    if (!parent || parent.type !== "element") return false;
    if (!parent.children) parent.children = [];
    container = parent.children;
  } else {
    container = tree.roots;
  }
  const index = beforeId ? container.indexOf(beforeId) : -1;
  if (index >= 0) {
    container.splice(index, 0, layerId);
  } else {
    container.push(layerId);
  }
  return true;
}

function collectSubtree(tree: DesignLayerTree, layerId: string): string[] {
  const ids: string[] = [];
  const stack = [layerId];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    ids.push(current);
    const node = findNode(tree, current);
    if (node && node.type === "element" && node.children) {
      for (const child of node.children) stack.push(child);
    }
  }
  return ids;
}

/** Applies one delta batch to a frame's layer tree in place. */
export function applyDeltaToFrame(
  frame: DesignFrame,
  delta: readonly CanvasLayerDelta[],
): boolean {
  const tree = frame.layers;
  for (const op of delta) {
    switch (op.op) {
      case "set_text": {
        const node = findNode(tree, op.layerId);
        if (!node || node.type !== "text") return false;
        node.text = op.text;
        break;
      }
      case "set_attributes": {
        const node = findNode(tree, op.layerId);
        if (!node || node.type !== "element") return false;
        node.attributes = { ...op.attributes };
        break;
      }
      case "set_frame_style": {
        if (op.style === null || op.style === undefined) {
          delete frame.style;
        } else {
          frame.style = op.style;
        }
        break;
      }
      case "insert_layers": {
        for (const node of op.layers.nodes) {
          if (findNode(tree, node.id)) return false;
        }
        for (const node of op.layers.nodes) {
          tree.nodes.push(
            node.type === "element"
              ? {
                  ...node,
                  attributes: { ...(node.attributes ?? {}) },
                  children: node.children ? [...node.children] : [],
                }
              : { ...node },
          );
        }
        for (const rootId of op.layers.roots) {
          if (!insertLayer(tree, rootId, op.parentId, op.beforeId)) return false;
        }
        break;
      }
      case "move": {
        if (!findNode(tree, op.layerId)) return false;
        if (!detachLayer(tree, op.layerId)) return false;
        if (!insertLayer(tree, op.layerId, op.parentId, op.beforeId)) return false;
        break;
      }
      case "delete": {
        if (!findNode(tree, op.layerId)) return false;
        const subtree = new Set(collectSubtree(tree, op.layerId));
        if (!detachLayer(tree, op.layerId)) return false;
        tree.nodes = tree.nodes.filter((node) => !subtree.has(node.id));
        break;
      }
    }
  }
  return true;
}

export interface CanvasDeltaApplyResult {
  work: CanvasWork;
  applied: boolean;
}

/**
 * Applies a delta for one frame. Returns the original work unchanged with
 * `applied: false` when the page, frame or an operation does not line up; the
 * caller should refetch in that case.
 */
export function applyLayerDeltaToWork(
  work: CanvasWork,
  pageId: string,
  frameId: string,
  delta: readonly CanvasLayerDelta[],
  frameRevision?: number,
): CanvasDeltaApplyResult {
  const pageIndex = work.pages.findIndex((page) => page.id === pageId);
  if (pageIndex < 0) return { work, applied: false };
  const frameIndex = work.pages[pageIndex].frames.findIndex(
    (frame) => frame.id === frameId,
  );
  if (frameIndex < 0) return { work, applied: false };

  const next = cloneWork(work);
  const page = next.pages[pageIndex];
  const frame = cloneFrame(page.frames[frameIndex]);
  if (!applyDeltaToFrame(frame, delta)) {
    return { work, applied: false };
  }
  if (typeof frameRevision === "number") {
    frame.revision = frameRevision;
  } else {
    frame.revision += 1;
  }
  page.frames[frameIndex] = frame;
  return { work: next, applied: true };
}

export type CanvasChangedOutcome =
  | { status: "delta"; work: CanvasWork }
  | { status: "refetch" }
  | { status: "ignore" };

/**
 * Decides how a `vibegrid:canvas-changed` event for a cached work applies.
 * - `ignore`: stale or unrelated event.
 * - `delta`: the event carried a delta that patched the cached frame.
 * - `refetch`: the event cannot be applied locally (missing delta, gap in the
 *   frame revision, unknown page/frame); fetch the work again.
 */
export function applyCanvasChangedEvent(
  work: CanvasWork,
  event: CanvasChangedEvent,
): CanvasChangedOutcome {
  if (event.scope !== "work" || event.workId !== work.id) {
    return { status: "ignore" };
  }
  if (typeof event.updatedAt === "number" && event.updatedAt <= work.updatedAt) {
    return { status: "ignore" };
  }
  if (
    !Array.isArray(event.delta) ||
    !event.pageId ||
    !event.frameId ||
    typeof event.revision !== "number"
  ) {
    return { status: "refetch" };
  }
  const frame = findCanvasFrame(work, event.pageId, event.frameId);
  if (!frame) return { status: "refetch" };
  if (frame.revision + 1 !== event.revision) {
    return { status: "refetch" };
  }
  const applied = applyLayerDeltaToWork(
    work,
    event.pageId,
    event.frameId,
    event.delta,
    event.revision,
  );
  if (!applied.applied) return { status: "refetch" };
  return {
    status: "delta",
    work: { ...applied.work, updatedAt: event.updatedAt ?? work.updatedAt },
  };
}

/** Newest-wins merge for full work snapshots. */
export function mergeCanvasWork(
  current: CanvasWork | undefined,
  incoming: CanvasWork,
): CanvasWork {
  if (!current) return incoming;
  if (incoming.updatedAt < current.updatedAt) return current;
  return incoming;
}

/** Newest-wins comparison for work rows returned by mutations. */
export function shouldAdoptWorkResult(
  current: CanvasWork | undefined,
  incoming: CanvasWork,
): boolean {
  if (!current) return true;
  if (incoming.updatedAt !== current.updatedAt) {
    return incoming.updatedAt > current.updatedAt;
  }
  return incoming !== current;
}

export function updateWorkFrame(
  work: CanvasWork,
  pageId: string,
  frameId: string,
  update: (frame: DesignFrame) => DesignFrame,
): CanvasWork {
  const pageIndex = work.pages.findIndex((page) => page.id === pageId);
  if (pageIndex < 0) return work;
  const page = work.pages[pageIndex];
  const frameIndex = page.frames.findIndex((frame) => frame.id === frameId);
  if (frameIndex < 0) return work;
  const next = cloneWork(work);
  const nextPage = next.pages[pageIndex];
  nextPage.frames[frameIndex] = update(cloneFrame(nextPage.frames[frameIndex]));
  return next;
}

/** Collects a frame's layer IDs in tree order (useful for selection cleanup). */
export function frameLayerIds(frame: DesignFrame): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    ids.push(id);
    const node = findNode(frame.layers, id);
    if (node && node.type === "element") {
      for (const child of node.children ?? []) visit(child);
    }
  };
  for (const root of frame.layers.roots) visit(root);
  return ids;
}

// ---------------------------------------------------------------------------
// Optimistic local application of edits (used while a write is in flight)
// ---------------------------------------------------------------------------

function applyEditToFrame(
  frame: DesignFrame,
  edit: DesignLayerEdit,
): boolean {
  const tree = frame.layers;
  switch (edit.op) {
    case "set_text": {
      const node = findNode(tree, edit.layerId);
      if (!node || node.type !== "text") return false;
      node.text = edit.text;
      return true;
    }
    case "set_styles": {
      const node = findNode(tree, edit.layerId);
      if (!node || node.type !== "element") return false;
      const attributes = { ...(node.attributes ?? {}) };
      const nextStyle = patchInlineStyle(attributes.style, edit.styles);
      if (nextStyle) attributes.style = nextStyle;
      else delete attributes.style;
      node.attributes = attributes;
      return true;
    }
    case "set_frame_styles": {
      const nextStyle = patchInlineStyle(frame.style, edit.styles);
      if (nextStyle) frame.style = nextStyle;
      else delete frame.style;
      return true;
    }
    case "set_attributes": {
      const node = findNode(tree, edit.layerId);
      if (!node || node.type !== "element") return false;
      const attributes = { ...(node.attributes ?? {}) };
      for (const [name, value] of Object.entries(edit.attributes)) {
        if (value === null || value === undefined) delete attributes[name];
        else attributes[name] = value;
      }
      node.attributes = attributes;
      return true;
    }
    case "insert_layers": {
      return applyDeltaToFrame(frame, [
        {
          op: "insert_layers",
          parentId: edit.parentId ?? null,
          beforeId: edit.beforeId ?? null,
          layers: edit.layers,
        },
      ]);
    }
    case "move": {
      return applyDeltaToFrame(frame, [
        {
          op: "move",
          layerId: edit.layerId,
          parentId: edit.parentId ?? null,
          beforeId: edit.beforeId ?? null,
        },
      ]);
    }
    case "delete": {
      return applyDeltaToFrame(frame, [{ op: "delete", layerId: edit.layerId }]);
    }
    default:
      // duplicate / insert_html / replace_html need server-side ids or parsing.
      return false;
  }
}

/**
 * Optimistically applies layer edits to a cached work. Returns `applied: false`
 * (with the original work) when any edit needs server-side parsing or ids.
 */
export function applyLayerEditsOptimistic(
  work: CanvasWork,
  pageId: string,
  frameId: string,
  operations: readonly DesignLayerEdit[],
): CanvasDeltaApplyResult {
  const pageIndex = work.pages.findIndex((page) => page.id === pageId);
  if (pageIndex < 0) return { work, applied: false };
  const frameIndex = work.pages[pageIndex].frames.findIndex(
    (frame) => frame.id === frameId,
  );
  if (frameIndex < 0) return { work, applied: false };
  const next = cloneWork(work);
  const page = next.pages[pageIndex];
  const frame = cloneFrame(page.frames[frameIndex]);
  for (const edit of operations) {
    if (!applyEditToFrame(frame, edit)) {
      return { work, applied: false };
    }
  }
  page.frames[frameIndex] = frame;
  return { work: next, applied: true };
}

/** Optimistically applies frame layout patches (x/y/width/height/...). */
export function applyLayoutOptimistic(
  work: CanvasWork,
  pageId: string,
  frames: readonly CanvasFrameLayout[],
): CanvasDeltaApplyResult {
  const pageIndex = work.pages.findIndex((page) => page.id === pageId);
  if (pageIndex < 0) return { work, applied: false };
  const next = cloneWork(work);
  const page = next.pages[pageIndex];
  for (const patch of frames) {
    const frame = page.frames.find((item) => item.id === patch.frameId);
    if (!frame) return { work, applied: false };
    if (patch.x !== undefined) frame.x = patch.x;
    if (patch.y !== undefined) frame.y = patch.y;
    if (patch.width !== undefined) frame.width = patch.width;
    if (patch.height !== undefined) frame.height = patch.height;
    if (patch.title !== undefined) frame.title = patch.title;
    if (patch.hidden !== undefined) {
      if (patch.hidden) frame.hidden = true;
      else delete frame.hidden;
    }
    if (patch.locked !== undefined) {
      if (patch.locked) frame.locked = true;
      else delete frame.locked;
    }
  }
  return { work: next, applied: true };
}

/** Optimistically patches page-level settings (`exportSettings`). */
export function applyPageSettingsOptimistic(
  work: CanvasWork,
  pageId: string,
  patch: { exportSettings?: Record<string, CanvasExportRow[]> | null },
): CanvasDeltaApplyResult {
  const pageIndex = work.pages.findIndex((page) => page.id === pageId);
  if (pageIndex < 0) return { work, applied: false };
  const next = cloneWork(work);
  const page = next.pages[pageIndex];
  if ("exportSettings" in patch) {
    if (patch.exportSettings == null) {
      delete page.exportSettings;
    } else {
      const settings: Record<string, CanvasExportRow[]> = {};
      for (const [key, rows] of Object.entries(patch.exportSettings)) {
        settings[key] = rows.map((row) => ({ ...row }));
      }
      page.exportSettings = settings;
    }
  }
  return { work: next, applied: true };
}

/** Optimistically removes and/or upserts frames on a page. */
export function applyFramesOptimistic(
  work: CanvasWork,
  pageId: string,
  input: { frames?: readonly DesignFrame[]; removeFrameIds?: readonly string[] },
): CanvasDeltaApplyResult {
  const pageIndex = work.pages.findIndex((page) => page.id === pageId);
  if (pageIndex < 0) return { work, applied: false };
  const next = cloneWork(work);
  const page = next.pages[pageIndex];
  const removeIds = new Set(input.removeFrameIds ?? []);
  if (removeIds.size > 0) {
    page.frames = page.frames.filter((frame) => !removeIds.has(frame.id));
    page.comments = page.comments.filter((thread) => !removeIds.has(thread.frameId));
  }
  for (const incoming of input.frames ?? []) {
    const clone = cloneFrame(incoming);
    const index = page.frames.findIndex((frame) => frame.id === clone.id);
    if (index >= 0) {
      clone.revision = page.frames[index].revision + 1;
      page.frames[index] = clone;
    } else {
      if (clone.revision === 0) clone.revision = 1;
      page.frames.push(clone);
    }
  }
  return { work: next, applied: true };
}
