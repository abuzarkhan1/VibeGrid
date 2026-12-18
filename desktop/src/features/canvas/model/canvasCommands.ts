// Command table for the Design Canvas editor: one function per user action.
// Commands are pure over `CanvasCommandContext` so the same table drives the
// toolbar, keyboard shortcuts and context menus, and can be unit tested with
// a fake context.

import {
  cloneFramesForClipboard,
  extractLayersForClipboard,
  parseClipboardContent,
  remapLayerTree,
  serializeCanvasClipboard,
  serializeCanvasClipboardHtml,
  type CanvasClipboardPayload,
} from "./canvasClipboard";
import {
  patchInlineStyle,
  parseInlineStyle,
  styleAttributeChanges,
} from "./canvasGestures";
import {
  buildRichTextOperations,
  extractLayerSubtrees,
  flattenRichText,
  sameRichTextFormat,
  toggleRichTextFormat,
  type RichTextFormat,
  type RichTextRun,
} from "./canvasRichText";
import type { CanvasHistory, CanvasHistoryAction } from "./canvasHistory";
import { flattenLayerRows, moveEditForDrop, reorderLayerEdits } from "./canvasLayerDrop";
import {
  alignmentChanges,
  distributionChanges,
  selectionBounds,
  type AlignEdge,
} from "../inspector/layoutActions";
import {
  emptySelection,
  extractLayerSubtree,
  findFrame,
  findLayer,
  isInlineSvgLayer,
  isLayerHidden,
  isSelectionLayer,
  layerHoldsLayers,
  layerLocation,
  layerSelectionChildren,
  topmostLayerIds,
  type CanvasSelection,
} from "./canvasSelection";
import type { CanvasShortcutAction, CanvasTool } from "./canvasShortcuts";
import type {
  CanvasFrameLayout,
  CanvasPage,
  CanvasWork,
  DesignFrame,
  DesignLayer,
  DesignLayerEdit,
  DesignLayerTree,
} from "./types";
import { CANVAS_LIMITS } from "./types";

export interface CanvasClipboardPort {
  readText(): Promise<string>;
  writeText(text: string): Promise<void>;
  /** Optional HTML flavour carrying the embedded canvas payload. */
  readHtml?(): Promise<string>;
  writeHtml?(html: string, text: string): Promise<void>;
  /** Optional image file on the clipboard, pasted before text and HTML. */
  readImage?(): Promise<File | null>;
}

export interface CanvasCommandExecuteInput {
  label: string;
  redo: CanvasHistoryAction;
  undo: CanvasHistoryAction;
  selectionAfter: CanvasSelection;
}

export interface CanvasCommandLayerRect {
  frameId: string;
  layerId: string;
  rect: { x: number; y: number; width: number; height: number };
}

export interface CanvasCommandContext {
  work: CanvasWork;
  page: CanvasPage;
  selection: CanvasSelection;
  tool: CanvasTool;
  history: CanvasHistory;
  clipboard: CanvasClipboardPort | null;
  /** Measured layer boxes in world coordinates (align, distribute, resize, zoom). */
  layerRects?: readonly CanvasCommandLayerRect[];
  createId(): string;
  execute(input: CanvasCommandExecuteInput): Promise<void>;
  undo(): Promise<void>;
  redo(): Promise<void>;
  setSelection(selection: CanvasSelection): void;
  setTool(tool: CanvasTool): void;
  zoomIn(): void;
  zoomOut(): void;
  zoomFit(): void;
  zoom100(): void;
  zoomSelection?(): void;
  startRename?(layerId: string): void;
  startFrameRename?(frameId: string): void;
  startTextEdit?(frameId: string, layerId: string): void;
  goToPage?(direction: 1 | -1): void;
  focusFrame?(frameId: string): void;
  setSideTab?(tab: "chat" | "layers" | "comments"): void;
  collapseLayers?(): void;
  toggleUi?(): void;
  toggleComments?(): void;
  openExport?(): void;
  copyPng?(): Promise<void> | void;
  copyCode?(format: "tailwind" | "css"): Promise<void> | void;
  insertHtml?(html: string, placement: "default" | "on-top" | "replace"): Promise<void> | void;
  insertImage?(file: File, placement: "default" | "on-top" | "replace"): Promise<void> | void;
  setCover?(frameId: string | null): void;
  openLibrary?(): void;
  notify?(message: string): void;
  onError?(error: unknown): void;
}

export type CanvasCommandId =
  | CanvasShortcutAction
  | "tool-select";

export interface CanvasCommandState {
  canUndo: boolean;
  canRedo: boolean;
  canDelete: boolean;
  canDuplicate: boolean;
  canCopy: boolean;
  canCut: boolean;
  canPaste: boolean;
}

function activeFrame(ctx: CanvasCommandContext): DesignFrame | undefined {
  return findFrame(ctx.page, ctx.selection.activeFrameId);
}

function selectedLayerIds(ctx: CanvasCommandContext, frame: DesignFrame): string[] {
  return topmostLayerIds(frame.layers, ctx.selection.layerIds).filter((id) =>
    Boolean(findLayer(frame.layers, id)),
  );
}

function selectedFrames(ctx: {
  page: CanvasPage;
  selection: CanvasSelection;
}): DesignFrame[] {
  const ids = new Set(ctx.selection.frameIds);
  return ctx.page.frames.filter((frame) => ids.has(frame.id));
}

function layerDocOrder(frame: DesignFrame, ids: readonly string[]): string[] {
  const order = new Map(
    flattenLayerRows(frame.layers).map((row, index) => [row.id, index]),
  );
  return [...ids].sort(
    (a, b) => (order.get(a) ?? Number.MAX_SAFE_INTEGER) - (order.get(b) ?? Number.MAX_SAFE_INTEGER),
  );
}

// ---------------------------------------------------------------------------
// Action builders
// ---------------------------------------------------------------------------

export function buildDeleteLayersAction(
  frame: DesignFrame,
  layerIds: readonly string[],
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction; removedIds: string[] } | null {
  const topmost = layerDocOrder(
    frame,
    topmostLayerIds(frame.layers, layerIds).filter((id) =>
      Boolean(findLayer(frame.layers, id)),
    ),
  );
  if (topmost.length === 0) return null;
  const deleted = new Set(topmost);
  const redoOps: DesignLayerEdit[] = topmost.map((id) => ({
    op: "delete",
    layerId: id,
  }));
  const undoOps: DesignLayerEdit[] = [];
  for (const id of topmost) {
    const extracted = extractLayerSubtree(frame.layers, id);
    const location = layerLocation(frame.layers, id);
    if (!extracted || !location) continue;
    let beforeId: string | null = null;
    for (let index = location.index + 1; index < location.siblings.length; index += 1) {
      const sibling = location.siblings[index];
      if (!deleted.has(sibling)) {
        beforeId = sibling;
        break;
      }
    }
    undoOps.push({
      op: "insert_layers",
      parentId: location.parentId,
      beforeId,
      layers: extracted.tree,
    });
  }
  return {
    removedIds: topmost,
    redo: { kind: "layer_edits", frameId: frame.id, operations: redoOps },
    undo: { kind: "layer_edits", frameId: frame.id, operations: undoOps },
  };
}

export function buildDuplicateLayersAction(
  frame: DesignFrame,
  layerIds: readonly string[],
  createId: () => string,
): {
  redo: CanvasHistoryAction;
  undo: CanvasHistoryAction;
  newRootIds: string[];
  newLayerIds: string[];
} | null {
  const topmost = layerDocOrder(
    frame,
    topmostLayerIds(frame.layers, layerIds).filter((id) =>
      Boolean(findLayer(frame.layers, id)),
    ),
  );
  if (topmost.length === 0) return null;
  const redoOps: DesignLayerEdit[] = [];
  const undoOps: DesignLayerEdit[] = [];
  const newRootIds: string[] = [];
  const newLayerIds: string[] = [];
  for (const id of topmost) {
    const extracted = extractLayerSubtree(frame.layers, id);
    const location = layerLocation(frame.layers, id);
    if (!extracted || !location) continue;
    const remapped = remapLayerTree(extracted.tree, createId);
    redoOps.push({
      op: "insert_layers",
      parentId: location.parentId,
      beforeId: location.beforeId,
      layers: remapped.tree,
    });
    for (const newId of Object.values(remapped.idMap)) {
      newLayerIds.push(newId);
    }
    for (const rootId of remapped.tree.roots) {
      newRootIds.push(rootId);
      undoOps.push({ op: "delete", layerId: rootId });
    }
  }
  if (redoOps.length === 0) return null;
  return {
    newRootIds,
    newLayerIds,
    redo: { kind: "layer_edits", frameId: frame.id, operations: redoOps },
    undo: { kind: "layer_edits", frameId: frame.id, operations: undoOps },
  };
}

function styleUndoOps(
  frame: DesignFrame,
  changesByLayer: Map<string, Record<string, string | null>>,
): DesignLayerEdit[] {
  const ops: DesignLayerEdit[] = [];
  for (const [layerId, next] of changesByLayer) {
    const layer = findLayer(frame.layers, layerId);
    if (!layer || layer.type !== "element") continue;
    const before = parseInlineStyle(layer.attributes?.style);
    const inverse: Record<string, string | null> = {};
    for (const property of Object.keys(next)) {
      inverse[property] = before[property] ?? null;
    }
    ops.push({ op: "set_styles", layerId, styles: inverse });
  }
  return ops;
}

export function buildNudgeAction(
  page: CanvasPage,
  selection: CanvasSelection,
  dx: number,
  dy: number,
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction; selectionAfter: CanvasSelection } | null {
  if (dx === 0 && dy === 0) return null;
  const frame = findFrame(page, selection.activeFrameId);
  if (frame && selection.layerIds.length > 0) {
    const layerIds = topmostLayerIds(frame.layers, selection.layerIds).filter((id) =>
      Boolean(findLayer(frame.layers, id)),
    );
    const redoOps: DesignLayerEdit[] = [];
    const changesByLayer = new Map<string, Record<string, string | null>>();
    for (const layerId of layerIds) {
      const layer = findLayer(frame.layers, layerId);
      if (!layer || layer.type !== "element") continue;
      const before = parseInlineStyle(layer.attributes?.style).transform;
      const offset = `translate(${dx}px, ${dy}px)`;
      const next = before ? `${offset} ${before}` : offset;
      const styles = styleAttributeChanges(layer, { transform: next });
      if (!styles) continue;
      redoOps.push({ op: "set_styles", layerId, styles });
      changesByLayer.set(layerId, styles);
    }
    if (redoOps.length === 0) return null;
    return {
      selectionAfter: selection,
      redo: { kind: "layer_edits", frameId: frame.id, operations: redoOps },
      undo: {
        kind: "layer_edits",
        frameId: frame.id,
        operations: styleUndoOps(frame, changesByLayer),
      },
    };
  }
  const frames = selectedFrames({ page, selection });
  if (frames.length === 0) return null;
  const redo: CanvasFrameLayout[] = frames.map((item) => ({
    frameId: item.id,
    x: item.x + dx,
    y: item.y + dy,
  }));
  const undo: CanvasFrameLayout[] = frames.map((item) => ({
    frameId: item.id,
    x: item.x,
    y: item.y,
  }));
  return {
    selectionAfter: selection,
    redo: { kind: "layout", frames: redo },
    undo: { kind: "layout", frames: undo },
  };
}

