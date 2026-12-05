// FILE: editorReveal.ts
// Purpose: Bridges "reveal this file at this line" requests (debugger stack
//          frames, etc.) to whichever editor is mounted for that path. A
//          request for a not-yet-open file is held until the editor registers.
// Layer: Files model (no React, no CodeMirror)

type RevealHandler = (line: number, column?: number) => void;

const handlers = new Map<string, RevealHandler>();
const pending = new Map<string, { line: number; column?: number }>();

/** Editors register on mount and drop their handler on unmount. */
export function registerEditorReveal(
  path: string,
  handler: RevealHandler,
): () => void {
  handlers.set(path, handler);
  const waiting = pending.get(path);
  pending.delete(path);
  if (waiting) handler(waiting.line, waiting.column);
  return () => {
    if (handlers.get(path) === handler) handlers.delete(path);
  };
}

/**
 * Reveal a line in the editor for `path`. When no editor is mounted yet (the
 * file is still opening), the request waits for its registration.
 */
export function requestEditorReveal(
  path: string,
  line: number,
  column?: number,
): boolean {
  const handler = handlers.get(path);
  if (handler) {
    handler(line, column);
    return true;
  }
  pending.set(path, { line, column });
  return false;
}

/** Test hook: drop every registration. */
export function resetEditorReveal(): void {
  handlers.clear();
  pending.clear();
}
