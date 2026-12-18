// Inline text editing hook for Design Canvas text blocks: tracks the active
// edit state, text/selection changes and range formatting.

import { useCallback, useEffect, useRef, useState } from "react";
import { CanvasTextSession } from "./canvasTextSession";
import {
  fontSizeForElement,
  screenRectForElement,
  type CanvasTextEditState,
} from "./canvasTextEdit";
import type { CanvasCamera } from "../../model/canvasCamera";
import {
  plainTextFromRuns,
  type RichTextFormat,
  type RichTextFormatKey,
  type RichTextRun,
  type RichTextStylePatch,
} from "../../model/canvasRichText";

export interface UseCanvasTextEditingArgs {
  viewportRef: { current: HTMLDivElement | null };
  cameraRef: { current: CanvasCamera };
  onCommit(
    frameId: string,
    blockId: string,
    runs: RichTextRun[],
    base: RichTextFormat,
  ): void;
}

export interface CanvasTextEditingController {
  editing: CanvasTextEditState | null;
  start(
    frameId: string,
    layerId: string,
    blockId: string,
    base: RichTextFormat,
    runs: RichTextRun[],
    element: Element,
  ): void;
  update(text: string, selectionStart?: number, selectionEnd?: number): void;
  setSelection(start: number, end: number): void;
  toggleFormat(format: RichTextFormatKey): void;
  applyStyle(styles: RichTextStylePatch): void;
  commit(): void;
  cancel(): void;
}

export function useCanvasTextEditing({
  viewportRef,
  cameraRef,
  onCommit,
}: UseCanvasTextEditingArgs): CanvasTextEditingController {
  const [editing, setEditing] = useState<CanvasTextEditState | null>(null);
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;

  const sessionRef = useRef<CanvasTextSession | null>(null);
  if (!sessionRef.current) {
    sessionRef.current = new CanvasTextSession({
      onCommit: (frameId, blockId, runs, base) =>
        onCommitRef.current(frameId, blockId, runs, base),
      onCancel: () => undefined,
    });
  }

  const start = useCallback(
    (
      frameId: string,
      layerId: string,
      blockId: string,
      base: RichTextFormat,
      runs: RichTextRun[],
      element: Element,
    ) => {
      const viewport = viewportRef.current;
      if (!viewport) return;
      const viewportRect = viewport.getBoundingClientRect();
      const worldRect = screenRectForElement(element, viewportRect, cameraRef.current);
      const zoom = cameraRef.current.zoom;
      const rect = {
        x: worldRect.x * zoom + cameraRef.current.x,
        y: worldRect.y * zoom + cameraRef.current.y,
        width: Math.max(24, worldRect.width * zoom),
        height: Math.max(20, worldRect.height * zoom),
      };
      const text = plainTextFromRuns(runs);
      const state: CanvasTextEditState = {
        frameId,
        layerId,
        blockId,
        text,
        runs,
        base,
        rect,
        fontSizePx: fontSizeForElement(element) * zoom,
        selectionStart: text.length,
        selectionEnd: text.length,
        pendingFormat: null,
      };
      sessionRef.current?.start(state);
      setEditing(sessionRef.current?.current ?? null);
    },
    [cameraRef, viewportRef],
  );

  const update = useCallback(
    (text: string, selectionStart?: number, selectionEnd?: number) => {
      const session = sessionRef.current;
      if (!session?.active) return;
      session.update(text, selectionStart, selectionEnd);
      setEditing(session.current);
    },
    [],
  );

  const setSelection = useCallback((start: number, end: number) => {
    const session = sessionRef.current;
    if (!session?.active) return;
    const before = session.current;
    session.setSelection(start, end);
    const after = session.current;
    if (before !== after) setEditing(after);
  }, []);

  const toggleFormat = useCallback((format: RichTextFormatKey) => {
    const session = sessionRef.current;
    if (!session?.active) return;
    session.toggleFormat(format);
    setEditing(session.current);
  }, []);

  const applyStyle = useCallback((styles: RichTextStylePatch) => {
    const session = sessionRef.current;
    if (!session?.active) return;
    session.applyStyle(styles);
    setEditing(session.current);
  }, []);

  const commit = useCallback(() => {
    const session = sessionRef.current;
    if (!session?.active) return;
    session.commit();
    setEditing(null);
  }, []);

  const cancel = useCallback(() => {
    const session = sessionRef.current;
    if (!session?.active) return;
    session.cancel();
    setEditing(null);
  }, []);

  // End the session if the viewport unmounts or the page changes.
  useEffect(() => {
    return () => {
      sessionRef.current?.reset();
    };
  }, []);

  return {
    editing,
    start,
    update,
    setSelection,
    toggleFormat,
    applyStyle,
    commit,
    cancel,
  };
}