export function buildStyleEditAction(
  frame: DesignFrame,
  layerId: string,
  changes: Record<string, string | null>,
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction } | null {
  const layer = findLayer(frame.layers, layerId);
  if (!layer || layer.type !== "element") return null;
  const styles = styleAttributeChanges(layer, changes);
  if (!styles) return null;
  const before = parseInlineStyle(layer.attributes?.style);
  const inverse: Record<string, string | null> = {};
  for (const property of Object.keys(styles)) {
    inverse[property] = before[property] ?? null;
  }
  return {
    redo: {
      kind: "layer_edits",
      frameId: frame.id,
      operations: [{ op: "set_styles", layerId, styles }],
    },
    undo: {
      kind: "layer_edits",
      frameId: frame.id,
      operations: [{ op: "set_styles", layerId, styles: inverse }],
    },
  };
}

export function buildMoveLayerAction(
  frame: DesignFrame,
  layerId: string,
  targetId: string,
  zone: "before" | "inside" | "after",
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction } | null {
  const move = moveEditForDrop(frame.layers, layerId, targetId, zone);
  if (!move) return null;
  const location = layerLocation(frame.layers, layerId);
  if (!location) return null;
  return {
    redo: { kind: "layer_edits", frameId: frame.id, operations: [move] },
    undo: {
      kind: "layer_edits",
      frameId: frame.id,
      operations: [
        {
          op: "move",
          layerId,
          parentId: location.parentId,
          beforeId: location.beforeId,
        },
      ],
    },
  };
}

export function buildTextEditAction(
  frame: DesignFrame,
  layerId: string,
  text: string,
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction } | null {
  const layer = findLayer(frame.layers, layerId);
  if (!layer || layer.type !== "text") return null;
  if (layer.text === text) return null;
  return {
    redo: {
      kind: "layer_edits",
      frameId: frame.id,
      operations: [{ op: "set_text", layerId, text }],
    },
    undo: {
      kind: "layer_edits",
      frameId: frame.id,
      operations: [{ op: "set_text", layerId, text: layer.text }],
    },
  };
}

/**
 * Builds the single-step action for a rich text edit. Plain text edits on a
 * block with one text child keep emitting `set_text`; formatted edits replace
 * the block's inline children in one `delete` + `insert_layers` batch whose
 * inverse restores the original subtrees.
 */
export function buildRichTextEditAction(
  frame: DesignFrame,
  blockId: string,
  runs: readonly RichTextRun[],
  base: RichTextFormat,
  createId: () => string,
): {
  redo: CanvasHistoryAction;
  undo: CanvasHistoryAction;
  selectionAfter: CanvasSelection;
} | null {
  const block = findLayer(frame.layers, blockId);
  if (!block || block.type !== "element") return null;
  const oldChildren = [...(block.children ?? [])];
  const single = runs.length === 1 && sameRichTextFormat(runs[0], base);
  const textEmpty =
    runs.length === 0 || (single && runs[0].text.length === 0);

  if (textEmpty) {
    if (oldChildren.length === 1) {
      const only = findLayer(frame.layers, oldChildren[0]);
      if (only?.type === "text") {
        const action = buildTextEditAction(frame, only.id, "");
        if (!action) return null;
        return {
          ...action,
          selectionAfter: { frameIds: [], layerIds: [only.id], activeFrameId: frame.id },
        };
      }
    }
    if (oldChildren.length === 0) return null;
    const oldTree = extractLayerSubtrees(frame.layers, oldChildren);
    return {
      redo: {
        kind: "layer_edits",
        frameId: frame.id,
        operations: oldChildren.map((layerId) => ({ op: "delete" as const, layerId })),
      },
      undo: {
        kind: "layer_edits",
        frameId: frame.id,
        operations: [
          { op: "insert_layers", parentId: blockId, beforeId: null, layers: oldTree },
        ],
      },
      selectionAfter: { frameIds: [], layerIds: [blockId], activeFrameId: frame.id },
    };
  }

  if (single && oldChildren.length === 1) {
    const only = findLayer(frame.layers, oldChildren[0]);
    if (only?.type === "text") {
      const action = buildTextEditAction(frame, only.id, runs[0].text);
      if (!action) return null;
      return {
        ...action,
        selectionAfter: { frameIds: [], layerIds: [only.id], activeFrameId: frame.id },
      };
    }
  }

  const operations = buildRichTextOperations(frame.layers, blockId, runs, base, createId);
  if (!operations) return null;
  return {
    redo: { kind: "layer_edits", frameId: frame.id, operations: operations.redo },
    undo: { kind: "layer_edits", frameId: frame.id, operations: operations.undo },
    selectionAfter: { frameIds: [], layerIds: [blockId], activeFrameId: frame.id },
  };
}

/** One style edit batch across several layers (inspector, align/distribute). */
export function buildStyleEditsAction(
  frame: DesignFrame,
  changesByLayer: Map<string, Record<string, string | null>>,
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction } | null {
  const redoOps: DesignLayerEdit[] = [];
  const undoOps: DesignLayerEdit[] = [];
  for (const [layerId, changes] of changesByLayer) {
    const layer = findLayer(frame.layers, layerId);
    if (!layer || layer.type !== "element") continue;
    const styles = styleAttributeChanges(layer, changes);
    if (!styles) continue;
    const before = parseInlineStyle(layer.attributes?.style);
    const inverse: Record<string, string | null> = {};
    for (const property of Object.keys(styles)) {
      inverse[property] = before[property] ?? null;
    }
    redoOps.push({ op: "set_styles", layerId, styles });
    undoOps.push({ op: "set_styles", layerId, styles: inverse });
  }
  if (redoOps.length === 0) return null;
  return {
    redo: { kind: "layer_edits", frameId: frame.id, operations: redoOps },
    undo: { kind: "layer_edits", frameId: frame.id, operations: undoOps },
  };
}

/** Frame-root style edit via `set_frame_styles`. */
export function buildFrameStyleEditAction(
  frame: DesignFrame,
  changes: Record<string, string | null>,
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction } | null {
  const before = parseInlineStyle(frame.style);
  const styles: Record<string, string | null> = {};
  for (const [property, value] of Object.entries(changes)) {
    const key = property.toLowerCase();
    if (value === null || value === "") {
      if (key in before) styles[key] = null;
      continue;
    }
    if (before[key] !== value) styles[key] = value;
  }
  if (Object.keys(styles).length === 0) return null;
  const inverse: Record<string, string | null> = {};
  for (const property of Object.keys(styles)) {
    inverse[property] = before[property] ?? null;
  }
  return {
    redo: {
      kind: "layer_edits",
      frameId: frame.id,
      operations: [{ op: "set_frame_styles", styles }],
    },
    undo: {
      kind: "layer_edits",
      frameId: frame.id,
      operations: [{ op: "set_frame_styles", styles: inverse }],
    },
  };
}

export function buildCreateLayerAction(
  frame: DesignFrame,
  tree: { roots: string[]; nodes: DesignLayer[] },
  parentId: string | null = null,
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction } {
  return {
    redo: {
      kind: "layer_edits",
      frameId: frame.id,
      operations: [
        { op: "insert_layers", parentId, beforeId: null, layers: tree },
      ],
    },
    undo: {
      kind: "layer_edits",
      frameId: frame.id,
      operations: tree.roots.map((layerId) => ({ op: "delete", layerId })),
    },
  };
}

export function buildLayoutAction(
  frames: readonly DesignFrame[],
  next: readonly CanvasFrameLayout[],
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction } | null {
  if (next.length === 0) return null;
  const byId = new Map(frames.map((frame) => [frame.id, frame]));
  const redo: CanvasFrameLayout[] = [];
  const undo: CanvasFrameLayout[] = [];
  for (const entry of next) {
    const frame = byId.get(entry.frameId);
    if (!frame) continue;
    redo.push(entry);
    undo.push({
      frameId: frame.id,
      ...(entry.x !== undefined ? { x: frame.x } : {}),
      ...(entry.y !== undefined ? { y: frame.y } : {}),
      ...(entry.width !== undefined ? { width: frame.width } : {}),
      ...(entry.height !== undefined ? { height: frame.height } : {}),
      ...(entry.hidden !== undefined ? { hidden: frame.hidden === true } : {}),
      ...(entry.locked !== undefined ? { locked: frame.locked === true } : {}),
      ...(entry.title !== undefined ? { title: frame.title } : {}),
    });
  }
  if (redo.length === 0) return null;
  return {
    redo: { kind: "layout", frames: redo },
    undo: { kind: "layout", frames: undo },
  };
}

/**
 * Builds an attribute edit (`set_attributes`) with an inverse that restores
 * the previous values. Used for layer rename (`data-name`) and visibility
 * (`hidden`); returns null when the layer is not an element or nothing changes.
 */
export function buildLayerAttributeAction(
  frame: DesignFrame,
  layerId: string,
  changes: Record<string, string | null>,
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction } | null {
  const layer = findLayer(frame.layers, layerId);
  if (!layer || layer.type !== "element") return null;
  const current = layer.attributes ?? {};
  const redoAttributes: Record<string, string | null> = {};
  const undoAttributes: Record<string, string | null> = {};
  let changed = false;
  for (const [name, value] of Object.entries(changes)) {
    const before = Object.prototype.hasOwnProperty.call(current, name)
      ? (current[name] ?? null)
      : null;
    const after = value ?? null;
    if (before === after) continue;
    changed = true;
    redoAttributes[name] = after;
    undoAttributes[name] = before;
  }
  if (!changed) return null;
  return {
    redo: {
      kind: "layer_edits",
      frameId: frame.id,
      operations: [{ op: "set_attributes", layerId, attributes: redoAttributes }],
    },
    undo: {
      kind: "layer_edits",
      frameId: frame.id,
      operations: [{ op: "set_attributes", layerId, attributes: undoAttributes }],
    },
  };
}

/** Hides or shows the selected element layers in one batch. */
export function buildHideLayersAction(
  frame: DesignFrame,
  layerIds: readonly string[],
  hidden: boolean,
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction } | null {
  const topmost = topmostLayerIds(frame.layers, layerIds).filter((id) => {
    const layer = findLayer(frame.layers, id);
    return layer?.type === "element" && isLayerHidden(layer) !== hidden;
  });
  if (topmost.length === 0) return null;
  const redoOps: DesignLayerEdit[] = topmost.map((layerId) => ({
    op: "set_attributes",
    layerId,
    attributes: { hidden: hidden ? "" : null },
  }));
  const undoOps: DesignLayerEdit[] = topmost.map((layerId) => ({
    op: "set_attributes",
    layerId,
    attributes: { hidden: hidden ? null : "" },
  }));
  return {
    redo: { kind: "layer_edits", frameId: frame.id, operations: redoOps },
    undo: { kind: "layer_edits", frameId: frame.id, operations: undoOps },
  };
}

function invertMoveEdits(
  frame: DesignFrame,
  operations: readonly DesignLayerEdit[],
): DesignLayerEdit[] {
  const undo: DesignLayerEdit[] = [];
  for (const operation of [...operations].reverse()) {
    if (operation.op !== "move") continue;
    const location = layerLocation(frame.layers, operation.layerId);
    if (!location) continue;
    undo.push({
      op: "move",
      layerId: operation.layerId,
      parentId: location.parentId,
      beforeId: location.beforeId,
    });
  }
  return undo;
}

