// Local undo/redo history for the Design Canvas editor.
//
// Each entry stores the inverse and forward server actions plus selection
// snapshots, so undo is a local stack of operations instead of a global
// document snapshot. History resets when the page or work changes.

import type { CanvasFrameLayout, DesignFrame, DesignLayerEdit } from "./types";
import type { CanvasSelection } from "./canvasSelection";

export const CANVAS_HISTORY_LIMIT = 100;

export type CanvasHistoryAction =
  | { kind: "layer_edits"; frameId: string; operations: DesignLayerEdit[] }
  | { kind: "layout"; frames: CanvasFrameLayout[] }
  | { kind: "frames"; frames?: DesignFrame[]; removeFrameIds?: string[] }
  | { kind: "batch"; actions: CanvasHistoryAction[] };

export interface CanvasHistoryEntry {
  label: string;
  undo: CanvasHistoryAction;
  redo: CanvasHistoryAction;
  selectionBefore: CanvasSelection;
  selectionAfter: CanvasSelection;
}

export interface CanvasHistory {
  past: CanvasHistoryEntry[];
  future: CanvasHistoryEntry[];
}

export function createCanvasHistory(): CanvasHistory {
  return { past: [], future: [] };
}

export function canUndoCanvasHistory(history: CanvasHistory): boolean {
  return history.past.length > 0;
}

export function canRedoCanvasHistory(history: CanvasHistory): boolean {
  return history.future.length > 0;
}

export function pushCanvasHistory(
  history: CanvasHistory,
  entry: CanvasHistoryEntry,
): CanvasHistory {
  const past = [...history.past, entry];
  if (past.length > CANVAS_HISTORY_LIMIT) {
    past.splice(0, past.length - CANVAS_HISTORY_LIMIT);
  }
  return { past, future: [] };
}

export function undoCanvasHistory(
  history: CanvasHistory,
): { history: CanvasHistory; entry: CanvasHistoryEntry } | null {
  const entry = history.past[history.past.length - 1];
  if (!entry) return null;
  return {
    entry,
    history: {
      past: history.past.slice(0, -1),
      future: [entry, ...history.future],
    },
  };
}

export function redoCanvasHistory(
  history: CanvasHistory,
): { history: CanvasHistory; entry: CanvasHistoryEntry } | null {
  const entry = history.future[0];
  if (!entry) return null;
  return {
    entry,
    history: {
      past: [...history.past, entry],
      future: history.future.slice(1),
    },
  };
}

export function clearCanvasHistory(): CanvasHistory {
  return createCanvasHistory();
}

/** Human-readable label for the next undo/redo action (toolbar tooltips). */
export function nextUndoLabel(history: CanvasHistory): string | null {
  return history.past[history.past.length - 1]?.label ?? null;
}

export function nextRedoLabel(history: CanvasHistory): string | null {
  return history.future[0]?.label ?? null;
}
