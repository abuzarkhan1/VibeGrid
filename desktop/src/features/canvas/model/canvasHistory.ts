import type {
  CanvasFrameLayout,
  CanvasPageOperation,
  DesignFrame,
  DesignLayerEdit,
} from "./types";
import type { StudioData } from "./canvasStudio";
import type { CanvasSelection } from "./canvasSelection";

export const CANVAS_HISTORY_LIMIT = 100;

export type CanvasHistoryAction =
  | { kind: "layer_edits"; frameId: string; operations: DesignLayerEdit[] }
  | { kind: "layout"; frames: CanvasFrameLayout[] }
  | { kind: "frames"; frames?: DesignFrame[]; removeFrameIds?: string[] }
  | { kind: "pages"; operations: CanvasPageOperation[] }
  | { kind: "studio"; pageId: string; changes: Partial<StudioData> }
  | { kind: "batch"; actions: CanvasHistoryAction[] };

export interface CanvasHistoryEntry {
  label: string;
  undo: CanvasHistoryAction;
  redo: CanvasHistoryAction;
  selectionBefore: CanvasSelection;
  selectionAfter: CanvasSelection;
  at?: number;
}

let lastEntryAt = 0;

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
  lastEntryAt = Math.max(Date.now(), lastEntryAt + 1);
  const past = [...history.past, { ...entry, at: lastEntryAt }];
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

export function mergeCanvasHistories(
  a: CanvasHistory,
  b: CanvasHistory,
): CanvasHistory {
  if (!b.past.length && !b.future.length) return a;
  const byTime = (x: CanvasHistoryEntry, y: CanvasHistoryEntry) =>
    (x.at ?? 0) - (y.at ?? 0);
  return {
    past: [...a.past, ...b.past].sort(byTime),
    future: [...a.future, ...b.future].sort(byTime),
  };
}

export function clearCanvasHistory(): CanvasHistory {
  return createCanvasHistory();
}

export function nextUndoLabel(history: CanvasHistory): string | null {
  return history.past[history.past.length - 1]?.label ?? null;
}

export function nextRedoLabel(history: CanvasHistory): string | null {
  return history.future[0]?.label ?? null;
}