/**
 * Brings selected layers to the front or back of their parent (keeping their
 * relative order) or moves them one step forward/backward.
 */
export function buildArrangeLayersAction(
  frame: DesignFrame,
  layerIds: readonly string[],
  mode: "front" | "back" | "forward" | "backward",
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction } | null {
  const topmost = topmostLayerIds(frame.layers, layerIds).filter((id) =>
    Boolean(findLayer(frame.layers, id)),
  );
  if (topmost.length === 0) return null;
  if (mode === "forward" || mode === "backward") {
    const operations = reorderLayerEdits(frame.layers, topmost, mode === "forward" ? 1 : -1);
    if (operations.length === 0) return null;
    return {
      redo: { kind: "layer_edits", frameId: frame.id, operations },
      undo: {
        kind: "layer_edits",
        frameId: frame.id,
        operations: invertMoveEdits(frame, operations),
      },
    };
  }
  const byParent = new Map<string | null, string[]>();
  for (const id of topmost) {
    const location = layerLocation(frame.layers, id);
    if (!location) continue;
    const list = byParent.get(location.parentId) ?? [];
    list.push(id);
    byParent.set(location.parentId, list);
  }
  const operations: DesignLayerEdit[] = [];
  const moved: string[] = [];
  for (const [parentId, ids] of byParent) {
    const first = layerLocation(frame.layers, ids[0]!);
    if (!first) continue;
    const siblings = [...first.siblings];
    const sorted = [...ids].sort((a, b) => siblings.indexOf(a) - siblings.indexOf(b));
    const order = mode === "front" ? sorted : [...sorted].reverse();
    for (const id of order) {
      const at = siblings.indexOf(id);
      if (at >= 0) siblings.splice(at, 1);
      if (mode === "front") {
        siblings.push(id);
        operations.push({ op: "move", layerId: id, parentId, beforeId: null });
      } else {
        const beforeId = siblings[0] ?? null;
        siblings.unshift(id);
        operations.push({ op: "move", layerId: id, parentId, beforeId });
      }
      moved.push(id);
    }
  }
  if (operations.length === 0) return null;
  const originals = new Map(
    moved.map((id) => [id, layerLocation(frame.layers, id)] as const),
  );
  const undoOperations: DesignLayerEdit[] = [...moved].reverse().map((id) => {
    const location = originals.get(id);
    return {
      op: "move" as const,
      layerId: id,
      parentId: location?.parentId ?? null,
      beforeId: location?.beforeId ?? null,
    };
  });
  return {
    redo: { kind: "layer_edits", frameId: frame.id, operations },
    undo: { kind: "layer_edits", frameId: frame.id, operations: undoOperations },
  };
}

function layerRectEntries(
  frame: DesignFrame,
  layerIds: readonly string[],
  layerRects: readonly CanvasCommandLayerRect[],
): Array<{ id: string; rect: { x: number; y: number; width: number; height: number } }> {
  const selected = new Set(topmostLayerIds(frame.layers, layerIds));
  const entries: Array<{
    id: string;
    rect: { x: number; y: number; width: number; height: number };
  }> = [];
  for (const entry of layerRects) {
    if (entry.frameId !== frame.id || !selected.has(entry.layerId)) continue;
    entries.push({
      id: entry.layerId,
      rect: {
        x: entry.rect.x - frame.x,
        y: entry.rect.y - frame.y,
        width: entry.rect.width,
        height: entry.rect.height,
      },
    });
  }
  return entries;
}

/** Aligns two or more selected layers within their shared bounds. */
export function buildAlignLayersAction(
  frame: DesignFrame,
  layerIds: readonly string[],
  layerRects: readonly CanvasCommandLayerRect[],
  edge: AlignEdge,
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction } | null {
  const entries = layerRectEntries(frame, layerIds, layerRects);
  if (entries.length < 2) return null;
  const changes = alignmentChanges(entries, { width: frame.width, height: frame.height }, edge);
  const map = new Map<string, Record<string, string | null>>();
  for (const [id, next] of Object.entries(changes)) {
    const style: Record<string, string | null> = {};
    if (next.left !== undefined) style.left = next.left;
    if (next.top !== undefined) style.top = next.top;
    if (Object.keys(style).length > 0) map.set(id, style);
  }
  return buildStyleEditsAction(frame, map);
}

/** Distributes three or more selected layers evenly between the outer two. */
export function buildDistributeLayersAction(
  frame: DesignFrame,
  layerIds: readonly string[],
  layerRects: readonly CanvasCommandLayerRect[],
  axis: "horizontal" | "vertical",
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction } | null {
  const entries = layerRectEntries(frame, layerIds, layerRects);
  if (entries.length < 3) return null;
  const changes = distributionChanges(entries, axis);
  const map = new Map<string, Record<string, string | null>>();
  for (const [id, next] of Object.entries(changes)) {
    const style: Record<string, string | null> = {};
    if (next.left !== undefined) style.left = next.left;
    if (next.top !== undefined) style.top = next.top;
    if (Object.keys(style).length > 0) map.set(id, style);
  }
  return buildStyleEditsAction(frame, map);
}

/** Aligns two or more selected frames along an edge or centre line. */
export function buildAlignFramesAction(
  page: CanvasPage,
  frameIds: readonly string[],
  edge: AlignEdge,
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction } | null {
  const ids = new Set(frameIds);
  const frames = page.frames.filter((frame) => ids.has(frame.id) && !frame.locked);
  if (frames.length < 2) return null;
  const bounds = selectionBounds(
    frames.map((frame) => ({
      x: frame.x,
      y: frame.y,
      width: frame.width,
      height: frame.height,
    })),
  );
  if (!bounds) return null;
  const next: CanvasFrameLayout[] = [];
  for (const frame of frames) {
    const entry: CanvasFrameLayout = { frameId: frame.id };
    switch (edge) {
      case "left":
        entry.x = Math.round(bounds.x);
        break;
      case "right":
        entry.x = Math.round(bounds.x + bounds.width - frame.width);
        break;
      case "hcenter":
        entry.x = Math.round(bounds.x + bounds.width / 2 - frame.width / 2);
        break;
      case "top":
        entry.y = Math.round(bounds.y);
        break;
      case "bottom":
        entry.y = Math.round(bounds.y + bounds.height - frame.height);
        break;
      case "vcenter":
        entry.y = Math.round(bounds.y + bounds.height / 2 - frame.height / 2);
        break;
    }
    next.push(entry);
  }
  return buildLayoutAction(page.frames, next);
}

/** Evenly distributes three or more selected frames between the outer two. */
export function buildDistributeFramesAction(
  page: CanvasPage,
  frameIds: readonly string[],
  axis: "horizontal" | "vertical",
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction } | null {
  const ids = new Set(frameIds);
  const frames = page.frames.filter((frame) => ids.has(frame.id) && !frame.locked);
  if (frames.length < 3) return null;
  const key = axis === "horizontal" ? "x" : "y";
  const sizeKey = axis === "horizontal" ? "width" : "height";
  const sorted = [...frames].sort((a, b) => a[key] - b[key]);
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const span = last[key] + last[sizeKey] - first[key];
  const total = sorted.reduce((sum, frame) => sum + frame[sizeKey], 0);
  const gap = (span - total) / (sorted.length - 1);
  let cursor = first[key];
  const next: CanvasFrameLayout[] = [];
  for (const frame of sorted) {
    const value = Math.round(cursor);
    next.push(axis === "horizontal" ? { frameId: frame.id, x: value } : { frameId: frame.id, y: value });
    cursor += frame[sizeKey] + gap;
  }
  return buildLayoutAction(page.frames, next);
}

/** Frame-root style edit across one or more frames as a single undo step. */
export function buildFrameStyleEditsAction(
  page: CanvasPage,
  frameIds: readonly string[],
  changes: Record<string, string | null>,
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction } | null {
  const redoActions: CanvasHistoryAction[] = [];
  const undoActions: CanvasHistoryAction[] = [];
  for (const frameId of frameIds) {
    const frame = page.frames.find((item) => item.id === frameId);
    if (!frame) continue;
    const action = buildFrameStyleEditAction(frame, changes);
    if (!action) continue;
    redoActions.push(action.redo);
    undoActions.push(action.undo);
  }
  if (redoActions.length === 0) return null;
  if (redoActions.length === 1) return { redo: redoActions[0]!, undo: undoActions[0]! };
  return {
    redo: { kind: "batch", actions: redoActions },
    undo: { kind: "batch", actions: undoActions },
  };
}

/** Sets opacity on selected layers and/or frames as one undo step. */
export function buildOpacityAction(
  page: CanvasPage,
  selection: CanvasSelection,
  opacity: number,
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction } | null {
  const value = Math.max(0, Math.min(1, opacity));
  const styleValue = value >= 1 ? null : String(Math.round(value * 100) / 100);
  const frame = findFrame(page, selection.activeFrameId);
  if (frame && selection.layerIds.length > 0) {
    const ids = topmostLayerIds(frame.layers, selection.layerIds).filter((id) => {
      const layer = findLayer(frame.layers, id);
      return layer?.type === "element";
    });
    if (ids.length === 0) return null;
    const map = new Map<string, Record<string, string | null>>();
    for (const id of ids) map.set(id, { opacity: styleValue });
    return buildStyleEditsAction(frame, map);
  }
  const frames = selectedFrames({ page, selection });
  if (frames.length === 0) return null;
  return buildFrameStyleEditsAction(
    page,
    frames.map((item) => item.id),
    { opacity: styleValue },
  );
}

function styleDimension(
  layer: Extract<DesignLayer, { type: "element" }>,
  property: "width" | "height",
): number | null {
  const raw = parseInlineStyle(layer.attributes?.style)[property];
  if (!raw) return null;
  const match = /^(-?(?:\d+\.?\d*|\.\d+))(?:px)?$/.exec(raw.trim());
  if (!match) return null;
  const value = Number.parseFloat(match[1]!);
  return Number.isFinite(value) ? value : null;
}

/**
 * Resizes the selection's width or height by `delta` pixels (⌘ arrows).
 * Layers use their measured box or inline size; frames change layout size.
 */
export function buildResizeSelectionAction(
  page: CanvasPage,
  selection: CanvasSelection,
  layerRects: readonly CanvasCommandLayerRect[],
  axis: "width" | "height",
  delta: number,
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction } | null {
  if (delta === 0) return null;
  const frame = findFrame(page, selection.activeFrameId);
  if (frame && selection.layerIds.length > 0) {
    const ids = topmostLayerIds(frame.layers, selection.layerIds).filter((id) => {
      const layer = findLayer(frame.layers, id);
      return layer?.type === "element";
    });
    const map = new Map<string, Record<string, string | null>>();
    for (const id of ids) {
      const layer = findLayer(frame.layers, id);
      if (!layer || layer.type !== "element") continue;
      const measured = layerRects.find(
        (entry) => entry.frameId === frame.id && entry.layerId === id,
      );
      const current =
        (measured ? measured.rect[axis] : null) ?? styleDimension(layer, axis);
      if (current === null) continue;
      const next = Math.max(1, Math.round((current + delta) * 100) / 100);
      map.set(id, { [axis]: `${next}px` });
    }
    return buildStyleEditsAction(frame, map);
  }
  const frames = selectedFrames({ page, selection }).filter((item) => !item.locked);
  if (frames.length === 0) return null;
  const next: CanvasFrameLayout[] = frames.map((item) => ({
    frameId: item.id,
    [axis]: Math.max(1, Math.round((item[axis] + delta) * 100) / 100),
  }));
  return buildLayoutAction(page.frames, next);
}

