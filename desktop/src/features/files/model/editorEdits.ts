// FILE: editorEdits.ts
// Purpose: Applies language-service edits to whichever editor holds a path.
//          Rename and other multi-file actions are computed in one request but
//          land in several CodeMirror views, each with its own undo history.
// Layer: Files model (no React, no CodeMirror)

import { pathKey } from "../../../shared/lib/paths";

export type EditorEdit = {
  from: number;
  to: number;
  text: string;
};

type Applier = (edits: readonly EditorEdit[]) => void;

const appliers = new Map<string, Applier>();

export function registerEditorEdits(path: string, apply: Applier): () => void {
  const key = pathKey(path);
  appliers.set(key, apply);
  return () => {
    if (appliers.get(key) === apply) appliers.delete(key);
  };
}

/** Returns false when no mounted editor holds the file. */
export function applyEditorEdits(
  path: string,
  edits: readonly EditorEdit[],
): boolean {
  const apply = appliers.get(pathKey(path));
  if (!apply) return false;
  apply(edits);
  return true;
}

/** Test hook: drop every registration. */
export function resetEditorEdits(): void {
  appliers.clear();
}