/** Sets `hidden` or `locked` on the selected frames as one layout step. */
export function buildFrameFlagAction(
  page: CanvasPage,
  frameIds: readonly string[],
  flag: "hidden" | "locked",
  value: boolean,
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction } | null {
  const ids = new Set(frameIds);
  const next: CanvasFrameLayout[] = [];
  for (const frame of page.frames) {
    if (!ids.has(frame.id)) continue;
    if (flag === "hidden" && frame.locked) continue;
    if (flag === "locked" && frame.locked === value) continue;
    if (flag === "hidden" && (frame.hidden === true) === value) continue;
    next.push({ frameId: frame.id, [flag]: value });
  }
  if (next.length === 0) return null;
  return buildLayoutAction(page.frames, next);
}

/** Unlocks every locked frame on the page. */
export function buildUnlockAllFramesAction(
  page: CanvasPage,
): { redo: CanvasHistoryAction; undo: CanvasHistoryAction } | null {
  const next: CanvasFrameLayout[] = page.frames
    .filter((frame) => frame.locked === true)
    .map((frame) => ({ frameId: frame.id, locked: false }));
  if (next.length === 0) return null;
  return buildLayoutAction(page.frames, next);
}

// ---------------------------------------------------------------------------
// Command runner
// ---------------------------------------------------------------------------

async function writeClipboardPayload(
  ctx: CanvasCommandContext,
  payload: Omit<CanvasClipboardPayload, "format" | "version">,
): Promise<void> {
  if (!ctx.clipboard) return;
  const text = serializeCanvasClipboard(payload);
  if (ctx.clipboard.writeHtml) {
    await ctx.clipboard.writeHtml(serializeCanvasClipboardHtml(payload), text);
    return;
  }
  await ctx.clipboard.writeText(text);
}

async function copySelection(ctx: CanvasCommandContext): Promise<boolean> {
  if (!ctx.clipboard) return false;
  const frame = activeFrame(ctx);
  const layerIds = frame ? selectedLayerIds(ctx, frame) : [];
  if (frame && layerIds.length > 0) {
    const layers = extractLayersForClipboard(frame.layers, layerIds);
    if (!layers) return false;
    await writeClipboardPayload(ctx, { layers });
    return true;
  }
  const frames = selectedFrames(ctx);
  if (frames.length > 0) {
    await writeClipboardPayload(ctx, {
      frames: frames.map((item) => ({
        ...item,
        layers: {
          roots: [...item.layers.roots],
          nodes: item.layers.nodes.map((node) =>
            node.type === "element"
              ? {
                  ...node,
                  attributes: { ...(node.attributes ?? {}) },
                  children: node.children ? [...node.children] : [],
                }
              : { ...node },
          ),
        },
      })),
    });
    return true;
  }
  return false;
}

async function deleteSelection(ctx: CanvasCommandContext): Promise<void> {
  const frame = activeFrame(ctx);
  if (frame && ctx.selection.layerIds.length > 0) {
    const action = buildDeleteLayersAction(frame, ctx.selection.layerIds);
    if (!action) return;
    await ctx.execute({
      label: "Delete layer",
      redo: action.redo,
      undo: action.undo,
      selectionAfter: { frameIds: [], layerIds: [], activeFrameId: frame.id },
    });
    return;
  }
  const frames = selectedFrames(ctx);
  if (frames.length === 0) return;
  const remaining = ctx.page.frames.filter(
    (item) => !ctx.selection.frameIds.includes(item.id),
  );
  await ctx.execute({
    label: frames.length === 1 ? "Delete frame" : "Delete frames",
    redo: { kind: "frames", removeFrameIds: frames.map((item) => item.id) },
    undo: { kind: "frames", frames },
    selectionAfter: {
      frameIds: [],
      layerIds: [],
      ...(remaining[0] ? { activeFrameId: remaining[0].id } : {}),
    },
  });
}

async function duplicateSelection(ctx: CanvasCommandContext): Promise<void> {
  const frame = activeFrame(ctx);
  if (frame && ctx.selection.layerIds.length > 0) {
    const action = buildDuplicateLayersAction(
      frame,
      ctx.selection.layerIds,
      ctx.createId,
    );
    if (!action) return;
    await ctx.execute({
      label: "Duplicate layer",
      redo: action.redo,
      undo: action.undo,
      selectionAfter: {
        frameIds: [],
        layerIds: action.newRootIds,
        activeFrameId: frame.id,
      },
    });
    return;
  }
  const frames = selectedFrames(ctx);
  if (frames.length === 0) return;
  if (ctx.page.frames.length + frames.length > CANVAS_LIMITS.framesPerPage) {
    ctx.notify?.("This page has reached its frame limit");
    return;
  }
  const clones = cloneFramesForClipboard(frames, ctx.createId);
  await ctx.execute({
    label: frames.length === 1 ? "Duplicate frame" : "Duplicate frames",
    redo: { kind: "frames", frames: clones },
    undo: { kind: "frames", removeFrameIds: clones.map((item) => item.id) },
    selectionAfter: {
      frameIds: clones.map((item) => item.id),
      layerIds: [],
      activeFrameId: clones[0]?.id,
    },
  });
}

type PasteMode = "default" | "on-top" | "replace";

function textLayerTree(
  text: string,
  x: number,
  y: number,
  createId: () => string,
): DesignLayerTree {
  const elementId = createId();
  const textId = createId();
  const wrap = /\n/.test(text) ? "white-space: pre-wrap; " : "";
  return {
    roots: [elementId],
    nodes: [
      {
        type: "element",
        id: elementId,
        tag: "div",
        attributes: {
          style: `position: absolute; left: ${Math.round(x)}px; top: ${Math.round(y)}px; ${wrap}font-family: Inter, system-ui, sans-serif; font-size: 14px; line-height: 1.5; color: #111111;`,
        },
        children: [textId],
      },
      { type: "text", id: textId, text },
    ],
  };
}

async function pasteText(ctx: CanvasCommandContext, text: string): Promise<void> {
  const frame = activeFrame(ctx) ?? ctx.page.frames[0];
  if (!frame) {
    if (ctx.page.frames.length >= CANVAS_LIMITS.framesPerPage) {
      ctx.notify?.("This page has reached its frame limit");
      return;
    }
    const frameId = ctx.createId();
    const tree = textLayerTree(text, 24, 24, ctx.createId);
    const created: DesignFrame = {
      id: frameId,
      title: `Frame ${ctx.page.frames.length + 1}`,
      x: 0,
      y: 0,
      width: 320,
      height: 120,
      revision: 0,
      layers: tree,
    };
    await ctx.execute({
      label: "Paste text",
      redo: { kind: "frames", frames: [created] },
      undo: { kind: "frames", removeFrameIds: [frameId] },
      selectionAfter: { frameIds: [frameId], layerIds: [], activeFrameId: frameId },
    });
    return;
  }
  const tree = textLayerTree(text, 24, 24, ctx.createId);
  const action = buildCreateLayerAction(frame, tree);
  await ctx.execute({
    label: "Paste text",
    redo: action.redo,
    undo: action.undo,
    selectionAfter: {
      frameIds: [],
      layerIds: tree.roots,
      activeFrameId: frame.id,
    },
  });
}

async function pastePayload(
  ctx: CanvasCommandContext,
  payload: CanvasClipboardPayload,
  mode: PasteMode,
): Promise<void> {
  if (payload.frames && payload.frames.length > 0) {
    const selected = selectedFrames(ctx);
    if (mode === "replace" && selected.length > 0) {
      if (
        ctx.page.frames.length - selected.length + payload.frames.length >
        CANVAS_LIMITS.framesPerPage
      ) {
        ctx.notify?.("This page has reached its frame limit");
        return;
      }
      const originals = selected.map((item) => item);
      const clones = cloneFramesForClipboard(
        payload.frames.map((item, index) => ({
          ...item,
          x: selected[Math.min(index, selected.length - 1)]!.x,
          y: selected[Math.min(index, selected.length - 1)]!.y,
        })),
        ctx.createId,
        { x: 0, y: 0 },
      );
      await ctx.execute({
        label: "Paste to replace",
        redo: {
          kind: "batch",
          actions: [
            { kind: "frames", removeFrameIds: selected.map((item) => item.id) },
            { kind: "frames", frames: clones },
          ],
        },
        undo: {
          kind: "batch",
          actions: [
            { kind: "frames", frames: originals },
            { kind: "frames", removeFrameIds: clones.map((item) => item.id) },
          ],
        },
        selectionAfter: {
          frameIds: clones.map((item) => item.id),
          layerIds: [],
          activeFrameId: clones[0]?.id,
        },
      });
      return;
    }
    if (ctx.page.frames.length + payload.frames.length > CANVAS_LIMITS.framesPerPage) {
      ctx.notify?.("This page has reached its frame limit");
      return;
    }
    const onTopFrame = mode === "on-top" ? selected[0] : undefined;
    const clones = cloneFramesForClipboard(
      payload.frames,
      ctx.createId,
      onTopFrame ? { x: 0, y: 0 } : { x: 24, y: 24 },
    ).map((item, index) =>
      onTopFrame && index === 0
        ? { ...item, x: onTopFrame.x, y: onTopFrame.y }
        : item,
    );
    await ctx.execute({
      label: mode === "on-top" ? "Paste frame on top" : "Paste frame",
      redo: { kind: "frames", frames: clones },
      undo: { kind: "frames", removeFrameIds: clones.map((item) => item.id) },
      selectionAfter: {
        frameIds: clones.map((item) => item.id),
        layerIds: [],
        activeFrameId: clones[0]?.id,
      },
    });
    return;
  }
  if (!payload.layers) return;
  const frame = activeFrame(ctx) ?? ctx.page.frames[0];
  if (!frame) {
    ctx.notify?.("Add a frame before pasting layers");
    return;
  }
  const selectedIds = selectedLayerIds(ctx, frame);
  if (mode === "replace" && selectedIds.length > 0) {
    const remapped = remapLayerTree(payload.layers, ctx.createId);
    const firstLocation = layerLocation(frame.layers, selectedIds[0]!);
    if (!firstLocation) return;
    const originals = selectedIds.map((id) => ({
      location: layerLocation(frame.layers, id),
      tree: extractLayerSubtrees(frame.layers, [id]),
    }));
    const redoOps: DesignLayerEdit[] = [
      ...selectedIds.map((layerId) => ({ op: "delete" as const, layerId })),
      {
        op: "insert_layers" as const,
        parentId: firstLocation.parentId,
        beforeId: firstLocation.beforeId,
        layers: remapped.tree,
      },
    ];
    const undoOps: DesignLayerEdit[] = [
      ...remapped.tree.roots.map((layerId) => ({ op: "delete" as const, layerId })),
      ...[...originals].reverse().flatMap((entry) =>
        entry.location
          ? [
              {
                op: "insert_layers" as const,
                parentId: entry.location.parentId,
                beforeId: entry.location.beforeId,
                layers: entry.tree,
              },
            ]
          : [],
      ),
    ];
    await ctx.execute({
      label: "Paste to replace",
      redo: { kind: "layer_edits", frameId: frame.id, operations: redoOps },
      undo: { kind: "layer_edits", frameId: frame.id, operations: undoOps },
      selectionAfter: {
        frameIds: [],
        layerIds: remapped.tree.roots,
        activeFrameId: frame.id,
      },
    });
    return;
  }
  let parentId: string | null = null;
  if (selectedIds.length > 0) {
    const selected = findLayer(frame.layers, selectedIds[0]!);
    const location = layerLocation(frame.layers, selectedIds[0]!);
    if (mode === "on-top") {
      parentId = location?.parentId ?? null;
    } else if (selected?.type === "element" && layerHoldsLayers(selected)) {
      parentId = selected.id;
    } else {
      parentId = location?.parentId ?? null;
    }
  }
  const remapped = remapLayerTree(payload.layers, ctx.createId);
  const action = buildCreateLayerAction(frame, remapped.tree, parentId);
  await ctx.execute({
    label: mode === "on-top" ? "Paste on top" : "Paste layers",
    redo: action.redo,
    undo: action.undo,
    selectionAfter: {
      frameIds: [],
      layerIds: remapped.tree.roots,
      activeFrameId: frame.id,
    },
  });
}

async function pasteClipboard(
  ctx: CanvasCommandContext,
  mode: PasteMode = "default",
): Promise<void> {
  if (!ctx.clipboard) return;
  if (ctx.clipboard.readImage) {
    let image: File | null = null;
    try {
      image = await ctx.clipboard.readImage();
    } catch {
      image = null;
    }
    if (image && ctx.insertImage) {
      await ctx.insertImage(image, mode);
      return;
    }
  }
  let text = "";
  let html = "";
  try {
    text = await ctx.clipboard.readText();
  } catch {
    text = "";
  }
  if (ctx.clipboard.readHtml) {
    try {
      html = await ctx.clipboard.readHtml();
    } catch {
      html = "";
    }
  }
  const content = parseClipboardContent(text, html);
  if (content.kind === "empty") {
    ctx.notify?.("Nothing to paste");
    return;
  }
  if (content.kind === "payload") {
    await pastePayload(ctx, content.payload, mode);
    return;
  }
  if (content.kind === "svg" || content.kind === "html") {
    if (!ctx.insertHtml) {
      ctx.notify?.("Pasting HTML is not available here");
      return;
    }
    await ctx.insertHtml(
      content.kind === "svg" ? content.svg : content.html,
      mode,
    );
    return;
  }
  await pasteText(ctx, content.text);
}

let copiedLayerStyles: Record<string, string> | null = null;

/** Clears the in-memory copied style record (unit tests). */
export function resetCopiedCanvasStyles(): void {
  copiedLayerStyles = null;
}

/** True when a layer's styles were copied and can be pasted. */
export function canPasteCanvasStyles(): boolean {
  return copiedLayerStyles !== null;
}

async function copyStyles(ctx: CanvasCommandContext): Promise<void> {
  const frame = activeFrame(ctx);
  const layerId = frame ? selectedLayerIds(ctx, frame)[0] : undefined;
  if (!frame || !layerId) return;
  const layer = findLayer(frame.layers, layerId);
  if (!layer || layer.type !== "element") return;
  copiedLayerStyles = { ...parseInlineStyle(layer.attributes?.style) };
  ctx.notify?.("Styles copied");
}

async function pasteStyles(ctx: CanvasCommandContext): Promise<void> {
  if (!copiedLayerStyles) {
    ctx.notify?.("Copy styles first");
    return;
  }
  const frame = activeFrame(ctx);
  if (!frame) return;
  const ids = selectedLayerIds(ctx, frame);
  if (ids.length === 0) return;
  const source = copiedLayerStyles;
  const map = new Map<string, Record<string, string | null>>();
  for (const id of ids) {
    const layer = findLayer(frame.layers, id);
    if (!layer || layer.type !== "element") continue;
    const before = parseInlineStyle(layer.attributes?.style);
    const changes: Record<string, string | null> = {};
    for (const property of Object.keys(before)) {
      if (!(property in source)) changes[property] = null;
    }
    for (const [property, value] of Object.entries(source)) {
      changes[property] = value;
    }
    map.set(id, changes);
  }
  const action = buildStyleEditsAction(frame, map);
  if (!action) return;
  await ctx.execute({
    label: "Paste styles",
    redo: action.redo,
    undo: action.undo,
    selectionAfter: ctx.selection,
  });
  ctx.notify?.("Styles pasted");
}

function selectParent(ctx: CanvasCommandContext): void {
  const frame = activeFrame(ctx);
  if (!frame || ctx.selection.layerIds.length === 0) return;
  const parents = new Set<string>();
  for (const id of ctx.selection.layerIds) {
    const location = layerLocation(frame.layers, id);
    if (location?.parentId) parents.add(location.parentId);
  }
  if (parents.size > 0) {
    ctx.setSelection({
      frameIds: [],
      layerIds: [...parents],
      activeFrameId: frame.id,
    });
    return;
  }
  ctx.setSelection({ frameIds: [frame.id], layerIds: [], activeFrameId: frame.id });
}

function selectChildren(ctx: CanvasCommandContext): void {
  const frame = activeFrame(ctx);
  if (!frame) return;
  if (ctx.selection.layerIds.length === 0) {
    if (ctx.selection.frameIds.length === 1 && frame.layers.roots.length > 0) {
      ctx.setSelection({
        frameIds: [],
        layerIds: [...frame.layers.roots],
        activeFrameId: frame.id,
      });
    }
    return;
  }
  if (ctx.selection.layerIds.length !== 1) return;
  const layer = findLayer(frame.layers, ctx.selection.layerIds[0]!);
  if (!layer) return;
  if (layer.type === "text") {
    ctx.startTextEdit?.(frame.id, layer.id);
    return;
  }
  const children = layerSelectionChildren(layer);
  if (children.length === 0) return;
  ctx.setSelection({
    frameIds: [],
    layerIds: [...children],
    activeFrameId: frame.id,
  });
}

function selectSiblings(ctx: CanvasCommandContext): void {
  const frame = activeFrame(ctx);
  if (frame && ctx.selection.layerIds.length > 0) {
    const location = layerLocation(frame.layers, ctx.selection.layerIds[0]!);
    if (!location || location.siblings.length === 0) return;
    const next = location.siblings[(location.index + 1) % location.siblings.length]!;
    ctx.setSelection({ frameIds: [], layerIds: [next], activeFrameId: frame.id });
    return;
  }
  const frames = ctx.page.frames.filter((item) => !item.hidden && !item.locked);
  if (frames.length === 0) return;
  const currentId = ctx.selection.frameIds[0] ?? ctx.selection.activeFrameId;
  const index = frames.findIndex((item) => item.id === currentId);
  const next = frames[(index + 1) % frames.length]!;
  ctx.setSelection({ frameIds: [next.id], layerIds: [], activeFrameId: next.id });
}

function selectOthers(ctx: CanvasCommandContext): void {
  const frame = activeFrame(ctx);
  if (frame && ctx.selection.layerIds.length > 0) {
    const selected = new Set(ctx.selection.layerIds);
    const location = layerLocation(frame.layers, ctx.selection.layerIds[0]!);
    const siblings = location ? location.siblings : frame.layers.roots;
    const others = siblings.filter((id) => !selected.has(id));
    ctx.setSelection({
      frameIds: [],
      layerIds: others,
      activeFrameId: frame.id,
    });
    return;
  }
  const selectedFrames = new Set(ctx.selection.frameIds);
  const others = ctx.page.frames
    .filter((item) => !item.hidden && !item.locked && !selectedFrames.has(item.id))
    .map((item) => item.id);
  ctx.setSelection({
    frameIds: others,
    layerIds: [],
    ...(others[0] ? { activeFrameId: others[0] } : {}),
  });
}

function focusFrameStep(ctx: CanvasCommandContext, direction: 1 | -1): void {
  const candidates = ctx.page.frames.filter((item) => !item.hidden && !item.locked);
  if (candidates.length === 0) return;
  const currentId = ctx.selection.activeFrameId ?? ctx.selection.frameIds[0];
  let index = candidates.findIndex((item) => item.id === currentId);
  if (index < 0) index = direction > 0 ? -1 : 0;
  const next = candidates[(index + direction + candidates.length) % candidates.length]!;
  ctx.setSelection({ frameIds: [next.id], layerIds: [], activeFrameId: next.id });
  ctx.focusFrame?.(next.id);
}

async function resizeSelection(
  ctx: CanvasCommandContext,
  axis: "width" | "height",
  delta: number,
): Promise<void> {
  const action = buildResizeSelectionAction(
    ctx.page,
    ctx.selection,
    ctx.layerRects ?? [],
    axis,
    delta,
  );
  if (!action) return;
  await ctx.execute({
    label: "Resize selection",
    redo: action.redo,
    undo: action.undo,
    selectionAfter: ctx.selection,
  });
}

async function arrangeSelection(
  ctx: CanvasCommandContext,
  mode: "front" | "back" | "forward" | "backward",
): Promise<void> {
  const frame = activeFrame(ctx);
  if (!frame || ctx.selection.layerIds.length === 0) return;
  const action = buildArrangeLayersAction(frame, ctx.selection.layerIds, mode);
  if (!action) return;
  const label =
    mode === "front"
      ? "Bring to front"
      : mode === "back"
        ? "Send to back"
        : mode === "forward"
          ? "Bring forward"
          : "Send backward";
  await ctx.execute({
    label,
    redo: action.redo,
    undo: action.undo,
    selectionAfter: ctx.selection,
  });
}

async function alignSelection(ctx: CanvasCommandContext, edge: AlignEdge): Promise<void> {
  const frame = activeFrame(ctx);
  if (frame && ctx.selection.layerIds.length >= 2) {
    const action = buildAlignLayersAction(
      frame,
      ctx.selection.layerIds,
      ctx.layerRects ?? [],
      edge,
    );
    if (!action) return;
    await ctx.execute({
      label: "Align layers",
      redo: action.redo,
      undo: action.undo,
      selectionAfter: ctx.selection,
    });
    return;
  }
  if (ctx.selection.frameIds.length >= 2) {
    const action = buildAlignFramesAction(ctx.page, ctx.selection.frameIds, edge);
    if (!action) return;
    await ctx.execute({
      label: "Align frames",
      redo: action.redo,
      undo: action.undo,
      selectionAfter: ctx.selection,
    });
  }
}

async function distributeSelection(
  ctx: CanvasCommandContext,
  axis: "horizontal" | "vertical",
): Promise<void> {
  const frame = activeFrame(ctx);
  if (frame && ctx.selection.layerIds.length >= 3) {
    const action = buildDistributeLayersAction(
      frame,
      ctx.selection.layerIds,
      ctx.layerRects ?? [],
      axis,
    );
    if (!action) return;
    await ctx.execute({
      label: "Distribute layers",
      redo: action.redo,
      undo: action.undo,
      selectionAfter: ctx.selection,
    });
    return;
  }
  if (ctx.selection.frameIds.length >= 3) {
    const action = buildDistributeFramesAction(ctx.page, ctx.selection.frameIds, axis);
    if (!action) return;
    await ctx.execute({
      label: "Distribute frames",
      redo: action.redo,
      undo: action.undo,
      selectionAfter: ctx.selection,
    });
  }
}

async function hideSelection(ctx: CanvasCommandContext): Promise<void> {
  const frame = activeFrame(ctx);
  if (frame && ctx.selection.layerIds.length > 0) {
    const action = buildHideLayersAction(frame, ctx.selection.layerIds, true);
    if (!action) return;
    await ctx.execute({
      label: "Hide layer",
      redo: action.redo,
      undo: action.undo,
      selectionAfter: { frameIds: [], layerIds: [], activeFrameId: frame.id },
    });
    return;
  }
  if (ctx.selection.frameIds.length === 0) return;
  const action = buildFrameFlagAction(ctx.page, ctx.selection.frameIds, "hidden", true);
  if (!action) return;
  await ctx.execute({
    label: "Hide frame",
    redo: action.redo,
    undo: action.undo,
    selectionAfter: emptySelection(),
  });
}

async function lockSelection(ctx: CanvasCommandContext): Promise<void> {
  if (ctx.selection.layerIds.length > 0) return;
  if (ctx.selection.frameIds.length === 0) return;
  const action = buildFrameFlagAction(ctx.page, ctx.selection.frameIds, "locked", true);
  if (!action) return;
  await ctx.execute({
    label: "Lock frame",
    redo: action.redo,
    undo: action.undo,
    selectionAfter: emptySelection(),
  });
}

async function clipSelectionContent(ctx: CanvasCommandContext): Promise<void> {
  const frame = activeFrame(ctx);
  if (frame && ctx.selection.layerIds.length > 0) {
    const map = new Map<string, Record<string, string | null>>();
    for (const id of selectedLayerIds(ctx, frame)) {
      const layer = findLayer(frame.layers, id);
      if (layer?.type !== "element") continue;
      map.set(id, { overflow: "hidden" });
    }
    const action = buildStyleEditsAction(frame, map);
    if (!action) return;
    await ctx.execute({
      label: "Clip content",
      redo: action.redo,
      undo: action.undo,
      selectionAfter: ctx.selection,
    });
    return;
  }
  const frames = selectedFrames(ctx);
  if (frames.length === 0) return;
  const action = buildFrameStyleEditsAction(
    ctx.page,
    frames.map((item) => item.id),
    { overflow: "hidden" },
  );
  if (!action) return;
  await ctx.execute({
    label: "Clip content",
    redo: action.redo,
    undo: action.undo,
    selectionAfter: ctx.selection,
  });
}

async function nudgeSelection(
  ctx: CanvasCommandContext,
  dx: number,
  dy: number,
): Promise<void> {
  const action = buildNudgeAction(ctx.page, ctx.selection, dx, dy);
  if (!action) return;
  await ctx.execute({
    label: "Move selection",
    redo: action.redo,
    undo: action.undo,
    selectionAfter: action.selectionAfter,
  });
}

// ---------------------------------------------------------------------------
// Grouping, flex and text commands
// ---------------------------------------------------------------------------

function parsePxValue(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const match = /^(-?\d+(?:\.\d+)?)px$/.exec(value.trim());
  return match ? Number(match[1]) : undefined;
}

function layerLocalRect(
  ctx: CanvasCommandContext,
  frame: DesignFrame,
  layerId: string,
): { x: number; y: number; width: number; height: number } {
  const measured = (ctx.layerRects ?? []).find(
    (entry) => entry.frameId === frame.id && entry.layerId === layerId,
  );
  if (measured) {
    return {
      x: measured.rect.x - frame.x,
      y: measured.rect.y - frame.y,
      width: measured.rect.width,
      height: measured.rect.height,
    };
  }
  const layer = findLayer(frame.layers, layerId);
  const style =
    layer?.type === "element" ? parseInlineStyle(layer.attributes?.style) : {};
  return {
    x: parsePxValue(style.left) ?? 0,
    y: parsePxValue(style.top) ?? 0,
    width: parsePxValue(style.width) ?? 100,
    height: parsePxValue(style.height) ?? 100,
  };
}

async function ungroupSelection(ctx: CanvasCommandContext): Promise<void> {
  const frame = activeFrame(ctx);
  if (!frame || ctx.selection.layerIds.length === 0) return;
  const topmost = selectedLayerIds(ctx, frame).filter((id) => {
    const layer = findLayer(frame.layers, id);
    return (
      layer?.type === "element" &&
      layerHoldsLayers(layer) &&
      (layer.children ?? []).length > 0
    );
  });
  if (topmost.length === 0) return;
  const redoOps: DesignLayerEdit[] = [];
  const undoOps: DesignLayerEdit[] = [];
  const movedChildren: string[] = [];
  const undoBlocks: DesignLayerEdit[][] = [];
  for (const id of topmost) {
    const container = findLayer(frame.layers, id);
    if (container?.type !== "element") continue;
    const location = layerLocation(frame.layers, id);
    if (!location) continue;
    const children = [...(container.children ?? [])];
    for (const child of children) {
      redoOps.push({
        op: "move",
        layerId: child,
        parentId: location.parentId,
        beforeId: id,
      });
      movedChildren.push(child);
    }
    redoOps.push({ op: "delete", layerId: id });
    const block: DesignLayerEdit[] = [
      {
        op: "insert_layers",
        parentId: location.parentId,
        beforeId: location.beforeId,
        layers: {
          roots: [id],
          nodes: [
            {
              ...container,
              attributes: { ...(container.attributes ?? {}) },
              children: [],
            },
          ],
        },
      },
      ...children.map((child) => ({
        op: "move" as const,
        layerId: child,
        parentId: id,
        beforeId: null,
      })),
    ];
    undoBlocks.push(block);
  }
  if (redoOps.length === 0) return;
  for (const block of [...undoBlocks].reverse()) undoOps.push(...block);
  await ctx.execute({
    label: "Ungroup",
    redo: { kind: "layer_edits", frameId: frame.id, operations: redoOps },
    undo: { kind: "layer_edits", frameId: frame.id, operations: undoOps },
    selectionAfter: {
      frameIds: [],
      layerIds: movedChildren,
      activeFrameId: frame.id,
    },
  });
}

async function wrapFlexSelection(ctx: CanvasCommandContext): Promise<void> {
  const frame = activeFrame(ctx);
  if (!frame || ctx.selection.layerIds.length === 0) return;
  const ids = layerDocOrder(
    frame,
    selectedLayerIds(ctx, frame).filter((id) => Boolean(findLayer(frame.layers, id))),
  );
  if (ids.length === 0) return;
  const firstLocation = layerLocation(frame.layers, ids[0]!);
  if (!firstLocation) return;
  const sameParent = ids.every(
    (id) => layerLocation(frame.layers, id)?.parentId === firstLocation.parentId,
  );
  const parentId = sameParent ? firstLocation.parentId : null;
  const beforeId = sameParent ? firstLocation.beforeId : null;
  const rects = ids.map((id) => layerLocalRect(ctx, frame, id));
  const minX = Math.min(...rects.map((rect) => rect.x));
  const minY = Math.min(...rects.map((rect) => rect.y));
  const containerId = ctx.createId();
  const container: DesignLayer = {
    type: "element",
    id: containerId,
    tag: "div",
    attributes: {
      style: `position: absolute; left: ${Math.round(minX)}px; top: ${Math.round(minY)}px; display: flex; flex-direction: row; align-items: flex-start; gap: 12px;`,
    },
    children: [],
  };
  const redoOps: DesignLayerEdit[] = [
    {
      op: "insert_layers",
      parentId,
      beforeId,
      layers: { roots: [containerId], nodes: [container] },
    },
  ];
  const undoOps: DesignLayerEdit[] = [];
  const originals: Array<{
    id: string;
    location: ReturnType<typeof layerLocation>;
    styles: Record<string, string | null>;
  }> = [];
  for (const id of ids) {
    const location = layerLocation(frame.layers, id);
    const layer = findLayer(frame.layers, id);
    if (!location || layer?.type !== "element") continue;
    redoOps.push({ op: "move", layerId: id, parentId: containerId, beforeId: null });
    const cleared = styleAttributeChanges(layer, {
      position: null,
      left: null,
      top: null,
      right: null,
      bottom: null,
    });
    const inverse: Record<string, string | null> = {};
    if (cleared) {
      const before = parseInlineStyle(layer.attributes?.style);
      for (const property of Object.keys(cleared)) {
        inverse[property] = before[property] ?? null;
      }
      redoOps.push({ op: "set_styles", layerId: id, styles: cleared });
    }
    originals.push({ id, location, styles: inverse });
  }
  for (const entry of originals) {
    undoOps.push({
      op: "move",
      layerId: entry.id,
      parentId: entry.location?.parentId ?? null,
      beforeId: entry.location?.beforeId ?? null,
    });
  }
  for (const entry of originals) {
    if (Object.keys(entry.styles).length > 0) {
      undoOps.push({ op: "set_styles", layerId: entry.id, styles: entry.styles });
    }
  }
  undoOps.push({ op: "delete", layerId: containerId });
  await ctx.execute({
    label: "Wrap in flex",
    redo: { kind: "layer_edits", frameId: frame.id, operations: redoOps },
    undo: { kind: "layer_edits", frameId: frame.id, operations: undoOps },
    selectionAfter: {
      frameIds: [],
      layerIds: [containerId],
      activeFrameId: frame.id,
    },
  });
}

async function addFlexSelection(ctx: CanvasCommandContext): Promise<void> {
  const frame = activeFrame(ctx);
  if (!frame || ctx.selection.layerIds.length === 0) return;
  if (ctx.selection.layerIds.length > 1) {
    await wrapFlexSelection(ctx);
    return;
  }
  let layerId = ctx.selection.layerIds[0]!;
  let layer = findLayer(frame.layers, layerId);
  if (layer?.type === "text") {
    const parentId = layerLocation(frame.layers, layerId)?.parentId;
    if (!parentId) return;
    layerId = parentId;
    layer = findLayer(frame.layers, layerId);
  }
  if (layer?.type !== "element") return;
  const style = parseInlineStyle(layer.attributes?.style);
  if ((style.display ?? "").includes("flex")) return;
  const changes: Record<string, string | null> = { display: "flex" };
  if (!style["flex-direction"]) changes["flex-direction"] = "row";
  const action = buildStyleEditAction(frame, layerId, changes);
  if (!action) return;
  await ctx.execute({
    label: "Add flex",
    redo: action.redo,
    undo: action.undo,
    selectionAfter: ctx.selection,
  });
}

const FLEX_PROPERTIES = [
  "flex-direction",
  "flex-wrap",
  "justify-content",
  "align-items",
  "align-content",
  "gap",
  "row-gap",
  "column-gap",
  "flex-grow",
  "flex-shrink",
  "flex-basis",
  "align-self",
  "justify-self",
  "order",
] as const;

async function removeFlexSelection(ctx: CanvasCommandContext): Promise<void> {
  const frame = activeFrame(ctx);
  if (!frame || ctx.selection.layerIds.length === 0) return;
  const map = new Map<string, Record<string, string | null>>();
  for (const id of selectedLayerIds(ctx, frame)) {
    let layer = findLayer(frame.layers, id);
    let targetId = id;
    if (layer?.type === "text") {
      const parentId = layerLocation(frame.layers, id)?.parentId;
      if (!parentId) continue;
      targetId = parentId;
      layer = findLayer(frame.layers, targetId);
    }
    if (layer?.type !== "element") continue;
    const style = parseInlineStyle(layer.attributes?.style);
    const changes: Record<string, string | null> = {};
    if ((style.display ?? "").includes("flex")) changes.display = null;
    for (const property of FLEX_PROPERTIES) {
      if (property in style) changes[property] = null;
    }
    if (Object.keys(changes).length > 0) map.set(targetId, changes);
  }
  const action = buildStyleEditsAction(frame, map);
  if (!action) return;
  await ctx.execute({
    label: "Remove flex",
    redo: action.redo,
    undo: action.undo,
    selectionAfter: ctx.selection,
  });
}

async function resizeModeSelection(
  ctx: CanvasCommandContext,
  mode: "hug" | "fill",
): Promise<void> {
  const frame = activeFrame(ctx);
  if (!frame || ctx.selection.layerIds.length === 0) return;
  const map = new Map<string, Record<string, string | null>>();
  for (const id of selectedLayerIds(ctx, frame)) {
    const layer = findLayer(frame.layers, id);
    if (layer?.type !== "element") continue;
    map.set(
      id,
      mode === "hug"
        ? { width: "fit-content", height: "fit-content" }
        : { width: "100%", height: "100%" },
    );
  }
  const action = buildStyleEditsAction(frame, map);
  if (!action) return;
  await ctx.execute({
    label: mode === "hug" ? "Hug content" : "Fill parent",
    redo: action.redo,
    undo: action.undo,
    selectionAfter: ctx.selection,
  });
}

async function frameSelection(ctx: CanvasCommandContext): Promise<void> {
  const frame = activeFrame(ctx);
  if (!frame || ctx.selection.layerIds.length === 0) return;
  const ids = layerDocOrder(frame, selectedLayerIds(ctx, frame));
  if (ids.length === 0) return;
  if (ctx.page.frames.length >= CANVAS_LIMITS.framesPerPage) {
    ctx.notify?.("This page has reached its frame limit");
    return;
  }
  const rects = ids.map((id) => layerLocalRect(ctx, frame, id));
  const minX = Math.min(...rects.map((rect) => rect.x));
  const minY = Math.min(...rects.map((rect) => rect.y));
  const maxX = Math.max(...rects.map((rect) => rect.x + rect.width));
  const maxY = Math.max(...rects.map((rect) => rect.y + rect.height));
  const originalTree = extractLayerSubtrees(frame.layers, ids);
  const adjustedNodes = originalTree.nodes.map((node) => {
    if (node.type !== "element" || !originalTree.roots.includes(node.id)) return node;
    const style = parseInlineStyle(node.attributes?.style);
    const changes: Record<string, string | null> = {};
    const left = parsePxValue(style.left);
    const top = parsePxValue(style.top);
    if (left !== undefined) changes.left = `${Math.round((left - minX) * 100) / 100}px`;
    if (top !== undefined) changes.top = `${Math.round((top - minY) * 100) / 100}px`;
    if (Object.keys(changes).length === 0) return node;
    return {
      ...node,
      attributes: {
        ...(node.attributes ?? {}),
        style: patchInlineStyle(node.attributes?.style, changes),
      },
    };
  });
  const newFrameId = ctx.createId();
  const newFrame: DesignFrame = {
    id: newFrameId,
    title: `Frame ${ctx.page.frames.length + 1}`,
    x: frame.x + minX,
    y: frame.y + minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
    revision: 0,
    layers: { roots: [...originalTree.roots], nodes: adjustedNodes },
  };
  const originals = ids.map((id) => ({
    location: layerLocation(frame.layers, id),
    tree: extractLayerSubtrees(frame.layers, [id]),
  }));
  const restoreOps: DesignLayerEdit[] = originals.flatMap((entry) =>
    entry.location
      ? [
          {
            op: "insert_layers" as const,
            parentId: entry.location.parentId,
            beforeId: entry.location.beforeId,
            layers: entry.tree,
          },
        ]
      : [],
  );
  await ctx.execute({
    label: "Frame selection",
    redo: {
      kind: "batch",
      actions: [
        { kind: "frames", frames: [newFrame] },
        {
          kind: "layer_edits",
          frameId: frame.id,
          operations: ids.map((layerId) => ({ op: "delete" as const, layerId })),
        },
      ],
    },
    undo: {
      kind: "batch",
      actions: [
        { kind: "layer_edits", frameId: frame.id, operations: restoreOps },
        { kind: "frames", removeFrameIds: [newFrameId] },
      ],
    },
    selectionAfter: {
      frameIds: [newFrameId],
      layerIds: [],
      activeFrameId: newFrameId,
    },
  });
}

function isTextBlockElement(
  layer: DesignLayer,
  tree: DesignFrame["layers"],
): boolean {
  if (layer.type !== "element" || isInlineSvgLayer(layer)) return false;
  if (!isSelectionLayer(tree, layer.id)) return false;
  return (layer.children ?? []).some((id) => {
    const child = findLayer(tree, id);
    if (!child) return false;
    if (child.type === "text") return true;
    return isTextBlockElement(child, tree);
  });
}

function textBlockTargets(
  ctx: CanvasCommandContext,
): Array<{ frame: DesignFrame; layer: Extract<DesignLayer, { type: "element" }> }> {
  const results: Array<{
    frame: DesignFrame;
    layer: Extract<DesignLayer, { type: "element" }>;
  }> = [];
  const seen = new Set<string>();
  const add = (frame: DesignFrame, layer: DesignLayer | undefined) => {
    if (layer?.type !== "element") return;
    if ((layer.children ?? []).length === 0) return;
    const key = `${frame.id}:${layer.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push({ frame, layer });
  };
  const frame = activeFrame(ctx);
  if (frame && ctx.selection.layerIds.length > 0) {
    for (const id of ctx.selection.layerIds) {
      const layer = findLayer(frame.layers, id);
      if (!layer) continue;
      if (layer.type === "text") {
        const parentId = layerLocation(frame.layers, id)?.parentId;
        if (parentId) add(frame, findLayer(frame.layers, parentId));
      } else if (isTextBlockElement(layer, frame.layers)) {
        add(frame, layer);
      }
    }
    return results;
  }
  for (const selected of selectedFrames(ctx)) {
    for (const layer of selected.layers.nodes) {
      if (isTextBlockElement(layer, selected.layers)) add(selected, layer);
    }
  }
  return results;
}

type TextAdjust =
  | "bold"
  | "italic"
  | "underline"
  | "strikethrough"
  | "align-left"
  | "align-center"
  | "align-right"
  | "align-justify"
  | "size-up"
  | "size-down"
  | "weight-up"
  | "weight-down"
  | "line-height-up"
  | "line-height-down"
  | "letter-spacing-up"
  | "letter-spacing-down";

const FONT_WEIGHT_KEYWORDS: Record<string, number> = {
  thin: 100,
  extralight: 200,
  light: 300,
  normal: 400,
  regular: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
  extrabold: 800,
  black: 900,
};

async function adjustText(ctx: CanvasCommandContext, adjust: TextAdjust): Promise<void> {
  const targets = textBlockTargets(ctx);
  if (targets.length === 0) return;
  if (
    adjust === "bold" ||
    adjust === "italic" ||
    adjust === "underline" ||
    adjust === "strikethrough"
  ) {
    const formatKey = adjust === "strikethrough" ? "strike" : adjust;
    const formatActions: CanvasHistoryAction[] = [];
    const formatUndo: CanvasHistoryAction[] = [];
    for (const { frame, layer } of targets) {
      const info = flattenRichText(frame.layers, layer.id);
      if (!info || info.text.length === 0) continue;
      const runs = toggleRichTextFormat(info.runs, 0, info.text.length, formatKey);
      const action = buildRichTextEditAction(frame, info.blockId, runs, info.base, () =>
        ctx.createId(),
      );
      if (!action) continue;
      formatActions.push(action.redo);
      formatUndo.push(action.undo);
    }
    if (formatActions.length === 0) return;
    await ctx.execute({
      label: "Adjust text",
      redo:
        formatActions.length === 1
          ? formatActions[0]!
          : { kind: "batch", actions: formatActions },
      undo:
        formatUndo.length === 1
          ? formatUndo[0]!
          : { kind: "batch", actions: formatUndo },
      selectionAfter: ctx.selection,
    });
    return;
  }
  const byFrame = new Map<
    string,
    { frame: DesignFrame; changes: Map<string, Record<string, string | null>> }
  >();
  for (const { frame, layer } of targets) {
    const style = parseInlineStyle(layer.attributes?.style);
    const changes: Record<string, string | null> = {};
    switch (adjust) {
      case "align-left":
        changes["text-align"] = "left";
        break;
      case "align-center":
        changes["text-align"] = "center";
        break;
      case "align-right":
        changes["text-align"] = "right";
        break;
      case "align-justify":
        changes["text-align"] = "justify";
        break;
      case "size-up":
      case "size-down": {
        const current = parsePxValue(style["font-size"]) ?? 16;
        const next = Math.min(
          400,
          Math.max(6, current + (adjust === "size-up" ? 1 : -1)),
        );
        changes["font-size"] = `${Math.round(next * 100) / 100}px`;
        break;
      }
      case "weight-up":
      case "weight-down": {
        const raw = (style["font-weight"] ?? "").trim().toLowerCase();
        const current =
          FONT_WEIGHT_KEYWORDS[raw] ??
          (/^\d+$/.test(raw) ? Number(raw) : 400);
        const next = Math.min(
          900,
          Math.max(100, current + (adjust === "weight-up" ? 100 : -100)),
        );
        changes["font-weight"] = String(next);
        break;
      }
      case "line-height-up":
      case "line-height-down": {
        const fontSize = parsePxValue(style["font-size"]) ?? 16;
        const current =
          parsePxValue(style["line-height"]) ?? Math.round(fontSize * 1.2 * 100) / 100;
        const next = Math.max(
          1,
          Math.round((current + (adjust === "line-height-up" ? 1 : -1)) * 100) / 100,
        );
        changes["line-height"] = `${next}px`;
        break;
      }
      case "letter-spacing-up":
      case "letter-spacing-down": {
        const current = parsePxValue(style["letter-spacing"]) ?? 0;
        const next =
          Math.round((current + (adjust === "letter-spacing-up" ? 0.5 : -0.5)) * 100) /
          100;
        changes["letter-spacing"] = `${next}px`;
        break;
      }
    }
    const entry = byFrame.get(frame.id) ?? { frame, changes: new Map() };
    const existing = entry.changes.get(layer.id) ?? {};
    entry.changes.set(layer.id, { ...existing, ...changes });
    byFrame.set(frame.id, entry);
  }
  const actions: CanvasHistoryAction[] = [];
  const undoActions: CanvasHistoryAction[] = [];
  for (const { frame, changes } of byFrame.values()) {
    const action = buildStyleEditsAction(frame, changes);
    if (!action) continue;
    actions.push(action.redo);
    undoActions.push(action.undo);
  }
  if (actions.length === 0) return;
  const redo: CanvasHistoryAction =
    actions.length === 1 ? actions[0]! : { kind: "batch", actions };
  const undo: CanvasHistoryAction =
    undoActions.length === 1
      ? undoActions[0]!
      : { kind: "batch", actions: undoActions };
  await ctx.execute({
    label: "Adjust text",
    redo,
    undo,
    selectionAfter: ctx.selection,
  });
}

export async function runCanvasCommand(
  action: CanvasCommandId,
  ctx: CanvasCommandContext,
  arg?: number,
  opacity?: number,
): Promise<void> {
  const safe = async (task: () => Promise<void> | void) => {
    try {
      await task();
    } catch (error) {
      ctx.onError?.(error);
    }
  };
  switch (action) {
    case "undo":
      await safe(() => ctx.undo());
      return;
    case "redo":
      await safe(() => ctx.redo());
      return;
    case "delete":
      await safe(() => deleteSelection(ctx));
      return;
    case "duplicate":
      await safe(() => duplicateSelection(ctx));
      return;
    case "copy":
      await safe(async () => {
        await copySelection(ctx);
      });
      return;
    case "cut":
      await safe(async () => {
        if (await copySelection(ctx)) await deleteSelection(ctx);
      });
      return;
    case "paste":
      await safe(() => pasteClipboard(ctx));
      return;
    case "paste-on-top":
      await safe(() => pasteClipboard(ctx, "on-top"));
      return;
    case "paste-replace":
      await safe(() => pasteClipboard(ctx, "replace"));
      return;
    case "ungroup":
      await safe(() => ungroupSelection(ctx));
      return;
    case "wrap-flex":
      await safe(() => wrapFlexSelection(ctx));
      return;
    case "add-flex":
      await safe(() => addFlexSelection(ctx));
      return;
    case "remove-flex":
      await safe(() => removeFlexSelection(ctx));
      return;
    case "frame-selection":
      await safe(() => frameSelection(ctx));
      return;
    case "hug-content":
      await safe(() => resizeModeSelection(ctx, "hug"));
      return;
    case "fill-parent":
      await safe(() => resizeModeSelection(ctx, "fill"));
      return;
    case "library":
      ctx.openLibrary?.();
      return;
    case "text-bold":
      await safe(() => adjustText(ctx, "bold"));
      return;
    case "text-italic":
      await safe(() => adjustText(ctx, "italic"));
      return;
    case "text-underline":
      await safe(() => adjustText(ctx, "underline"));
      return;
    case "text-strikethrough":
      await safe(() => adjustText(ctx, "strikethrough"));
      return;
    case "text-align-left":
      await safe(() => adjustText(ctx, "align-left"));
      return;
    case "text-align-center":
      await safe(() => adjustText(ctx, "align-center"));
      return;
    case "text-align-right":
      await safe(() => adjustText(ctx, "align-right"));
      return;
    case "text-align-justify":
      await safe(() => adjustText(ctx, "align-justify"));
      return;
    case "text-size-up":
      await safe(() => adjustText(ctx, "size-up"));
      return;
    case "text-size-down":
      await safe(() => adjustText(ctx, "size-down"));
      return;
    case "text-weight-up":
      await safe(() => adjustText(ctx, "weight-up"));
      return;
    case "text-weight-down":
      await safe(() => adjustText(ctx, "weight-down"));
      return;
    case "text-line-height-up":
      await safe(() => adjustText(ctx, "line-height-up"));
      return;
    case "text-line-height-down":
      await safe(() => adjustText(ctx, "line-height-down"));
      return;
    case "text-letter-spacing-up":
      await safe(() => adjustText(ctx, "letter-spacing-up"));
      return;
    case "text-letter-spacing-down":
      await safe(() => adjustText(ctx, "letter-spacing-down"));
      return;
    case "select-all":
      await safe(() => {
        const frame = activeFrame(ctx);
        if (frame && ctx.selection.layerIds.length > 0) {
          const ids = flattenLayerRows(frame.layers).map((row) => row.id);
          ctx.setSelection({
            frameIds: [],
            layerIds: ids,
            activeFrameId: frame.id,
          });
        } else {
          const ids = ctx.page.frames.map((item) => item.id);
          ctx.setSelection({
            frameIds: ids,
            layerIds: [],
            activeFrameId: ids[0],
          });
        }
      });
      return;
    case "deselect":
      await safe(() => {
        ctx.setTool("select");
        ctx.setSelection(emptySelection());
      });
      return;
    case "nudge-left":
      await safe(() => nudgeSelection(ctx, -(arg ?? 1), 0));
      return;
    case "nudge-right":
      await safe(() => nudgeSelection(ctx, arg ?? 1, 0));
      return;
    case "nudge-up":
      await safe(() => nudgeSelection(ctx, 0, -(arg ?? 1)));
      return;
    case "nudge-down":
      await safe(() => nudgeSelection(ctx, 0, arg ?? 1));
      return;
    case "tool-select":
      ctx.setTool("select");
      return;
    case "tool-frame":
      ctx.setTool("frame");
      return;
    case "tool-rect":
      ctx.setTool("rect");
      return;
    case "tool-text":
      ctx.setTool("text");
      return;
    case "tool-hand":
      ctx.setTool("hand");
      return;
    case "tool-comment":
      ctx.setTool("comment");
      return;
    case "zoom-in":
      ctx.zoomIn();
      return;
    case "zoom-out":
      ctx.zoomOut();
      return;
    case "zoom-fit":
      ctx.zoomFit();
      return;
    case "zoom-100":
      ctx.zoom100();
      return;
    case "zoom-selection":
      await safe(() => {
        if (ctx.zoomSelection) {
          ctx.zoomSelection();
          return;
        }
        ctx.zoomFit();
      });
      return;
    case "rename":
      await safe(() => {
        const frame = activeFrame(ctx);
        if (frame && ctx.selection.layerIds.length > 0) {
          ctx.startRename?.(ctx.selection.layerIds[0]!);
          return;
        }
        if (ctx.selection.frameIds.length === 1) {
          ctx.startFrameRename?.(ctx.selection.frameIds[0]!);
        }
      });
      return;
    case "select-others":
      await safe(() => selectOthers(ctx));
      return;
    case "select-parent":
      await safe(() => selectParent(ctx));
      return;
    case "select-children":
      await safe(() => selectChildren(ctx));
      return;
    case "select-siblings":
      await safe(() => selectSiblings(ctx));
      return;
    case "copy-styles":
      await safe(() => copyStyles(ctx));
      return;
    case "paste-styles":
      await safe(() => pasteStyles(ctx));
      return;
    case "resize-left":
      await safe(() => resizeSelection(ctx, "width", -(arg ?? 1)));
      return;
    case "resize-right":
      await safe(() => resizeSelection(ctx, "width", arg ?? 1));
      return;
    case "resize-up":
      await safe(() => resizeSelection(ctx, "height", -(arg ?? 1)));
      return;
    case "resize-down":
      await safe(() => resizeSelection(ctx, "height", arg ?? 1));
      return;
    case "next-frame":
      await safe(() => focusFrameStep(ctx, 1));
      return;
    case "prev-frame":
      await safe(() => focusFrameStep(ctx, -1));
      return;
    case "page-next":
      ctx.goToPage?.(1);
      return;
    case "page-prev":
      ctx.goToPage?.(-1);
      return;
    case "hide":
      await safe(() => hideSelection(ctx));
      return;
    case "lock":
      await safe(() => lockSelection(ctx));
      return;
    case "unlock-all":
      await safe(async () => {
        const action = buildUnlockAllFramesAction(ctx.page);
        if (!action) return;
        await ctx.execute({
          label: "Unlock all",
          redo: action.redo,
          undo: action.undo,
          selectionAfter: ctx.selection,
        });
        ctx.notify?.("All layers unlocked");
      });
      return;
    case "front":
      await safe(() => arrangeSelection(ctx, "front"));
      return;
    case "back":
      await safe(() => arrangeSelection(ctx, "back"));
      return;
    case "forward":
      await safe(() => arrangeSelection(ctx, "forward"));
      return;
    case "backward":
      await safe(() => arrangeSelection(ctx, "backward"));
      return;
    case "align-left":
      await safe(() => alignSelection(ctx, "left"));
      return;
    case "align-right":
      await safe(() => alignSelection(ctx, "right"));
      return;
    case "align-top":
      await safe(() => alignSelection(ctx, "top"));
      return;
    case "align-bottom":
      await safe(() => alignSelection(ctx, "bottom"));
      return;
    case "align-hcenter":
      await safe(() => alignSelection(ctx, "hcenter"));
      return;
    case "align-vcenter":
      await safe(() => alignSelection(ctx, "vcenter"));
      return;
    case "distribute-h":
      await safe(() => distributeSelection(ctx, "horizontal"));
      return;
    case "distribute-v":
      await safe(() => distributeSelection(ctx, "vertical"));
      return;
    case "clip-content":
      await safe(() => clipSelectionContent(ctx));
      return;
    case "toggle-ui":
      ctx.toggleUi?.();
      return;
    case "toggle-comments":
      ctx.toggleComments?.();
      return;
    case "layers-tab":
      ctx.setSideTab?.("layers");
      return;
    case "collapse-layers":
      ctx.collapseLayers?.();
      return;
    case "export":
      ctx.openExport?.();
      return;
    case "copy-png":
      await safe(async () => {
        await ctx.copyPng?.();
      });
      return;
    case "copy-code-tailwind":
      await safe(async () => {
        await ctx.copyCode?.("tailwind");
      });
      return;
    case "copy-code-css":
      await safe(async () => {
        await ctx.copyCode?.("css");
      });
      return;
    case "opacity":
      await safe(async () => {
        const hasSelection =
          ctx.selection.layerIds.length > 0 || ctx.selection.frameIds.length > 0;
        const digit = arg;
        if (!hasSelection) {
          if (digit === 0) ctx.zoom100();
          else if (digit === 1) ctx.zoomFit();
          else if (digit === 2) {
            if (ctx.zoomSelection) ctx.zoomSelection();
            else ctx.zoomFit();
          }
          return;
        }
        const value =
          opacity ?? (digit !== undefined ? (digit === 0 ? 1 : digit / 10) : 1);
        const built = buildOpacityAction(ctx.page, ctx.selection, value);
        if (!built) return;
        await ctx.execute({
          label: "Set opacity",
          redo: built.redo,
          undo: built.undo,
          selectionAfter: ctx.selection,
        });
        ctx.notify?.(`Opacity ${Math.round(value * 100)}%`);
      });
      return;
  }
}

export function canvasCommandState(ctx: {
  selection: CanvasSelection;
  history: CanvasHistory;
  page: CanvasPage;
}): CanvasCommandState {
  const hasSelection =
    ctx.selection.frameIds.length > 0 || ctx.selection.layerIds.length > 0;
  const hasContent =
    ctx.page.frames.length > 0 ||
    ctx.page.frames.some((frame) => frame.layers.nodes.length > 0);
  return {
    canUndo: ctx.history.past.length > 0,
    canRedo: ctx.history.future.length > 0,
    canDelete: hasSelection,
    canDuplicate: hasSelection,
    canCopy: hasSelection,
    canCut: hasSelection,
    canPaste: hasContent,
  };
}

/** Small helper used by the layer style patch path (resize/nudge). */
export function applyStylePatchToLayer(
  layer: Extract<DesignLayer, { type: "element" }>,
  changes: Record<string, string | null>,
): string {
  return patchInlineStyle(layer.attributes?.style, changes);
}
